import { describe, expect, it } from 'vitest';
import type {
  SecurityAlertDto,
  SyncDeltaEnvelopeDto,
  SyncExtractionRequestDto,
  SyncFailureAlertDto,
  SyncRunRecordDto
} from '@cockpit/contracts';
import {
  createReferenceFact,
  createTask,
  DomainValidationError,
  sha256Hex,
  type NotebookSyncState,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task
} from '@cockpit/domain';
import {
  OrchestrateDeltaSyncUseCase,
  type IAlertChannelPort,
  type IKnowledgeSourcePort,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ISyncTransactionManager,
  type ITaskExtractorPort,
  type ITaskRepository
} from '../src/index.js';

interface InMemoryStore {
  tasks: Map<string, Task>;
  facts: Map<string, ReferenceFact>;
  briefs: Map<string, PillarStatusBrief>;
  notebookStates: Map<string, NotebookSyncState>;
  syncRuns: Map<string, SyncRunRecordDto>;
  lease: { runId: string; expiresAtMs: number } | null;
  taskSeq: number;
  factSeq: number;
  failureAlerts: SyncFailureAlertDto[];
  securityAlerts: SecurityAlertDto[];
}

function createStore(): InMemoryStore {
  return {
    tasks: new Map(),
    facts: new Map(),
    briefs: new Map(),
    notebookStates: new Map(),
    syncRuns: new Map(),
    lease: null,
    taskSeq: 100,
    factSeq: 100,
    failureAlerts: [],
    securityAlerts: []
  };
}

function cloneStore(store: InMemoryStore): InMemoryStore {
  return {
    ...store,
    tasks: new Map(store.tasks),
    facts: new Map(store.facts),
    briefs: new Map(store.briefs),
    notebookStates: new Map(store.notebookStates),
    syncRuns: new Map(store.syncRuns),
    failureAlerts: [...store.failureAlerts],
    securityAlerts: [...store.securityAlerts]
  };
}

function makePorts(store: InMemoryStore) {
  const makeTaskRepo = (target: InMemoryStore): ITaskRepository => ({
    nextId: async () => `TSK-${String(++target.taskSeq).padStart(3, '0')}`,
    findById: async (id) => target.tasks.get(id) ?? null,
    findAll: async () => Array.from(target.tasks.values()),
    findByDeduplicationKey: async (k) =>
      Array.from(target.tasks.values()).find((t) => t.deduplicationKey === k) ?? null,
    save: async (t) => {
      target.tasks.set(t.id, t);
    },
    saveMany: async (ts) => {
      for (const t of ts) target.tasks.set(t.id, t);
    }
  });

  const makeRefRepo = (target: InMemoryStore): IReferenceRepository => ({
    nextFactId: async () => `REF-${String(++target.factSeq).padStart(3, '0')}`,
    findFactById: async (id) => target.facts.get(id) ?? null,
    findFacts: async (filter) =>
      Array.from(target.facts.values()).filter((f) =>
        filter?.statuses ? filter.statuses.includes(f.status) : true
      ),
    saveFact: async (f) => {
      target.facts.set(f.id, f);
    },
    saveFacts: async (fs) => {
      for (const f of fs) target.facts.set(f.id, f);
    },
    findBriefByPillar: async (p) => target.briefs.get(p) ?? null,
    findAllBriefs: async () => Array.from(target.briefs.values()),
    saveBrief: async (b) => {
      target.briefs.set(b.pillar, b);
    }
  });

  const makeSyncRunRepo = (target: InMemoryStore): ISyncRunRepository => ({
    findNotebookSyncState: async (id) => target.notebookStates.get(id) ?? null,
    findAllNotebookSyncStates: async () => Array.from(target.notebookStates.values()),
    saveNotebookSyncState: async (s) => {
      target.notebookStates.set(s.notebookId, s);
    },
    recordSyncRun: async (r) => {
      target.syncRuns.set(r.runId, r);
    },
    findSyncRunById: async (id) => target.syncRuns.get(id) ?? null,
    listSyncRuns: async () => Array.from(target.syncRuns.values()),
    findLatestSyncRun: async () =>
      Array.from(target.syncRuns.values()).at(-1) ?? null,
    findLatestSuccessfulSyncRun: async () =>
      Array.from(target.syncRuns.values())
        .filter((r) => r.status === 'succeeded')
        .at(-1) ?? null,
    pruneSyncRunsOlderThan: async () => 0,
    acquireSyncLease: async (runId, now, staleTimeoutMinutes = 30) => {
      const nowMs = Date.parse(now);
      const staleBeforeMs = nowMs - staleTimeoutMinutes * 60_000;
      const expiredStaleRunIds: string[] = [];
      for (const [id, run] of target.syncRuns.entries()) {
        if (run.status === 'running' && Date.parse(run.startedAt) < staleBeforeMs) {
          expiredStaleRunIds.push(id);
          target.syncRuns.set(id, {
            ...run,
            status: 'failed_extraction',
            finishedAt: now,
            errorSummary: 'Stale run expired',
            remediationHint: 'Re-run sync.'
          });
        }
      }
      if (
        target.lease &&
        target.lease.runId !== runId &&
        target.lease.expiresAtMs > nowMs
      ) {
        return { acquired: false, expiredStaleRunIds };
      }
      target.lease = {
        runId,
        expiresAtMs: nowMs + staleTimeoutMinutes * 60_000
      };
      return { acquired: true, expiredStaleRunIds };
    },
    releaseSyncLease: async (runId) => {
      if (target.lease?.runId === runId) {
        target.lease = null;
      }
    }
  });

  const transactionManager: ISyncTransactionManager = {
    runInTransaction: async (work) => {
      const staged = cloneStore(store);
      const result = await work({
        taskRepository: makeTaskRepo(staged),
        referenceRepository: makeRefRepo(staged),
        syncRunRepository: makeSyncRunRepo(staged)
      });
      store.tasks = staged.tasks;
      store.facts = staged.facts;
      store.briefs = staged.briefs;
      store.notebookStates = staged.notebookStates;
      store.syncRuns = staged.syncRuns;
      store.taskSeq = staged.taskSeq;
      store.factSeq = staged.factSeq;
      return result;
    }
  };

  const alertChannel: IAlertChannelPort = {
    notifySyncFailure: async (a) => {
      store.failureAlerts.push(a);
    },
    notifySecurityFindings: async (a) => {
      store.securityAlerts.push(a);
    }
  };

  return {
    taskRepository: makeTaskRepo(store),
    referenceRepository: makeRefRepo(store),
    syncRunRepository: makeSyncRunRepo(store),
    transactionManager,
    alertChannel
  };
}

describe('OrchestrateDeltaSyncUseCase', () => {
  it('rejects overlapping sync run when an active concurrency lease is held', async () => {
    const store = createStore();
    store.lease = {
      runId: 'active-run',
      expiresAtMs: Date.parse('2026-04-01T12:25:00.000Z')
    };
    const ports = makePorts(store);
    let checkAuthCalled = false;

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      knowledgeSource: {
        checkAuth: async () => {
          checkAuthCalled = true;
          return { authenticated: true };
        },
        listNotebooks: async () => [],
        fetchNotebookSnapshot: async () => {
          throw new Error('Should not be called');
        }
      },
      taskExtractor: {
        extractDelta: async () => {
          throw new Error('Should not be called');
        }
      },
      now: () => '2026-04-01T12:05:00.000Z'
    });

    const result = await useCase.execute({
      runId: 'concurrent-run',
      startedAt: '2026-04-01T12:05:00.000Z'
    });

    expect(result.status).toBe('skipped_locked');
    expect(result.leaseAcquired).toBe(false);
    expect(checkAuthCalled).toBe(false);
    expect(store.lease?.runId).toBe('active-run');
    expect(store.syncRuns.size).toBe(0);
  });

  it('reclaims abandoned sync lease after 30-minute stale-run timeout', async () => {
    const store = createStore();
    store.syncRuns.set('abandoned-run', {
      runId: 'abandoned-run',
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
    store.lease = {
      runId: 'abandoned-run',
      expiresAtMs: Date.parse('2026-04-01T11:30:00.000Z')
    };
    const ports = makePorts(store);

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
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
      now: () => '2026-04-01T12:00:00.000Z'
    });

    const result = await useCase.execute({
      runId: 'recovery-run',
      startedAt: '2026-04-01T12:00:00.000Z'
    });

    expect(result.status).toBe('succeeded');
    expect(result.expiredStaleRunIds).toEqual(['abandoned-run']);
    expect(store.syncRuns.get('abandoned-run')?.status).toBe('failed_extraction');
    expect(store.lease).toBeNull();
  });

  it('preserves already-committed pillars when a later pillar fails during snapshot fetch or extraction', async () => {
    const store = createStore();
    const ports = makePorts(store);

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () => [
        { notebookId: 'nb-manotick', notebookName: 'Manotick', tags: ['pillar:manotick'] },
        { notebookId: 'nb-brockville', notebookName: 'Brockville', tags: ['pillar:brockville'] },
        { notebookId: 'nb-auto', notebookName: 'Auto', tags: ['pillar:auto'] }
      ],
      fetchNotebookSnapshot: async (id) => {
        if (id === 'nb-auto') {
          throw new Error('NotebookLM query timeout on nb-auto');
        }
        return {
          notebookId: id,
          notebookName: id,
          tags: [],
          updatedAt: '2026-04-01T12:00:00.000Z',
          content: `Content for ${id}`,
          contentSha256: sha256Hex(`Content for ${id}`)
        };
      }
    };

    const taskExtractor: ITaskExtractorPort = {
      extractDelta: async (req) => ({
        notebookId: req.notebook.notebookId,
        pillar: req.pillar,
        extractedAt: '2026-04-01T12:01:00.000Z',
        taskDeltas: [
          {
            action: 'ADD',
            title: `Task from ${req.pillar}`,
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
      })
    };

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      knowledgeSource,
      taskExtractor,
      now: () => '2026-04-01T12:02:00.000Z'
    });

    const result = await useCase.execute({
      runId: 'partial-run',
      startedAt: '2026-04-01T12:00:00.000Z'
    });

    expect(result.status).toBe('failed_extraction');
    expect(result.pillarsChecked).toBe(2);
    expect(result.tasksAdded).toBe(2);
    expect(result.pillarErrors).toHaveLength(1);
    expect(result.pillarErrors[0]?.pillar).toBe('auto');
    expect(store.tasks.size).toBe(2);
    expect(Array.from(store.tasks.values()).every((t) => t.needsReview)).toBe(true);
    expect(store.briefs.has('manotick')).toBe(true);
    expect(store.briefs.has('brockville')).toBe(true);
    expect(store.briefs.has('auto')).toBe(false);
    expect(store.lease).toBeNull();
  });

  it('finalizes SyncRun as failed_extraction if pre-pillar listNotebooks throws (never stuck in running)', async () => {
    const store = createStore();
    const ports = makePorts(store);
    const leakedKey = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => {
          throw new Error(`CLI failed with ${leakedKey}`);
        },
        fetchNotebookSnapshot: async () => {
          throw new Error('unused');
        }
      },
      taskExtractor: {
        extractDelta: async () => {
          throw new Error('unused');
        }
      },
      now: () => '2026-04-01T12:01:00.000Z'
    });

    const result = await useCase.execute({
      runId: 'pre-pillar-fail',
      startedAt: '2026-04-01T12:00:00.000Z'
    });

    expect(result.status).toBe('failed_extraction');
    expect(store.syncRuns.get('pre-pillar-fail')?.status).toBe('failed_extraction');
    expect(store.syncRuns.get('pre-pillar-fail')?.errorMessage).not.toContain(leakedKey);
    expect(store.failureAlerts).toHaveLength(1);
    expect(store.lease).toBeNull();
  });

  it('scopes single-pillar sync while deduplicating against global six-pillar context index', async () => {
    const store = createStore();
    const existingOtherPillarTask = createTask({
      id: 'TSK-001',
      title: 'Existing manotick task',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      sourceNotebooks: [{ notebookId: 'nb-manotick', notebookName: 'Manotick' }],
      lastSyncedAt: '2026-03-20T00:00:00.000Z'
    });
    const existingOtherPillarFact = createReferenceFact({
      id: 'REF-001',
      category: 'Vendor',
      label: 'Lawyer',
      value: 'Smith LLP',
      primaryPillar: 'relocation',
      sourceNotebooks: [{ notebookId: 'nb-relocation', notebookName: 'Relocation' }],
      lastSyncedAt: '2026-03-20T00:00:00.000Z'
    });
    store.tasks.set(existingOtherPillarTask.id, existingOtherPillarTask);
    store.facts.set(existingOtherPillarFact.id, existingOtherPillarFact);

    const ports = makePorts(store);
    const fetchedIds: string[] = [];
    let capturedRequest: SyncExtractionRequestDto | undefined;

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => [
          { notebookId: 'nb-manotick', notebookName: 'Manotick', tags: ['pillar:manotick'] },
          { notebookId: 'nb-brockville', notebookName: 'Brockville', tags: ['pillar:brockville'] }
        ],
        fetchNotebookSnapshot: async (id) => {
          fetchedIds.push(id);
          return {
            notebookId: id,
            notebookName: 'Brockville',
            tags: ['pillar:brockville'],
            updatedAt: '2026-04-01T12:00:00.000Z',
            content: 'Brockville content',
            contentSha256: sha256Hex('Brockville content')
          };
        }
      },
      taskExtractor: {
        extractDelta: async (req) => {
          capturedRequest = req;
          return {
            notebookId: req.notebook.notebookId,
            pillar: req.pillar,
            extractedAt: '2026-04-01T12:01:00.000Z',
            taskDeltas: [{ action: 'NO_CHANGE', matchedTaskId: 'TSK-001' }],
            factDeltas: [{ action: 'NO_CHANGE', matchedFactId: 'REF-001' }]
          };
        }
      },
      now: () => '2026-04-01T12:02:00.000Z'
    });

    const result = await useCase.execute({
      runId: 'single-pillar-run',
      startedAt: '2026-04-01T12:00:00.000Z',
      targetPillar: 'brockville'
    });

    expect(result.status).toBe('succeeded');
    expect(result.pillarsChecked).toBe(1);
    expect(fetchedIds).toEqual(['nb-brockville']);
    expect(capturedRequest?.contextIndex.openAndSnoozedTasks.map((t) => t.id)).toEqual(['TSK-001']);
    expect(capturedRequest?.contextIndex.activeReferenceFacts.map((f) => f.id)).toEqual(['REF-001']);
  });

  it('enforces dual-stage secret redaction and creates deduplicated security tasks', async () => {
    const store = createStore();
    const ports = makePorts(store);
    const rawKey = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const rawBearer = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0In0.sig1234567890abcd';
    let extractorInputContent = '';

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => [
          { notebookId: 'nb-1', notebookName: 'Manotick', tags: ['pillar:manotick'] }
        ],
        fetchNotebookSnapshot: async () => ({
          notebookId: 'nb-1',
          notebookName: 'Manotick',
          tags: ['pillar:manotick'],
          updatedAt: '2026-04-01T12:00:00.000Z',
          content: `Found key ${rawKey} and REF-001`,
          contentSha256: sha256Hex(`Found key ${rawKey} and REF-001`)
        })
      },
      taskExtractor: {
        extractDelta: async (req) => {
          extractorInputContent = req.notebookContent;
          const envelope: SyncDeltaEnvelopeDto = {
            notebookId: req.notebook.notebookId,
            pillar: req.pillar,
            extractedAt: '2026-04-01T12:01:00.000Z',
            taskDeltas: [
              {
                action: 'ADD',
                title: `Use Bearer ${rawBearer}`,
                details: `REF-001 details with Bearer ${rawBearer}`,
                priority: 'P1',
                primaryPillar: req.pillar,
                owner: 'me',
                sourceNotebooks: [req.notebook]
              }
            ],
            factDeltas: []
          };
          return envelope;
        }
      },
      now: () => '2026-04-01T12:02:00.000Z'
    });

    const first = await useCase.execute({
      runId: 'redaction-run-1',
      startedAt: '2026-04-01T12:00:00.000Z'
    });

    expect(first.status).toBe('succeeded');
    expect(first.redactionCount).toBeGreaterThanOrEqual(2);
    expect(extractorInputContent).not.toContain(rawKey);
    expect(extractorInputContent).toContain('[REDACTED:API_KEY]');
    expect(extractorInputContent).toContain('REF-001');

    const serializedTasks = JSON.stringify(Array.from(store.tasks.values()));
    expect(serializedTasks).not.toContain(rawKey);
    expect(serializedTasks).not.toContain(rawBearer);
    expect(serializedTasks).toContain('[REDACTED:BEARER_TOKEN]');

    const secTasks = Array.from(store.tasks.values()).filter((t) =>
      t.deduplicationKey?.startsWith('security:nb-1:')
    );
    expect(secTasks).toHaveLength(2);
    expect(store.securityAlerts).toHaveLength(1);
  });

  it('rejects invalid inputs before acquiring lease (NEG-1)', async () => {
    const store = createStore();
    const ports = makePorts(store);
    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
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
      }
    });

    await expect(
      useCase.execute({ runId: '   ', startedAt: '2026-04-01T12:00:00.000Z' })
    ).rejects.toThrow(DomainValidationError);
    expect(store.lease).toBeNull();
  });

  it('releases the global lease if initial recordSyncRun throws', async () => {
    const store = createStore();
    const ports = makePorts(store);
    let recordCalls = 0;
    const failingSyncRunRepo = {
      ...ports.syncRunRepository,
      recordSyncRun: async () => {
        recordCalls += 1;
        throw new Error('duplicate runId');
      }
    };

    const useCase = new OrchestrateDeltaSyncUseCase({
      ...ports,
      syncRunRepository: failingSyncRunRepo,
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
      }
    });

    await expect(
      useCase.execute({ runId: 'run-dup', startedAt: '2026-04-01T12:00:00.000Z' })
    ).rejects.toThrow('duplicate runId');
    expect(recordCalls).toBe(1);
    expect(store.lease).toBeNull();
  });
});
