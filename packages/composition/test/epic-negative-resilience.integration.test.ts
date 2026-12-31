import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTask } from '@cockpit/domain';
import {
  AccessBoundaryConfigError,
  createSingleOperatorSessionToken,
  SINGLE_OPERATOR_SESSION_COOKIE
} from '@cockpit/infrastructure';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from '../../infrastructure/test/helpers/pg-test-harness.js';
import { createWebCompositionRoot, createWorkerCompositionRoot } from '../src/index.js';
import { runSyncWorkerCli } from '../../../apps/sync-worker/src/cli.js';

const NOW = '2026-04-03T13:00:00.000Z';

describe('Epic Negative, Authorization & Regression Resilience (NEG-INT-01, OUTCOME-FAILURE-RESILIENCE)', () => {
  let pg: EphemeralPostgresInstance;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
  }, 60_000);

  afterAll(async () => {
    await pg?.stop();
  }, 30_000);

  beforeEach(async () => {
    await truncateAllTables(pg.prisma);
  });

  it('rejects public bind hosts when auth gate is disabled (fail-closed startup)', () => {
    for (const bindHost of ['0.0.0.0', '::', '8.8.8.8']) {
      expect(() =>
        createWebCompositionRoot({
          databaseUrl: pg.databaseUrl,
          env: {
            COCKPIT_BIND_HOST: bindHost,
            COCKPIT_AUTH_ENABLED: 'false'
          }
        })
      ).toThrow(AccessBoundaryConfigError);
    }
  });

  it('fails closed with 401 on unauthorized requests across all routes & APIs with zero DB mutations', async () => {
    const bearerToken = 'epic-operator-bearer-token-987654';
    const sessionSecret = 'epic-operator-session-secret-987654';

    const seedWorker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      now: () => NOW
    });
    await seedWorker.repositories.taskRepository.save(
      createTask({
        id: 'TSK-501',
        title: 'Protected operator task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'open',
        lastSyncedAt: NOW,
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }]
      })
    );
    await seedWorker.close();

    const webRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'true',
        COCKPIT_OPERATOR_BEARER_TOKEN: bearerToken,
        COCKPIT_SESSION_SECRET: sessionSecret
      },
      now: () => NOW
    });

    const addr = await webRoot.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const expiredCookie = createSingleOperatorSessionToken(
      sessionSecret,
      Math.floor(Date.now() / 1000) - 60
    );
    const tamperedCookie = `${createSingleOperatorSessionToken(
      sessionSecret,
      Math.floor(Date.now() / 1000) + 3600
    )}tampered`;

    try {
      const protectedGetPaths = [
        '/',
        '/tasks',
        '/reference',
        '/handled',
        '/api/views/morning',
        '/api/views/tasks',
        '/api/views/reference',
        '/api/views/handled',
        '/api/fragment?path=%2F',
        '/api/status'
      ];

      for (const path of protectedGetPaths) {
        const unauth = await fetch(`${baseUrl}${path}`);
        expect(unauth.status).toBe(401);

        const wrongBearer = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: 'Bearer wrong-token' }
        });
        expect(wrongBearer.status).toBe(401);

        const expired = await fetch(`${baseUrl}${path}`, {
          headers: { Cookie: `${SINGLE_OPERATOR_SESSION_COOKIE}=${expiredCookie}` }
        });
        expect(expired.status).toBe(401);

        const tampered = await fetch(`${baseUrl}${path}`, {
          headers: { Cookie: `${SINGLE_OPERATOR_SESSION_COOKIE}=${tamperedCookie}` }
        });
        expect(tampered.status).toBe(401);
      }

      const unauthTriage = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: 'TSK-501' })
      });
      expect(unauthTriage.status).toBe(401);

      // Verify task remained open (zero DB mutation)
      const persisted = await webRoot.repositories.taskRepository.findById('TSK-501');
      expect(persisted?.status).toBe('open');

      // Authorized request succeeds, and cross-scope / multi-user routes return 404
      for (const multiUserPath of ['/login', '/register', '/users', '/roles', '/teams', '/admin']) {
        const res = await fetch(`${baseUrl}${multiUserPath}`, {
          headers: { Authorization: `Bearer ${bearerToken}` }
        });
        expect(res.status).toBe(404);
      }
    } finally {
      await webRoot.stop();
    }
  });

  it('rejects malformed, oversized, self-merge, and past-snooze triage payloads with zero DB mutation', async () => {
    const seedWorker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      now: () => NOW
    });
    await seedWorker.repositories.taskRepository.save(
      createTask({
        id: 'TSK-601',
        title: 'Immutable task under negative triage',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'open',
        lastSyncedAt: NOW,
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }]
      })
    );
    await seedWorker.close();

    const webRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'false'
      },
      now: () => NOW
    });

    const addr = await webRoot.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const invalidJson = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-valid-json'
      });
      expect(invalidJson.status).toBe(400);

      const unknownCmd = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'DELETE_ALL_TASKS' })
      });
      expect(unknownCmd.status).toBe(400);

      const selfMerge = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'MERGE_TASK',
          sourceTaskId: 'TSK-601',
          targetTaskId: 'TSK-601'
        })
      });
      expect(selfMerge.status).toBe(409);

      const pastSnooze = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'SNOOZE_TASK',
          taskId: 'TSK-601',
          customWakeDate: '2026-04-01'
        })
      });
      expect(pastSnooze.status).toBe(400);

      const oversized = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: 'TSK-601', pad: 'a'.repeat(1_100_000) })
      });
      expect(oversized.status).toBe(413);

      const persisted = await webRoot.repositories.taskRepository.findById('TSK-601');
      expect(persisted?.status).toBe('open');
    } finally {
      await webRoot.stop();
    }
  });

  it('rejects unknown worker CLI flags and invalid --pillar with exit code 2 and redacted stderr', async () => {
    const stderrLines: string[] = [];
    const unknownCode = await runSyncWorkerCli(['--unknown-flag'], {
      stderr: (line) => stderrLines.push(line)
    });
    expect(unknownCode).toBe(2);

    const invalidPillarCode = await runSyncWorkerCli(
      ['--pillar', 'sk-proj-secretValueShouldBeRedacted1234567890'],
      {
        stderr: (line) => stderrLines.push(line)
      }
    );
    expect(invalidPillarCode).toBe(2);
    expect(stderrLines.join('\n')).not.toContain('sk-proj-secretValueShouldBeRedacted1234567890');
  });
});
