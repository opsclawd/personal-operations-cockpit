import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createPillarStatusBrief,
  createReferenceFact,
  createTask
} from '@cockpit/domain';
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
    if (backupDir) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    await pg?.stop();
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

  it('aborts pre-flight auth failure non-destructively, records failed_auth SyncRun, persists dashboard alert, and delivers webhook', async () => {
    const stubDir = mkdtempSync(join(tmpdir(), 'cockpit-comp-nlm-'));
    const stubNlm = join(stubDir, 'nlm');
    writeFileSync(
      stubNlm,
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'refresh') {
  console.error('Auth token expired');
  process.exit(5);
}
process.exit(9);
`,
      'utf8'
    );
    chmodSync(stubNlm, 0o755);

    const webhookPayloads: string[] = [];
    const webhookServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        webhookPayloads.push(Buffer.concat(chunks).toString('utf8'));
        res.statusCode = 200;
        res.end('ok');
      });
    });

    await new Promise<void>((resolve) => {
      webhookServer.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = webhookServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind webhook test server');
    }

    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        NLM_CLI_BINARY: stubNlm,
        COCKPIT_ALERT_WEBHOOK_URL: `http://127.0.0.1:${addr.port}/alerts`
      },
      now: () => '2026-01-08T06:30:04.000Z'
    });

    try {
      const initialTask = createTask({
        id: 'TSK-001',
        title: 'Existing task must remain unmutated',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }],
        lastSyncedAt: '2026-01-07T06:30:00.000Z'
      });
      const initialFact = createReferenceFact({
        id: 'REF-001',
        category: 'Account',
        label: 'Account ID',
        value: 'ACC-100',
        primaryPillar: 'manotick',
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }],
        lastSyncedAt: '2026-01-07T06:30:00.000Z'
      });
      const initialBrief = createPillarStatusBrief({
        pillar: 'manotick',
        summary: 'Existing brief must remain unmutated.',
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }],
        lastSyncedAt: '2026-01-07T06:30:00.000Z'
      });

      await worker.repositories.taskRepository.save(initialTask);
      await worker.repositories.referenceRepository.saveFact(initialFact);
      await worker.repositories.referenceRepository.saveBrief(initialBrief);

      const preflight = await worker.runPreflightAuth({
        runId: 'run-preflight-fail-int',
        startedAt: '2026-01-08T06:30:00.000Z'
      });

      expect(preflight.passed).toBe(false);

      // Verify task, fact, and brief state is completely unmutated.
      expect(await worker.repositories.taskRepository.findAll()).toEqual([initialTask]);
      expect(await worker.repositories.referenceRepository.findFacts()).toEqual([initialFact]);
      expect(await worker.repositories.referenceRepository.findBriefByPillar('manotick')).toEqual(
        initialBrief
      );

      // Verify failed_auth SyncRun persisted.
      const savedRun = await worker.repositories.syncRunRepository.findSyncRunById(
        'run-preflight-fail-int'
      );
      expect(savedRun).toMatchObject({
        runId: 'run-preflight-fail-int',
        status: 'failed_auth',
        errorCode: 'NLM_AUTH_FAILED'
      });
      expect(savedRun?.remediationHint).toContain('nlm auth refresh');
      expect(savedRun?.remediationHint).toContain('nlm login');

      // Verify dashboard banner alert persisted in PostgreSQL.
      const bannerAlerts = await worker.adapters.dashboardBannerAdapter.listAlerts();
      expect(bannerAlerts).toHaveLength(1);
      expect(bannerAlerts[0]).toMatchObject({
        alertType: 'sync_failure',
        runId: 'run-preflight-fail-int',
        remediationCommands: ['nlm auth refresh', 'nlm login']
      });

      // Verify webhook delivered.
      expect(webhookPayloads).toHaveLength(1);
      expect(JSON.parse(webhookPayloads[0]!)).toMatchObject({
        event: 'sync_failure',
        runId: 'run-preflight-fail-int',
        remediationCommands: ['nlm auth refresh', 'nlm login']
      });
    } finally {
      await worker.close();
      await new Promise<void>((resolve, reject) => {
        webhookServer.close((err) => (err ? reject(err) : resolve()));
      });
      rmSync(stubDir, { recursive: true, force: true });
    }
  });

  it('serves Morning shell, fragment API, and POST /api/triage (with auth, 400/413 NEG-1) against PostgreSQL', async () => {
    const bearerToken = 'web-triage-token-123456';
    const root = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'true',
        COCKPIT_OPERATOR_BEARER_TOKEN: bearerToken,
        COCKPIT_SESSION_SECRET: 'web-triage-session-secret-123456',
        COCKPIT_TIME_ZONE: 'America/Toronto',
        COCKPIT_SYNC_STALE_THRESHOLD_HOURS: '24'
      }
    });

    await root.repositories.taskRepository.save(
      createTask({
        id: 'TSK-001',
        title: 'File tax return',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'open',
        dueDate: '2026-04-10',
        needsReview: true,
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Finances' }],
        lastSyncedAt: '2026-04-01T12:00:00.000Z'
      })
    );
    await root.repositories.syncRunRepository.recordSyncRun({
      runId: 'run-web-int-1',
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      finishedAt: new Date(Date.now() - 30_000).toISOString(),
      status: 'succeeded',
      pillarsChecked: 6,
      tasksAdded: 1,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    });

    const addr = await root.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const authHeaders = { Authorization: `Bearer ${bearerToken}` };

    try {
      // HTML shell & fragment routes
      const htmlRes = await fetch(`${baseUrl}/`, { headers: authHeaders });
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain('File tax return');
      expect(html).toContain('1 new item to sort');

      const morningApi = await fetch(`${baseUrl}/api/views/morning`, { headers: authHeaders });
      expect(morningApi.status).toBe(200);
      const morningJson = (await morningApi.json()) as { nowTasks: Array<{ id: string }> };
      expect(morningJson.nowTasks.map((t) => t.id)).toEqual(['TSK-001']);

      const fragRes = await fetch(`${baseUrl}/api/fragment?path=%2Ftasks%3FneedsReview%3Dtrue`, {
        headers: authHeaders
      });
      expect(fragRes.status).toBe(200);
      const fragJson = (await fragRes.json()) as { activeTab: string; mainHtml: string };
      expect(fragJson.activeTab).toBe('tasks');
      expect(fragJson.mainHtml).toContain('File tax return');

      // NEG-1: unauthenticated POST /api/triage -> 401 without mutating DB
      const unauthTriage = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: 'TSK-001' })
      });
      expect(unauthTriage.status).toBe(401);
      expect((await root.repositories.taskRepository.findById('TSK-001'))?.status).toBe('open');

      // NEG-1: malformed JSON -> 400 without mutating DB
      const badJsonRes = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: '{invalid-json'
      });
      expect(badJsonRes.status).toBe(400);
      expect((await root.repositories.taskRepository.findById('TSK-001'))?.status).toBe('open');

      // NEG-1: oversized body -> 413 without mutating DB
      const oversizedRes = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: 'x'.repeat(1_100_000)
      });
      expect(oversizedRes.status).toBe(413);
      expect((await root.repositories.taskRepository.findById('TSK-001'))?.status).toBe('open');

      // Authorized COMPLETE_TASK -> 200 and mutates DB + clears needsReview
      const okTriage = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: 'TSK-001' })
      });
      expect(okTriage.status).toBe(200);
      const updated = await root.repositories.taskRepository.findById('TSK-001');
      expect(updated?.status).toBe('done');
      expect(updated?.needsReview).toBe(false);
    } finally {
      await root.stop();
    }
  });
});
