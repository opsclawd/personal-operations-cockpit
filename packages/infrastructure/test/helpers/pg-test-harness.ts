import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../src/index.js';

function resolvePostgresBinary(binaryName: 'initdb' | 'pg_ctl' | 'psql'): string {
  const pgRoot = '/usr/lib/postgresql';
  if (existsSync(pgRoot)) {
    const versions = readdirSync(pgRoot).sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true })
    );
    for (const version of versions) {
      const candidate = join(pgRoot, version, 'bin', binaryName);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return binaryName;
}

export interface EphemeralPostgresInstance {
  readonly databaseUrl: string;
  readonly prisma: PrismaClient;
  stop(): Promise<void>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to allocate free port.'));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolvePort(port);
      });
    });
  });
}

function runMigrations(databaseUrl: string): void {
  const infraRoot = resolve(import.meta.dirname, '../..');
  execFileSync(
    'pnpm',
    ['exec', 'prisma', 'migrate', 'deploy', '--schema=prisma/schema.prisma'],
    {
      cwd: infraRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe'
    }
  );
}

export async function startEphemeralPostgres(): Promise<EphemeralPostgresInstance> {
  const externalUrl = process.env.TEST_DATABASE_URL?.trim();
  if (externalUrl) {
    runMigrations(externalUrl);
    const prisma = createPrismaClient(externalUrl);
    return {
      databaseUrl: externalUrl,
      prisma,
      async stop(): Promise<void> {
        await prisma.$disconnect();
      }
    };
  }

  const dataDir = mkdtempSync(join(tmpdir(), 'cockpit-pg-'));
  const port = await getFreePort();
  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/cockpit_test`;
  let pgStarted = false;

  const initdbBin = resolvePostgresBinary('initdb');
  const pgCtlBin = resolvePostgresBinary('pg_ctl');
  const psqlBin = resolvePostgresBinary('psql');

  try {
    execFileSync(initdbBin, ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8'], {
      stdio: 'pipe'
    });

    execFileSync(
      pgCtlBin,
      [
        '-D',
        dataDir,
        '-l',
        join(dataDir, 'postgres.log'),
        '-o',
        `-p ${port} -h 127.0.0.1 -k ${dataDir}`,
        '-w',
        'start'
      ],
      { stdio: 'pipe' }
    );
    pgStarted = true;

    execFileSync(
      psqlBin,
      ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-c', 'CREATE DATABASE cockpit_test;'],
      { stdio: 'pipe' }
    );

    runMigrations(databaseUrl);
    const prisma = createPrismaClient(databaseUrl);

    return {
      databaseUrl,
      prisma,
      async stop(): Promise<void> {
        await prisma.$disconnect();
        try {
          execFileSync(pgCtlBin, ['-D', dataDir, '-m', 'immediate', '-w', 'stop'], {
            stdio: 'pipe'
          });
        } finally {
          rmSync(dataDir, { recursive: true, force: true });
        }
      }
    };
  } catch (err) {
    if (pgStarted) {
      try {
        execFileSync(pgCtlBin, ['-D', dataDir, '-m', 'immediate', '-w', 'stop'], {
          stdio: 'pipe'
        });
      } catch {
        // Best-effort cleanup before removing dataDir.
      }
    }
    rmSync(dataDir, { recursive: true, force: true });
    throw err;
  }
}

export async function truncateAllTables(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE tasks, reference_facts, pillar_status_briefs, notebook_sync_states, sync_runs, sync_leases, dashboard_alerts RESTART IDENTITY CASCADE;'
  );
  await prisma.$executeRawUnsafe('ALTER SEQUENCE task_id_seq RESTART WITH 1;');
  await prisma.$executeRawUnsafe('ALTER SEQUENCE reference_fact_id_seq RESTART WITH 1;');
}
