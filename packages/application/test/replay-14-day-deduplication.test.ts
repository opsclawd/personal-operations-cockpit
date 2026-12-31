import { describe, expect, it } from 'vitest';
import type {
  SecurityAlertDto,
  SyncDeltaEnvelopeDto,
  SyncExtractionRequestDto,
  SyncFailureAlertDto,
  SyncRunRecordDto
} from '@cockpit/contracts';
import {
  COCKPIT_PILLARS,
  completeTask,
  dismissTask,
  DomainInvariantError,
  DomainValidationError,
  editTaskFields,
  mergeDuplicateTask,
  parsePillar,
  sha256Hex,
  snoozeTask,
  type NotebookSyncState,
  type Pillar,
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

interface ReplayMetricInput {
  readonly totalCanonicalTasks: number;
  readonly unexpectedDuplicateTasks: number;
}

interface ReplayMetricResult {
  readonly totalCanonicalTasks: number;
  readonly unexpectedDuplicateTasks: number;
  readonly duplicateCreationRate: number;
}

export function evaluateReplayDuplicateRate(
  metrics: ReplayMetricInput,
  maxRate = 0.05
): ReplayMetricResult {
  if (!Number.isFinite(maxRate) || maxRate <= 0 || maxRate > 1) {
    throw new DomainValidationError('maxRate must be in (0, 1].');
  }
  if (
    !Number.isInteger(metrics.totalCanonicalTasks) ||
    metrics.totalCanonicalTasks <= 0 ||
    !Number.isInteger(metrics.unexpectedDuplicateTasks) ||
    metrics.unexpectedDuplicateTasks < 0
  ) {
    throw new DomainValidationError('Replay task counts must be valid non-negative integers.');
  }

  const duplicateCreationRate =
    metrics.unexpectedDuplicateTasks / metrics.totalCanonicalTasks;
  if (duplicateCreationRate > maxRate) {
    throw new DomainInvariantError(
      `14-day replay duplicate-creation rate ${(duplicateCreationRate * 100).toFixed(2)}% exceeds ${(maxRate * 100).toFixed(2)}% threshold.`
    );
  }

  return {
    totalCanonicalTasks: metrics.totalCanonicalTasks,
    unexpectedDuplicateTasks: metrics.unexpectedDuplicateTasks,
    duplicateCreationRate
  };
}

interface SyntheticNotebookEntry {
  readonly dedupKey: string;
  readonly title: string;
  readonly priority: 'P1' | 'P2' | 'P3';
  readonly dueDate?: string;
  readonly owner: string;
  readonly statusHint?: 'open' | 'done';
}

interface SyntheticFactEntry {
  readonly label: string;
  readonly value: string;
  readonly category: 'Date' | 'Amount' | 'Terms' | 'Vendor' | 'Account' | 'Constraint';
}

interface SyntheticDayNotebook {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly pillar: Pillar;
  readonly tasks: readonly SyntheticNotebookEntry[];
  readonly facts: readonly SyntheticFactEntry[];
  readonly briefSummary: string;
}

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
    findLatestSyncRun: async () => Array.from(target.syncRuns.values()).at(-1) ?? null,
    findLatestSuccessfulSyncRun: async () =>
      Array.from(target.syncRuns.values())
        .filter((r) => r.status === 'succeeded')
        .at(-1) ?? null,
    pruneSyncRunsOlderThan: async () => 0,
    acquireSyncLease: async (runId, now, staleTimeoutMinutes = 30) => {
      const nowMs = Date.parse(now);
      if (target.lease && target.lease.runId !== runId && target.lease.expiresAtMs > nowMs) {
        return { acquired: false, expiredStaleRunIds: [] };
      }
      target.lease = { runId, expiresAtMs: nowMs + staleTimeoutMinutes * 60_000 };
      return { acquired: true, expiredStaleRunIds: [] };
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

function build14DaySchedule(): readonly (readonly SyntheticDayNotebook[])[] {
  const days: SyntheticDayNotebook[][] = [];
  for (let day = 1; day <= 14; day++) {
    const dayNotebooks: SyntheticDayNotebook[] = COCKPIT_PILLARS.map((pillar, idx) => {
      const notebookId = `nb-${pillar}`;
      const notebookName = `${pillar} Operations`;
      const baseTasks: SyntheticNotebookEntry[] = [
        {
          dedupKey: `${pillar}-core-1`,
          title: `Verify ${pillar} Q2 permit filing`,
          priority: 'P1',
          dueDate: '2026-04-16',
          owner: 'me',
          statusHint: day >= 10 && idx % 2 === 0 ? 'done' : 'open'
        },
        {
          dedupKey: `${pillar}-core-2`,
          title: `Confirm ${pillar} vendor insurance binder`,
          priority: 'P2',
          dueDate: '2026-04-18',
          owner: 'waiting_on:Broker'
        },
        {
          dedupKey: `${pillar}-core-3`,
          title: `Archive ${pillar} 2025 inspection checklist`,
          priority: 'P3',
          dueDate: '2026-04-22',
          owner: 'me'
        }
      ];

      // Add a new task on day 4 and day 9 per pillar
      if (day >= 4) {
        baseTasks.push({
          dedupKey: `${pillar}-mid-4`,
          title: `Schedule ${pillar} mid-month walkthrough`,
          priority: 'P2',
          dueDate: '2026-04-20',
          owner: 'me'
        });
      }
      if (day >= 9) {
        baseTasks.push({
          dedupKey: `${pillar}-late-9`,
          title: `Review ${pillar} closing invoice`,
          priority: 'P1',
          dueDate: '2026-04-24',
          owner: 'me'
        });
      }

      const baseFacts: SyntheticFactEntry[] = [
        {
          label: `${pillar} reference file`,
          value: `FILE-${1000 + idx}`,
          category: 'Account'
        },
        {
          label: `${pillar} retainer`,
          value: day >= 7 ? `$${2500 + idx * 100}` : `$${2400 + idx * 100}`,
          category: 'Amount'
        }
      ];

      // Only mutate brief summary on odd days so even days test unchanged hash skipping
      const briefVersion = Math.ceil(day / 2);
      return {
        notebookId,
        notebookName,
        pillar,
        tasks: baseTasks,
        facts: baseFacts,
        briefSummary: `${pillar} status brief rev ${briefVersion}: active permits and vendor items tracked.`
      };
    });
    days.push(dayNotebooks);
  }
  return days;
}

describe('14-Day Synthetic Multi-Pillar Replay Deduplication Benchmark (<= 5%)', () => {
  it('enforces <= 5% duplicate-creation rate across 14 days of multi-pillar incremental syncs', async () => {
    const schedule = build14DaySchedule();
    expect(schedule).toHaveLength(14);

    const store = createStore();
    const ports = makePorts(store);
    let activeDayIndex = 0;

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () =>
        schedule[activeDayIndex]!.map((nb) => ({
          notebookId: nb.notebookId,
          notebookName: nb.notebookName,
          tags: [`pillar:${nb.pillar}`],
          updatedAt: `2026-04-${String(activeDayIndex + 1).padStart(2, '0')}T08:00:00.000Z`
        })),
      fetchNotebookSnapshot: async (notebookId) => {
        const nb = schedule[activeDayIndex]!.find((item) => item.notebookId === notebookId)!;
        const content = JSON.stringify({
          tasks: nb.tasks,
          facts: nb.facts,
          briefSummary: nb.briefSummary
        });
        return {
          notebookId: nb.notebookId,
          notebookName: nb.notebookName,
          tags: [`pillar:${nb.pillar}`],
          updatedAt: `2026-04-${String(activeDayIndex + 1).padStart(2, '0')}T08:05:00.000Z`,
          content,
          contentSha256: sha256Hex(content)
        };
      }
    };

    const taskExtractor: ITaskExtractorPort = {
      extractDelta: async (req: SyncExtractionRequestDto): Promise<SyncDeltaEnvelopeDto> => {
        const parsed = JSON.parse(req.notebookContent) as {
          tasks: SyntheticNotebookEntry[];
          facts: SyntheticFactEntry[];
          briefSummary: string;
        };

        const knownTasks = [
          ...req.contextIndex.openAndSnoozedTasks,
          ...req.contextIndex.recentDoneTasks,
          ...req.contextIndex.dismissedAndMergedTasks
        ];

        const taskDeltas = parsed.tasks.map((entry) => {
          const matched = knownTasks.find(
            (t) =>
              t.title === entry.title ||
              t.aliases.includes(entry.title)
          );
          if (!matched) {
            return {
              action: 'ADD' as const,
              title: entry.title,
              priority: entry.priority,
              primaryPillar: req.pillar,
              owner: entry.owner,
              dueDate: entry.dueDate,
              sourceNotebooks: [req.notebook],
              deduplicationKey: entry.dedupKey
            };
          }
          if (entry.statusHint === 'done' && matched.status === 'open') {
            return {
              action: 'MARK_DONE' as const,
              matchedTaskId: matched.id,
              reason: 'Completed in source notebook'
            };
          }
          if (matched.priority !== entry.priority || matched.dueDate !== entry.dueDate) {
            return {
              action: 'UPDATE' as const,
              matchedTaskId: matched.id,
              priority: entry.priority,
              dueDate: entry.dueDate,
              sourceNotebooks: [req.notebook]
            };
          }
          return {
            action: 'NO_CHANGE' as const,
            matchedTaskId: matched.id
          };
        });

        const factDeltas = parsed.facts.map((fact) => {
          const matched = req.contextIndex.activeReferenceFacts.find(
            (f) => f.label === fact.label && f.primaryPillar === req.pillar
          );
          if (!matched) {
            return {
              action: 'ADD' as const,
              category: fact.category,
              label: fact.label,
              value: fact.value,
              primaryPillar: req.pillar,
              sourceNotebooks: [req.notebook]
            };
          }
          if (matched.value !== fact.value) {
            return {
              action: 'SUPERSEDE' as const,
              matchedFactId: matched.id,
              category: fact.category,
              label: fact.label,
              value: fact.value,
              primaryPillar: req.pillar,
              sourceNotebooks: [req.notebook]
            };
          }
          return {
            action: 'NO_CHANGE' as const,
            matchedFactId: matched.id
          };
        });

        return {
          pillar: req.pillar,
          notebookId: req.notebook.notebookId,
          extractedAt: `2026-04-${String(activeDayIndex + 1).padStart(2, '0')}T08:06:00.000Z`,
          taskDeltas,
          factDeltas,
          pillarBrief: {
            pillar: req.pillar,
            summary: parsed.briefSummary,
            sourceNotebooks: [req.notebook]
          }
        };
      }
    };

    let lockedTaskId: string | null = null;
    let dismissedTaskId: string | null = null;

    for (let day = 0; day < 14; day++) {
      activeDayIndex = day;
      const nowIso = `2026-04-${String(day + 1).padStart(2, '0')}T08:10:00.000Z`;
      const useCase = new OrchestrateDeltaSyncUseCase({
        ...ports,
        knowledgeSource,
        taskExtractor,
        now: () => nowIso
      });

      const result = await useCase.execute({
        runId: `replay-day-${day + 1}`,
        startedAt: nowIso
      });
      expect(result.pillarErrors).toEqual([]);
      expect(result.status).toBe('succeeded');

      // Interleave realistic operator actions after day 2 & day 5
      if (day === 1) {
        const allTasks = Array.from(store.tasks.values());
        const targetToLock = allTasks.find((t) => t.deduplicationKey === 'manotick-core-1')!;
        const locked = editTaskFields(
          targetToLock,
          { priority: 'P1', dueDate: '2026-04-12' },
          { now: nowIso }
        );
        store.tasks.set(locked.id, locked);
        lockedTaskId = locked.id;

        const targetToDismiss = allTasks.find((t) => t.deduplicationKey === 'auto-core-3')!;
        const dismissed = dismissTask(targetToDismiss, nowIso);
        store.tasks.set(dismissed.id, dismissed);
        dismissedTaskId = dismissed.id;
      }

      if (day === 4) {
        const allTasks = Array.from(store.tasks.values());
        const toComplete = allTasks.find((t) => t.deduplicationKey === 'personal-core-1');
        if (toComplete && toComplete.status === 'open') {
          store.tasks.set(
            toComplete.id,
            completeTask(toComplete, { source: 'manual', completedAt: nowIso })
          );
        }
        const toSnooze = allTasks.find((t) => t.deduplicationKey === 'brockville-core-3');
        if (toSnooze && toSnooze.status === 'open') {
          const { task: snoozed } = snoozeTask(toSnooze, {
            target: { kind: 'preset', preset: 'tomorrow' },
            now: nowIso,
            timeZone: 'America/Toronto'
          });
          store.tasks.set(snoozed.id, snoozed);
        }
        // Merge a synthetic duplicate into canonical task and ensure transitive resolution holds
        const canonical = allTasks.find((t) => t.deduplicationKey === 'relocation-core-1')!;
        const dup = allTasks.find((t) => t.deduplicationKey === 'relocation-mid-4');
        if (dup && dup.status === 'open') {
          const merged = mergeDuplicateTask(dup, canonical);
          store.tasks.set(merged.targetTask.id, merged.targetTask);
          store.tasks.set(merged.mergedTask.id, merged.mergedTask);
        }
      }
    }

    const finalTasks = Array.from(store.tasks.values());
    const distinctDedupKeys = new Set(
      finalTasks.map((t) => t.deduplicationKey).filter((k): k is string => Boolean(k))
    );
    const unexpectedDuplicateTasks = finalTasks.length - distinctDedupKeys.size;

    const metricResult = evaluateReplayDuplicateRate({
      totalCanonicalTasks: distinctDedupKeys.size,
      unexpectedDuplicateTasks
    });

    expect(metricResult.totalCanonicalTasks).toBe(30); // 6 pillars * 5 unique tasks
    expect(metricResult.duplicateCreationRate).toBeLessThanOrEqual(0.05);

    // Verify locked fields and non-resurrection survived all 14 days
    expect(store.tasks.get(lockedTaskId!)?.dueDate).toBe('2026-04-12');
    expect(store.tasks.get(lockedTaskId!)?.lockedFields).toContain('dueDate');
    expect(store.tasks.get(dismissedTaskId!)?.status).toBe('dismissed');
  });

  it('NEG-1 & threshold failure: rejects >5% duplicate rate and invalid replay parameters without mutating state', () => {
    expect(() =>
      evaluateReplayDuplicateRate({
        totalCanonicalTasks: 100,
        unexpectedDuplicateTasks: 6
      })
    ).toThrow(DomainInvariantError);

    expect(() =>
      evaluateReplayDuplicateRate(
        { totalCanonicalTasks: 10, unexpectedDuplicateTasks: 0 },
        1.5
      )
    ).toThrow(DomainValidationError);

    expect(() =>
      evaluateReplayDuplicateRate(
        { totalCanonicalTasks: 0, unexpectedDuplicateTasks: 0 },
        0.05
      )
    ).toThrow(DomainValidationError);

    expect(() => parsePillar('invalid-pillar')).toThrow(DomainValidationError);
  });
});
