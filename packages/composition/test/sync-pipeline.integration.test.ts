import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createReferenceFact,
  createTask,
  sha256Hex,
  type Pillar
} from '@cockpit/domain';
import type {
  IKnowledgeSourcePort,
  ITaskExtractorPort
} from '@cockpit/application';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from '../../infrastructure/test/helpers/pg-test-harness.js';
import { createWorkerCompositionRoot } from '../src/index.js';

describe('Sync Pipeline PostgreSQL Integration', () => {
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

  it('enforces concurrent lease rejection and 30-minute stale-run recovery in PostgreSQL', async () => {
    const now = '2026-04-01T12:00:00.000Z';
    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => [],
        fetchNotebookSnapshot: async () => {
          throw new Error('unused');
        }
      },
      taskExtractor: {
        extractDelta: async () => {
          throw new Error('unused');
        }
      },
      now: () => now
    });

    try {
      const activeAcquire = await worker.repositories.syncRunRepository.acquireSyncLease(
        'active-run',
        now,
        30
      );
      expect(activeAcquire.acquired).toBe(true);

      const concurrent = await worker.runSyncPipeline({
        runId: 'concurrent-run',
        startedAt: '2026-04-01T12:05:00.000Z'
      });
      expect(concurrent.status).toBe('skipped_locked');
      expect(concurrent.leaseAcquired).toBe(false);

      await worker.repositories.syncRunRepository.releaseSyncLease('active-run');

      await worker.repositories.syncRunRepository.recordSyncRun({
        runId: 'stale-run',
        startedAt: '2026-04-01T11:00:00.000Z',
        status: 'running',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      });
      await worker.repositories.syncRunRepository.acquireSyncLease(
        'stale-run',
        '2026-04-01T11:00:00.000Z',
        30
      );

      const recovered = await worker.runSyncPipeline({
        runId: 'recovery-run',
        startedAt: '2026-04-01T12:00:00.000Z'
      });
      expect(recovered.status).toBe('succeeded');
      expect(recovered.expiredStaleRunIds).toEqual(['stale-run']);
      const staleRecord = await worker.repositories.syncRunRepository.findSyncRunById('stale-run');
      expect(staleRecord?.status).toBe('failed_extraction');
    } finally {
      await worker.close();
    }
  });

  it('commits each pillar transactionally and preserves earlier pillars on mid-run failure', async () => {
    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () => [
        { notebookId: 'nb-manotick', notebookName: 'Manotick', tags: ['pillar:manotick'] },
        { notebookId: 'nb-brockville', notebookName: 'Brockville', tags: ['pillar:brockville'] },
        { notebookId: 'nb-auto', notebookName: 'Auto', tags: ['pillar:auto'] }
      ],
      fetchNotebookSnapshot: async (id) => ({
        notebookId: id,
        notebookName: id,
        tags: [],
        updatedAt: '2026-04-01T12:00:00.000Z',
        content: `Snapshot for ${id}`,
        contentSha256: sha256Hex(`Snapshot for ${id}`)
      })
    };

    const taskExtractor: ITaskExtractorPort = {
      extractDelta: async (req) => {
        if (req.pillar === 'auto') {
          throw new Error('Extractor crashed on auto pillar');
        }
        return {
          notebookId: req.notebook.notebookId,
          pillar: req.pillar,
          extractedAt: '2026-04-01T12:01:00.000Z',
          taskDeltas: [
            {
              action: 'ADD',
              title: `New task for ${req.pillar}`,
              priority: 'P2',
              primaryPillar: req.pillar,
              owner: 'me',
              sourceNotebooks: [req.notebook]
            }
          ],
          factDeltas: [],
          pillarBrief: {
            pillar: req.pillar,
            summary: `Brief for ${req.pillar}`,
            sourceNotebooks: [req.notebook]
          }
        };
      }
    };

    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      knowledgeSource,
      taskExtractor,
      now: () => '2026-04-01T12:02:00.000Z'
    });

    try {
      const result = await worker.runSyncPipeline({
        runId: 'pg-partial-run',
        startedAt: '2026-04-01T12:00:00.000Z'
      });

      expect(result.status).toBe('failed_extraction');
      expect(result.pillarsChecked).toBe(2);
      expect(result.pillarErrors[0]?.pillar).toBe('auto');

      const tasks = await worker.repositories.taskRepository.findAll();
      expect(tasks).toHaveLength(2);
      expect(tasks.every((t) => t.needsReview)).toBe(true);
      expect(await worker.repositories.referenceRepository.findBriefByPillar('manotick')).not.toBeNull();
      expect(await worker.repositories.referenceRepository.findBriefByPillar('brockville')).not.toBeNull();
      expect(await worker.repositories.referenceRepository.findBriefByPillar('auto')).toBeNull();
    } finally {
      await worker.close();
    }
  });

  it('supports single-pillar scoping with six-pillar deduplication and dual-stage secret redaction', async () => {
    const rawKey = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => [
          { notebookId: 'nb-manotick', notebookName: 'Manotick', tags: ['pillar:manotick'] },
          { notebookId: 'nb-brockville', notebookName: 'Brockville', tags: ['pillar:brockville'] }
        ],
        fetchNotebookSnapshot: async (id) => ({
          notebookId: id,
          notebookName: 'Brockville',
          tags: ['pillar:brockville'],
          updatedAt: '2026-04-01T12:00:00.000Z',
          content: `Brockville secret ${rawKey}`,
          contentSha256: sha256Hex(`Brockville secret ${rawKey}`)
        })
      },
      taskExtractor: {
        extractDelta: async (req) => ({
          notebookId: req.notebook.notebookId,
          pillar: req.pillar,
          extractedAt: '2026-04-01T12:01:00.000Z',
          taskDeltas: [{ action: 'NO_CHANGE', matchedTaskId: 'TSK-001' }],
          factDeltas: [{ action: 'NO_CHANGE', matchedFactId: 'REF-001' }]
        })
      },
      now: () => '2026-04-01T12:02:00.000Z'
    });

    try {
      await worker.repositories.taskRepository.save(
        createTask({
          id: 'TSK-001',
          title: 'Manotick existing task',
          priority: 'P1',
          primaryPillar: 'manotick' as Pillar,
          owner: 'me',
          sourceNotebooks: [{ notebookId: 'nb-manotick', notebookName: 'Manotick' }],
          lastSyncedAt: '2026-03-01T00:00:00.000Z'
        })
      );
      await worker.repositories.referenceRepository.saveFact(
        createReferenceFact({
          id: 'REF-001',
          category: 'Account',
          label: 'Ref Code',
          value: 'REF-2026-001',
          primaryPillar: 'relocation',
          sourceNotebooks: [{ notebookId: 'nb-relocation', notebookName: 'Relocation' }],
          lastSyncedAt: '2026-03-01T00:00:00.000Z'
        })
      );

      const first = await worker.runSyncPipeline({
        runId: 'pg-single-1',
        startedAt: '2026-04-01T12:00:00.000Z',
        targetPillar: 'brockville'
      });
      expect(first.status).toBe('succeeded');
      expect(first.pillarsChecked).toBe(1);

      const tasksAfterFirst = await worker.repositories.taskRepository.findAll();
      expect(tasksAfterFirst.some((t) => JSON.stringify(t).includes(rawKey))).toBe(false);
      const secTasks = tasksAfterFirst.filter((t) =>
        t.deduplicationKey?.startsWith('security:nb-brockville:')
      );
      expect(secTasks).toHaveLength(1);
    } finally {
      await worker.close();
    }
  });
});
