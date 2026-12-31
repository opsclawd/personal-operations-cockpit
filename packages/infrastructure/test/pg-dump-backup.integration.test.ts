import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTask } from '@cockpit/domain';
import { PgDumpBackupError, PrismaTaskRepository, runPgDumpBackup } from '../src/index.js';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from './helpers/pg-test-harness.js';

describe('Daily pg_dump backup tooling (integration)', () => {
  let pg: EphemeralPostgresInstance | undefined;
  let backupDir: string | undefined;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
    await truncateAllTables(pg.prisma);
    const taskRepo = new PrismaTaskRepository(pg.prisma);
    await taskRepo.save(
      createTask({
        id: 'TSK-001',
        title: 'Backup verification task',
        priority: 'P1',
        primaryPillar: 'personal',
        owner: 'me',
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Personal' }],
        lastSyncedAt: '2026-04-01T12:00:00Z'
      })
    );
    backupDir = mkdtempSync(join(tmpdir(), 'cockpit-backups-'));
  }, 60_000);

  afterAll(async () => {
    if (backupDir) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    await pg?.stop();
  }, 30_000);

  it('produces a non-empty pg_dump archive containing schema and data for a reachable PostgreSQL instance', async () => {
    const result = await runPgDumpBackup({
      databaseUrl: pg!.databaseUrl,
      outputDir: backupDir!,
      now: new Date('2026-04-01T02:30:00.000Z')
    });

    expect(result.bytesWritten).toBeGreaterThan(0);
    const content = readFileSync(result.archivePath, 'utf8');
    expect(content).toContain('CREATE TABLE');
    expect(content).toContain('Backup verification task');
  });

  it('fails with non-zero exit diagnostic and redacts credentials when PostgreSQL is unreachable', async () => {
    const badUrl = 'postgresql://operator:supersecretpassword@127.0.0.1:1/cockpit_missing';
    let caught: unknown;
    try {
      await runPgDumpBackup({
        databaseUrl: badUrl,
        outputDir: backupDir!,
        connectTimeoutSeconds: 2
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PgDumpBackupError);
    const err = caught as PgDumpBackupError;
    expect(err.exitCode).toBeTruthy();
    expect(err.message).not.toContain('supersecretpassword');
  });
});
