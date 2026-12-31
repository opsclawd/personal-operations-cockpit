import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AllTasksViewDtoSchema,
  CockpitTriageCommandDtoSchema,
  DashboardBannerAlertDtoSchema,
  HandledViewDtoSchema,
  MorningViewDtoSchema,
  NlmCliCapabilitiesDtoSchema,
  PillarStatusBriefDtoSchema,
  ReferenceFactDtoSchema,
  ReferenceViewDtoSchema,
  SYNC_CONTEXT_MAX_TOKENS,
  SyncDeltaEnvelopeSchema,
  type SyncExtractionRequestDto,
  SyncRunRecordDtoSchema,
  TaskDtoSchema
} from '@cockpit/contracts';
import {
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  type Task
} from '@cockpit/domain';
import { compactGlobalContextIndex } from '@cockpit/application';
import {
  AgyCliExtractorAdapter,
  DashboardBannerAlertAdapter,
  NlmCliAdapter,
  PrismaDashboardAlertStore,
  PrismaSyncRunRepository,
  verifyNlmCliContract,
  WebhookAlertAdapter
} from '@cockpit/infrastructure';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from '../../infrastructure/test/helpers/pg-test-harness.js';
import { createWebCompositionRoot, createWorkerCompositionRoot } from '../src/index.js';

const NOW = '2026-04-03T13:00:00.000Z';

describe('Epic Shared Contracts Verification (OUTCOME-SHARED-CONTRACTS)', () => {
  let pg: EphemeralPostgresInstance;
  let stubDir: string;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
    stubDir = mkdtempSync(join(tmpdir(), 'cockpit-epic-contracts-'));
  }, 60_000);

  afterAll(async () => {
    if (stubDir) {
      rmSync(stubDir, { recursive: true, force: true });
    }
    await pg?.stop();
  }, 30_000);

  beforeEach(async () => {
    await truncateAllTables(pg.prisma);
  });

  it('validates task-persistence-port-contract, reference-persistence-port-contract, and cockpit-ui-query-command-contract', async () => {
    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      now: () => NOW
    });

    const task = createTask({
      id: 'TSK-101',
      title: 'Verify contract persistence round-trip',
      priority: 'P1',
      primaryPillar: 'manotick',
      dueDate: '2026-04-05',
      owner: 'me',
      subtopic: 'Contracts',
      sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick House' }],
      needsReview: true,
      lastSyncedAt: NOW
    });
    const fact = createReferenceFact({
      id: 'REF-101',
      category: 'Account',
      label: 'Escrow code',
      value: 'FILE-9001',
      primaryPillar: 'manotick',
      sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick House' }],
      lastSyncedAt: NOW
    });
    const brief = createPillarStatusBrief({
      pillar: 'manotick',
      summary: 'Manotick contract verification brief.',
      sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick House' }],
      lastSyncedAt: NOW
    });

    await worker.repositories.taskRepository.save(task);
    await worker.repositories.referenceRepository.saveFact(fact);
    await worker.repositories.referenceRepository.saveBrief(brief);

    const storedTask = await worker.repositories.taskRepository.findById('TSK-101');
    const storedFact = await worker.repositories.referenceRepository.findFactById('REF-101');
    const storedBriefs = await worker.repositories.referenceRepository.findAllBriefs();
    expect(TaskDtoSchema.parse(storedTask)).toMatchObject({ id: 'TSK-101' });
    expect(ReferenceFactDtoSchema.parse(storedFact)).toMatchObject({ id: 'REF-101' });
    expect(PillarStatusBriefDtoSchema.parse(storedBriefs[0])).toMatchObject({ pillar: 'manotick' });
    await worker.close();

    const webRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'false',
        COCKPIT_TIME_ZONE: 'America/Toronto'
      },
      now: () => NOW
    });
    const addr = await webRoot.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const [morningRes, tasksRes, refRes, handledRes] = await Promise.all([
        fetch(`${baseUrl}/api/views/morning`),
        fetch(`${baseUrl}/api/views/tasks`),
        fetch(`${baseUrl}/api/views/reference`),
        fetch(`${baseUrl}/api/views/handled`)
      ]);

      expect(morningRes.status).toBe(200);
      expect(tasksRes.status).toBe(200);
      expect(refRes.status).toBe(200);
      expect(handledRes.status).toBe(200);

      expect(MorningViewDtoSchema.parse(await morningRes.json())).toBeTruthy();
      expect(AllTasksViewDtoSchema.parse(await tasksRes.json())).toBeTruthy();
      expect(ReferenceViewDtoSchema.parse(await refRes.json())).toBeTruthy();
      expect(HandledViewDtoSchema.parse(await handledRes.json())).toBeTruthy();

      const triageCmd = CockpitTriageCommandDtoSchema.parse({
        type: 'ACKNOWLEDGE_NEEDS_REVIEW',
        taskIds: ['TSK-101']
      });
      const triageRes = await fetch(`${baseUrl}/api/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(triageCmd)
      });
      expect(triageRes.status).toBe(200);
    } finally {
      await webRoot.stop();
    }
  });

  it('validates sync-delta-envelope-contract 25k-token context compaction', () => {
    const tasks: Task[] = [
      createTask({
        id: 'TSK-201',
        title: 'Active open task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'open',
        lastSyncedAt: NOW,
        sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Manotick' }]
      })
    ];
    for (let i = 0; i < 400; i += 1) {
      tasks.push(
        createTask({
          id: `TSK-${String(300 + i)}`,
          title: `Historical completed commitment ${i}`,
          details: 'x'.repeat(240),
          priority: 'P3',
          primaryPillar: 'personal',
          owner: 'me',
          status: 'done',
          completionSource: 'manual',
          completedAt: `2026-03-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
          lastSyncedAt: NOW,
          sourceNotebooks: [{ notebookId: 'nb-6', notebookName: 'Personal' }]
        })
      );
    }

    const compacted = compactGlobalContextIndex({
      tasks,
      referenceFacts: [],
      generatedAt: NOW,
      tokenBudget: SYNC_CONTEXT_MAX_TOKENS
    });

    expect(compacted.estimatedTokens).toBeLessThanOrEqual(SYNC_CONTEXT_MAX_TOKENS);
    expect(compacted.openAndSnoozedTasks.some((t) => t.id === 'TSK-201')).toBe(true);
    expect(compacted.truncatedOldestCount).toBeGreaterThan(0);
  });

  it('validates knowledge-source-and-extractor-ports with NlmCliAdapter and AgyCliExtractorAdapter stubs', async () => {
    const nlmStub = join(stubDir, 'nlm');
    writeFileSync(
      nlmStub,
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('notebooklm-mcp-cli 0.5.0');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'refresh') {
  console.log('ok');
  process.exit(0);
}
if (args[0] === 'notebook' && args[1] === 'list') {
  console.log(JSON.stringify([
    { id: 'nb-manotick', title: 'Manotick House', tags: ['pillar:manotick'], updated_at: '${NOW}' }
  ]));
  process.exit(0);
}
if (args[0] === 'notebook' && args[1] === 'query') {
  if (!args.includes('--new-conversation')) process.exit(4);
  console.log(JSON.stringify({
    answer: 'Close escrow by Friday.',
    tags: ['pillar:manotick'],
    updated_at: '${NOW}'
  }));
  process.exit(0);
}
process.exit(1);
`,
      'utf8'
    );
    chmodSync(nlmStub, 0o755);

    const capabilities = await verifyNlmCliContract({ binary: nlmStub });
    expect(NlmCliCapabilitiesDtoSchema.parse(capabilities)).toBeTruthy();

    const nlmAdapter = new NlmCliAdapter({ binary: nlmStub, now: () => NOW });
    expect((await nlmAdapter.checkAuth()).authenticated).toBe(true);
    const notebooks = await nlmAdapter.listNotebooks();
    expect(notebooks).toHaveLength(1);
    const snapshot = await nlmAdapter.fetchNotebookSnapshot('nb-manotick');
    expect(snapshot.contentSha256).toMatch(/^[a-f0-9]{64}$/);

    const agyStub = join(stubDir, 'agy');
    const attemptCounter = join(stubDir, 'agy-attempts.txt');
    writeFileSync(attemptCounter, '0', 'utf8');
    writeFileSync(
      agyStub,
      `#!/usr/bin/env node
const fs = require('node:fs');
const count = Number(fs.readFileSync('${attemptCounter}', 'utf8')) + 1;
fs.writeFileSync('${attemptCounter}', String(count), 'utf8');
if (count === 1) {
  console.log('{malformed-json');
  process.exit(0);
}
console.log(JSON.stringify({
  notebookId: 'nb-manotick',
  pillar: 'manotick',
  extractedAt: '${NOW}',
  taskDeltas: [{
    action: 'ADD',
    title: 'Close escrow',
    priority: 'P1',
    primaryPillar: 'manotick',
    owner: 'me',
    sourceNotebooks: [{ notebookId: 'nb-manotick', notebookName: 'Manotick House' }]
  }],
  factDeltas: [],
  pillarBrief: {
    pillar: 'manotick',
    summary: 'Escrow closing this week.',
    sourceNotebooks: [{ notebookId: 'nb-manotick', notebookName: 'Manotick House' }]
  }
}));
`,
      'utf8'
    );
    chmodSync(agyStub, 0o755);

    const agyAdapter = new AgyCliExtractorAdapter({ binary: agyStub, timeoutMs: 10_000 });
    const req: SyncExtractionRequestDto = {
      notebook: { notebookId: 'nb-manotick', notebookName: 'Manotick House' },
      pillar: 'manotick',
      updatedAt: snapshot.updatedAt ?? NOW,
      contentSha256: snapshot.contentSha256,
      notebookContent: snapshot.content,
      contextIndex: {
        generatedAt: NOW,
        tokenBudget: SYNC_CONTEXT_MAX_TOKENS,
        estimatedTokens: 100,
        truncatedOldestCount: 0,
        openAndSnoozedTasks: [],
        activeReferenceFacts: [],
        dismissedAndMergedTasks: [],
        recentDoneTasks: []
      }
    };
    const envelope = await agyAdapter.extractDelta(req);
    expect(SyncDeltaEnvelopeSchema.parse(envelope)).toMatchObject({ pillar: 'manotick' });
  });

  it('validates sync-run-persistence-and-alerting-contract', async () => {
    const webhookPayloads: unknown[] = [];
    const webhookServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        webhookPayloads.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
    const webhookPort = (webhookServer.address() as { port: number }).port;

    try {
      const syncRunRepo = new PrismaSyncRunRepository(pg.prisma);
      await syncRunRepo.recordSyncRun({
        runId: 'contract-run-1',
        startedAt: NOW,
        finishedAt: NOW,
        status: 'failed_auth',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        errorSummary: 'Auth expired',
        remediationHint: 'Run nlm auth refresh',
        notebookStates: []
      });
      const storedRun = await syncRunRepo.findSyncRunById('contract-run-1');
      expect(SyncRunRecordDtoSchema.parse(storedRun)).toMatchObject({ runId: 'contract-run-1' });

      const alertStore = new PrismaDashboardAlertStore(pg.prisma);
      const bannerAdapter = new DashboardBannerAlertAdapter(alertStore);
      const webhookAdapter = new WebhookAlertAdapter({
        env: { COCKPIT_ALERT_WEBHOOK_URL: `http://127.0.0.1:${webhookPort}/alert` }
      });

      const failureAlert = {
        runId: 'contract-run-1',
        occurredAt: NOW,
        errorCode: 'AUTH_EXPIRED',
        message: 'Auth failed',
        remediationCommands: ['nlm auth refresh']
      };
      await bannerAdapter.notifySyncFailure(failureAlert);
      await webhookAdapter.notifySyncFailure(failureAlert);

      const storedAlerts = await alertStore.listAlerts();
      expect(storedAlerts).toHaveLength(1);
      expect(DashboardBannerAlertDtoSchema.parse(storedAlerts[0])).toBeTruthy();
      expect(webhookPayloads).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });
});
