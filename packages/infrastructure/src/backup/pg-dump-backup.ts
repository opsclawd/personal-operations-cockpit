import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface PgDumpBackupOptions {
  readonly databaseUrl: string;
  readonly outputDir: string;
  readonly retentionDays?: number;
  readonly now?: Date;
  readonly pgDumpBinary?: string;
  readonly connectTimeoutSeconds?: number;
}

export interface PgDumpBackupResult {
  readonly archivePath: string;
  readonly bytesWritten: number;
  readonly prunedCount: number;
}

export class PgDumpBackupError extends Error {
  readonly exitCode?: number;

  constructor(message: string, exitCode?: number) {
    super(message);
    this.name = new.target.name;
    this.exitCode = exitCode;
  }
}

export function redactDatabaseCredentials(text: string, databaseUrl?: string): string {
  let redacted = text;
  if (databaseUrl) {
    try {
      const parsed = new URL(databaseUrl);
      if (parsed.password) {
        redacted = redacted.split(parsed.password).join('***');
        redacted = redacted
          .split(encodeURIComponent(parsed.password))
          .join('***');
      }
    } catch {
      // Ignore URL parse error during redaction.
    }
  }
  return redacted.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2');
}

function validateDatabaseUrl(databaseUrl: string): string {
  if (typeof databaseUrl !== 'string' || databaseUrl.trim().length === 0) {
    throw new PgDumpBackupError('databaseUrl must be a non-empty PostgreSQL connection URL.');
  }
  const trimmed = databaseUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PgDumpBackupError('databaseUrl is not a valid URL.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new PgDumpBackupError(
      `Invalid databaseUrl protocol "${parsed.protocol}". Expected postgres: or postgresql:.`
    );
  }
  return trimmed;
}

function formatBackupTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function pruneOldBackups(outputDir: string, now: Date, retentionDays: number): number {
  const cutoffMs = now.getTime() - retentionDays * 86_400_000;
  let pruned = 0;
  for (const entry of readdirSync(outputDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    if (!entry.name.startsWith('cockpit-backup-') || !entry.name.endsWith('.sql')) {
      continue;
    }
    const fullPath = join(outputDir, entry.name);
    const stats = statSync(fullPath);
    if (stats.mtimeMs < cutoffMs) {
      rmSync(fullPath, { force: true });
      pruned += 1;
    }
  }
  return pruned;
}

export async function runPgDumpBackup(
  options: PgDumpBackupOptions
): Promise<PgDumpBackupResult> {
  const databaseUrl = validateDatabaseUrl(options.databaseUrl);
  if (typeof options.outputDir !== 'string' || options.outputDir.trim().length === 0) {
    throw new PgDumpBackupError('outputDir must be a non-empty directory path.');
  }
  const outputDir = options.outputDir.trim();
  const retentionDays = options.retentionDays ?? 30;
  if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
    throw new PgDumpBackupError(
      `retentionDays must be a positive integer, received: ${String(retentionDays)}.`
    );
  }
  const connectTimeoutSeconds = options.connectTimeoutSeconds ?? 10;
  if (!Number.isInteger(connectTimeoutSeconds) || connectTimeoutSeconds <= 0) {
    throw new PgDumpBackupError('connectTimeoutSeconds must be a positive integer.');
  }

  const now = options.now ?? new Date();
  const stamp = formatBackupTimestamp(now);
  const pgDumpBinary = options.pgDumpBinary ?? 'pg_dump';

  mkdirSync(outputDir, { recursive: true });
  const tmpPath = join(outputDir, `.cockpit-backup-${stamp}-${process.pid}.sql.tmp`);
  const archivePath = join(outputDir, `cockpit-backup-${stamp}.sql`);

  const args = [
    '--dbname',
    databaseUrl,
    '--format=plain',
    '--no-owner',
    '--no-privileges',
    '--clean',
    '--if-exists',
    '--file',
    tmpPath
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(pgDumpBinary, args, {
      env: {
        ...process.env,
        PGCONNECT_TIMEOUT: String(connectTimeoutSeconds)
      },
      stdio: ['ignore', 'ignore', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      rmSync(tmpPath, { force: true });
      reject(
        new PgDumpBackupError(
          `Failed to execute ${pgDumpBinary}: ${redactDatabaseCredentials(err.message, databaseUrl)}`
        )
      );
    });

    child.on('close', (code) => {
      if (code !== 0) {
        rmSync(tmpPath, { force: true });
        const detail = redactDatabaseCredentials(stderr.trim(), databaseUrl);
        reject(
          new PgDumpBackupError(
            `pg_dump exited with code ${String(code)}${detail ? `: ${detail}` : ''}`,
            code ?? 1
          )
        );
        return;
      }
      resolve();
    });
  });

  const stats = statSync(tmpPath);
  if (stats.size === 0) {
    rmSync(tmpPath, { force: true });
    throw new PgDumpBackupError('pg_dump produced an empty archive file.');
  }

  renameSync(tmpPath, archivePath);
  const prunedCount = pruneOldBackups(outputDir, now, retentionDays);

  return Object.freeze({
    archivePath,
    bytesWritten: stats.size,
    prunedCount
  });
}
