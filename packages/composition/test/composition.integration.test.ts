import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createSingleOperatorSessionToken,
  SINGLE_OPERATOR_SESSION_COOKIE
} from '@cockpit/infrastructure';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from '../../infrastructure/test/helpers/pg-test-harness.js';
import { createWebCompositionRoot, createWorkerCompositionRoot } from '../src/index.js';

describe('Web and Worker composition roots (integration)', () => {
  let pg: EphemeralPostgresInstance;
  let backupDir: string;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
    backupDir = mkdtempSync(join(tmpdir(), 'cockpit-comp-backups-'));
  }, 60_000);

  afterAll(async () => {
    rmSync(backupDir, { recursive: true, force: true });
    await pg.stop();
  }, 30_000);

  beforeEach(async () => {
    await truncateAllTables(pg.prisma);
  });

  it('wires web composition root with private binding by default and optional single-operator auth gate', async () => {
    const privateRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'false'
      }
    });

    const privateAddr = await privateRoot.start();
    try {
      expect(privateAddr.address).toBe('127.0.0.1');
      const res = await fetch(`http://127.0.0.1:${privateAddr.port}/health`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; repositoryReachable: boolean };
      expect(body).toMatchObject({ status: 'ready', repositoryReachable: true });
    } finally {
      await privateRoot.stop();
    }

    const bearerToken = 'coolify-operator-token-123456';
    const sessionSecret = 'coolify-session-secret-123456';
    const authedRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'true',
        COCKPIT_OPERATOR_BEARER_TOKEN: bearerToken,
        COCKPIT_SESSION_SECRET: sessionSecret
      }
    });

    const authedAddr = await authedRoot.start();
    try {
      const baseUrl = `http://127.0.0.1:${authedAddr.port}`;
      const unauth = await fetch(`${baseUrl}/api/status`);
      expect(unauth.status).toBe(401);

      const withBearer = await fetch(`${baseUrl}/api/status`, {
        headers: { Authorization: `Bearer ${bearerToken}` }
      });
      expect(withBearer.status).toBe(200);

      const sessionToken = createSingleOperatorSessionToken(
        sessionSecret,
        Math.floor(Date.now() / 1000) + 3600
      );
      const withCookie = await fetch(`${baseUrl}/api/status`, {
        headers: { Cookie: `${SINGLE_OPERATOR_SESSION_COOKIE}=${sessionToken}` }
      });
      expect(withCookie.status).toBe(200);
    } finally {
      await authedRoot.stop();
    }
  });

  it('wires worker composition root for SyncRun pruning and pg_dump backups', async () => {
    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl
    });

    try {
      await worker.repositories.syncRunRepository.recordSyncRun({
        runId: 'run-old',
        startedAt: '2025-12-01T00:00:00.000Z',
        finishedAt: '2025-12-01T00:05:00.000Z',
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      });

      const pruneResult = await worker.pruneExpiredSyncRuns('2026-04-01T00:00:00.000Z');
      expect(pruneResult.deletedCount).toBe(1);

      const backupResult = await worker.runDatabaseBackup({ outputDir: backupDir });
      expect(backupResult.bytesWritten).toBeGreaterThan(0);
    } finally {
      await worker.close();
    }
  });
});
