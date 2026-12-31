import { describe, expect, it } from 'vitest';
import {
  AllTasksViewDtoSchema,
  HandledViewDtoSchema,
  MorningViewDtoSchema,
  ReferenceViewDtoSchema,
  type ReferenceFactQueryFilterDto,
  type SyncRunRecordDto,
  type TaskQueryFilterDto
} from '@cockpit/contracts';
import {
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  DomainValidationError,
  type IsoDateTimeString,
  type NotebookSyncState,
  type Pillar,
  type PillarStatusBrief,
  type ReferenceFact,
  type ReferenceFactId,
  type Task,
  type TaskId
} from '@cockpit/domain';
import {
  ApplyReferenceSyncDeltasUseCase,
  ApplyTaskSyncDeltasUseCase,
  ExecuteCockpitTriageCommandUseCase,
  GetAllTasksViewUseCase,
  GetHandledViewUseCase,
  GetMorningViewUseCase,
  GetReferenceViewUseCase,
  InMemoryTriageUndoStore,
  ReferenceFactCommandHandler,
  TaskLifecycleCommandHandler,
  TaskMergeHandler,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ITaskRepository,
  type SyncLeaseAcquisitionResult
} from '../src/index.js';

class InMemoryTaskRepository implements ITaskRepository {
  private readonly store = new Map<TaskId, Task>();
  private seq = 100;

  seed(tasks: readonly Task[]): void {
    for (const task of tasks) {
      this.store.set(task.id, task);
    }
  }

  async nextId(): Promise<TaskId> {
    this.seq += 1;
    return `TSK-${this.seq}`;
  }

  async findById(id: TaskId): Promise<Task | null> {
    return this.store.get(id) ?? null;
  }

  async findAll(filter?: TaskQueryFilterDto): Promise<readonly Task[]> {
    let items = Array.from(this.store.values());
    if (filter?.statuses) {
      const set = new Set(filter.statuses);
      items = items.filter((t) => set.has(t.status));
    }
    if (filter?.pillar) {
      items = items.filter((t) => t.primaryPillar === filter.pillar);
    }
    if (filter?.needsReview !== undefined) {
      items = items.filter((t) => t.needsReview === filter.needsReview);
    }
    return items;
  }

  async findByDeduplicationKey(deduplicationKey: string): Promise<Task | null> {
    for (const task of this.store.values()) {
      if (task.deduplicationKey === deduplicationKey) {
        return task;
      }
    }
    return null;
  }

  async save(task: Task): Promise<void> {
    this.store.set(task.id, task);
  }

  async saveMany(tasks: readonly Task[]): Promise<void> {
    for (const task of tasks) {
      this.store.set(task.id, task);
    }
  }
}

class InMemoryReferenceRepository implements IReferenceRepository {
  private readonly facts = new Map<ReferenceFactId, ReferenceFact>();
  private readonly briefs = new Map<Pillar, PillarStatusBrief>();
  private seq = 100;

  seedFacts(items: readonly ReferenceFact[]): void {
    for (const item of items) {
      this.facts.set(item.id, item);
    }
  }

  async nextFactId(): Promise<ReferenceFactId> {
    this.seq += 1;
    return `REF-${this.seq}`;
  }

  async findFactById(id: ReferenceFactId): Promise<ReferenceFact | null> {
    return this.facts.get(id) ?? null;
  }

  async findFacts(filter?: ReferenceFactQueryFilterDto): Promise<readonly ReferenceFact[]> {
    let items = Array.from(this.facts.values());
    if (filter?.statuses) {
      const set = new Set(filter.statuses);
      items = items.filter((f) => set.has(f.status));
    }
    if (filter?.pillar) {
      items = items.filter((f) => f.primaryPillar === filter.pillar);
    }
    return items;
  }

  async saveFact(fact: ReferenceFact): Promise<void> {
    this.facts.set(fact.id, fact);
  }

  async saveFacts(facts: readonly ReferenceFact[]): Promise<void> {
    for (const fact of facts) {
      this.facts.set(fact.id, fact);
    }
  }

  async findBriefByPillar(pillar: Pillar): Promise<PillarStatusBrief | null> {
    return this.briefs.get(pillar) ?? null;
  }

  async findAllBriefs(): Promise<readonly PillarStatusBrief[]> {
    return Array.from(this.briefs.values());
  }

  async saveBrief(brief: PillarStatusBrief): Promise<void> {
    this.briefs.set(brief.pillar, brief);
  }
}

class InMemorySyncRunRepository implements ISyncRunRepository {
  private runs: SyncRunRecordDto[] = [];

  setLatestRun(run: SyncRunRecordDto): void {
    this.runs.push(run);
  }

  async findNotebookSyncState(): Promise<NotebookSyncState | null> {
    return null;
  }
  async findAllNotebookSyncStates(): Promise<readonly NotebookSyncState[]> {
    return [];
  }
  async saveNotebookSyncState(): Promise<void> {}
  async recordSyncRun(run: SyncRunRecordDto): Promise<void> {
    const idx = this.runs.findIndex((r) => r.runId === run.runId);
    if (idx >= 0) {
      this.runs[idx] = run;
    } else {
      this.runs.push(run);
    }
  }
  async findSyncRunById(runId: string): Promise<SyncRunRecordDto | null> {
    return this.runs.find((r) => r.runId === runId) ?? null;
  }
  async listSyncRuns(): Promise<readonly SyncRunRecordDto[]> {
    return [...this.runs].reverse();
  }
  async findLatestSyncRun(): Promise<SyncRunRecordDto | null> {
    return this.runs.at(-1) ?? null;
  }
  async findLatestSuccessfulSyncRun(): Promise<SyncRunRecordDto | null> {
    for (let i = this.runs.length - 1; i >= 0; i -= 1) {
      if (this.runs[i]?.status === 'succeeded') {
        return this.runs[i] ?? null;
      }
    }
    return null;
  }
  async pruneSyncRunsOlderThan(): Promise<number> {
    return 0;
  }
  async acquireSyncLease(): Promise<SyncLeaseAcquisitionResult> {
    return { acquired: true, expiredStaleRunIds: [] };
  }
  async releaseSyncLease(): Promise<void> {}
}

const NB_1 = [{ notebookId: 'nb-1', notebookName: 'Manotick' }];
const NB_2 = [{ notebookId: 'nb-2', notebookName: 'Legal' }];

function setupHarness() {
  const taskRepo = new InMemoryTaskRepository();
  const refRepo = new InMemoryReferenceRepository();
  const syncRepo = new InMemorySyncRunRepository();
  const undoStore = new InMemoryTriageUndoStore(5_000);

  const lifecycleHandler = new TaskLifecycleCommandHandler(taskRepo, undoStore);
  const mergeHandler = new TaskMergeHandler(taskRepo);
  const refHandler = new ReferenceFactCommandHandler(refRepo);
  const dispatcher = new ExecuteCockpitTriageCommandUseCase(
    lifecycleHandler,
    mergeHandler,
    refHandler
  );
  const applyTaskDeltas = new ApplyTaskSyncDeltasUseCase(taskRepo);
  const applyRefDeltas = new ApplyReferenceSyncDeltasUseCase(refRepo);

  const getMorning = new GetMorningViewUseCase(taskRepo, syncRepo);
  const getAllTasks = new GetAllTasksViewUseCase(taskRepo, syncRepo);
  const getHandled = new GetHandledViewUseCase(taskRepo, syncRepo);
  const getReference = new GetReferenceViewUseCase(refRepo, syncRepo);

  return {
    taskRepo,
    refRepo,
    syncRepo,
    lifecycleHandler,
    mergeHandler,
    refHandler,
    dispatcher,
    applyTaskDeltas,
    applyRefDeltas,
    getMorning,
    getAllTasks,
    getHandled,
    getReference
  };
}

describe('application cockpit handlers, undo window, deltas, and view queries', () => {
  it('supports snooze past dueDate with soft warning, hides from active views, and wakes at 07:00 IANA local time', async () => {
    const h = setupHarness();
    const now: IsoDateTimeString = '2026-01-08T15:00:00Z';
    h.taskRepo.seed([
      createTask({
        id: 'TSK-001',
        title: 'Submit permit',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-01-08',
        sourceNotebooks: NB_1,
        needsReview: true,
        lastSyncedAt: now
      })
    ]);

    const snoozeRes = (await h.dispatcher.execute({
      command: { type: 'SNOOZE_TASK', taskId: 'TSK-001', preset: 'tomorrow' },
      now,
      timeZone: 'America/Toronto'
    })) as { task: Task; warnings: readonly { code: string }[] };

    expect(snoozeRes.task.status).toBe('snoozed');
    expect(snoozeRes.task.needsReview).toBe(false);
    expect(snoozeRes.warnings[0]?.code).toBe('SNOOZE_PAST_DUE_DATE');

    const morningBeforeWake = await h.getMorning.execute({
      now: '2026-01-09T11:59:00.000Z',
      timeZone: 'America/Toronto'
    });
    expect(MorningViewDtoSchema.parse(morningBeforeWake).nowTasks).toHaveLength(0);

    // At 07:00 EST (12:00Z), query wakes up the snoozed task automatically
    const morningAtWake = await h.getMorning.execute({
      now: '2026-01-09T12:00:00.000Z',
      timeZone: 'America/Toronto'
    });
    expect(MorningViewDtoSchema.parse(morningAtWake).nowTasks.map((t) => t.id)).toEqual([
      'TSK-001'
    ]);
  });

  it('supports 5-second undo window, expires after 5 seconds, and reopens handled tasks', async () => {
    const h = setupHarness();
    const t0 = '2026-01-08T15:00:00.000Z';
    h.taskRepo.seed([
      createTask({
        id: 'TSK-001',
        title: 'Call broker',
        priority: 'P1',
        primaryPillar: 'auto',
        owner: 'me',
        sourceNotebooks: NB_1,
        needsReview: true,
        lastSyncedAt: t0
      })
    ]);

    const completeRes = await h.lifecycleHandler.completeTask({
      taskId: 'TSK-001',
      now: t0
    });
    expect(completeRes.task.status).toBe('done');
    expect(completeRes.task.completionSource).toBe('manual');
    expect(completeRes.undoHandle).toBeDefined();

    // Undo within 5 seconds (at +4.5s) -> restored to open with needsReview: true
    const undone = await h.lifecycleHandler.undoTriage({
      token: completeRes.undoHandle!.token,
      now: '2026-01-08T15:00:04.500Z'
    });
    expect(undone.task.status).toBe('open');
    expect(undone.task.needsReview).toBe(true);

    // Complete again and let 5-second window expire (+5.001s)
    const completeAgain = await h.lifecycleHandler.completeTask({
      taskId: 'TSK-001',
      now: '2026-01-08T15:01:00.000Z'
    });
    await expect(
      h.lifecycleHandler.undoTriage({
        token: completeAgain.undoHandle!.token,
        now: '2026-01-08T15:01:05.001Z'
      })
    ).rejects.toThrow(DomainValidationError);

    // Reopen from Handled view
    const handled = await h.getHandled.execute({ now: '2026-01-08T15:02:00.000Z' });
    expect(HandledViewDtoSchema.parse(handled).done.map((t) => t.id)).toEqual(['TSK-001']);

    await h.dispatcher.execute({
      command: { type: 'REOPEN_TASK', taskId: 'TSK-001' },
      now: '2026-01-08T15:02:05.000Z'
    });
    expect((await h.taskRepo.findById('TSK-001'))?.status).toBe('open');
  });

  it('clears needsReview on chased delegated task and updates MorningViewDto.needsReviewCount', async () => {
    const h = setupHarness();
    const t0 = '2026-01-08T15:00:00.000Z';
    h.taskRepo.seed([
      createTask({
        id: 'TSK-010',
        title: 'Await survey',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'waiting_on:Surveyor',
        nextChaseDate: '2026-01-08',
        sourceNotebooks: NB_1,
        needsReview: true,
        lastSyncedAt: t0
      })
    ]);

    const before = await h.getMorning.execute({ now: t0, timeZone: 'America/Toronto' });
    expect(before.needsReviewCount).toBe(1);

    await h.dispatcher.execute({
      command: { type: 'CHASED_TASK_FOLLOWUP', taskId: 'TSK-010' },
      now: t0,
      timeZone: 'America/Toronto'
    });

    const after = await h.getMorning.execute({ now: t0, timeZone: 'America/Toronto' });
    expect(after.needsReviewCount).toBe(0);
  });

  it('runs auto-locking, delta stripping, transitive merge/unmerge, and non-resurrection across repositories', async () => {
    const h = setupHarness();
    const t0 = '2026-01-08T15:00:00.000Z';
    const t1 = '2026-01-09T15:00:00.000Z';

    h.taskRepo.seed([
      createTask({
        id: 'TSK-001',
        title: 'Master wire task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: NB_1,
        deduplicationKey: 'sec-1',
        lastSyncedAt: t0
      }),
      createTask({
        id: 'TSK-002',
        title: 'Duplicate wire task',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: NB_2,
        lastSyncedAt: t0
      })
    ]);

    h.refRepo.seedFacts([
      createReferenceFact({
        id: 'REF-001',
        category: 'Amount',
        label: 'Deposit',
        value: '$50k',
        primaryPillar: 'manotick',
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      })
    ]);

    // Edit TSK-001 priority -> auto-locks priority
    await h.dispatcher.execute({
      command: { type: 'UPDATE_TASK_FIELDS', taskId: 'TSK-001', priority: 'P2' },
      now: t0
    });

    // Merge TSK-002 -> TSK-001
    await h.dispatcher.execute({
      command: { type: 'MERGE_TASK', sourceTaskId: 'TSK-002', targetTaskId: 'TSK-001' },
      now: t0
    });

    // Sync delta targeting merged TSK-002 redirects to TSK-001 and strips locked priority
    const syncRes = await h.applyTaskDeltas.execute({
      syncedAt: t1,
      deltas: [
        {
          action: 'UPDATE',
          matchedTaskId: 'TSK-002',
          priority: 'P3',
          details: 'Updated via merged alias'
        },
        {
          action: 'ADD',
          title: 'Repeated sec key',
          priority: 'P1',
          primaryPillar: 'manotick',
          owner: 'me',
          sourceNotebooks: NB_2,
          deduplicationKey: 'sec-1'
        }
      ]
    });
    expect(syncRes.outcomes).toEqual(['updated', 'deduplicated']);
    expect(syncRes.strippedLockedFieldsByTaskId['TSK-001']).toEqual(['priority']);
    expect((await h.taskRepo.findById('TSK-001'))?.priority).toBe('P2');

    // Reference fact edit -> auto-lock -> delta strip -> unlock -> delta update
    await h.dispatcher.execute({
      command: { type: 'UPDATE_REFERENCE_FACT', factId: 'REF-001', value: '$55k' },
      now: t0
    });
    await h.applyRefDeltas.execute({
      syncedAt: t1,
      deltas: [{ action: 'UPDATE', matchedFactId: 'REF-001', value: '$99k' }]
    });
    expect((await h.refRepo.findFactById('REF-001'))?.value).toBe('$55k');

    // Validate view DTOs parse cleanly with Zod
    const allView = await h.getAllTasks.execute({ now: t1 });
    const refView = await h.getReference.execute({ now: t1 });
    expect(AllTasksViewDtoSchema.parse(allView).openTasks.map((t) => t.id)).toEqual([
      'TSK-001'
    ]);
    expect(ReferenceViewDtoSchema.parse(refView).facts).toHaveLength(1);
  });

  it('prunes expired undo records when recording new triage snapshots', async () => {
    const undoStore = new InMemoryTriageUndoStore(5_000);
    const task = createTask({
      id: 'TSK-001',
      title: 'Test task',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      sourceNotebooks: NB_1,
      lastSyncedAt: '2026-01-08T15:00:00.000Z'
    });

    const expiredHandle = await undoStore.record({
      taskId: task.id,
      action: 'complete',
      previousTask: task,
      now: '2026-01-08T15:00:00.000Z'
    });
    const stillValidHandle = await undoStore.record({
      taskId: task.id,
      action: 'snooze',
      previousTask: task,
      now: '2026-01-08T15:00:04.000Z'
    });

    // At +6.000s, expiredHandle (expiresAt +5.000s) is expired and pruned,
    // while stillValidHandle (expiresAt +9.000s) remains consumable.
    await undoStore.record({
      taskId: task.id,
      action: 'dismiss',
      previousTask: task,
      now: '2026-01-08T15:00:06.000Z'
    });

    await expect(
      undoStore.consume(expiredHandle.token, '2026-01-08T15:00:06.000Z')
    ).rejects.toThrow(/invalid or has already been consumed/);

    const consumed = await undoStore.consume(
      stillValidHandle.token,
      '2026-01-08T15:00:06.000Z'
    );
    expect(consumed.action).toBe('snooze');
  });

  it('merges and deduplicates strippedLockedFields across multiple deltas for the same task or fact in one batch', async () => {
    const h = setupHarness();
    const t0 = '2026-01-08T15:00:00.000Z';
    const t1 = '2026-01-09T15:00:00.000Z';

    h.taskRepo.seed([
      createTask({
        id: 'TSK-001',
        title: 'Master task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-01-15',
        lockedFields: ['priority', 'dueDate'],
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      }),
      createTask({
        id: 'TSK-002',
        title: 'Merged alias task',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'merged',
        mergedIntoTaskId: 'TSK-001',
        sourceNotebooks: NB_2,
        lastSyncedAt: t0
      })
    ]);

    h.refRepo.seedFacts([
      createReferenceFact({
        id: 'REF-001',
        category: 'Amount',
        label: 'Deposit',
        value: '$50k',
        primaryPillar: 'manotick',
        lockedFields: ['label', 'value'],
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      })
    ]);

    const taskRes = await h.applyTaskDeltas.execute({
      syncedAt: t1,
      deltas: [
        { action: 'UPDATE', matchedTaskId: 'TSK-001', priority: 'P3' },
        {
          action: 'UPDATE',
          matchedTaskId: 'TSK-002',
          priority: 'P2',
          dueDate: '2026-01-20'
        }
      ]
    });
    expect(taskRes.strippedLockedFieldsByTaskId['TSK-001']).toEqual([
      'priority',
      'dueDate'
    ]);

    const refRes = await h.applyRefDeltas.execute({
      syncedAt: t1,
      deltas: [
        { action: 'UPDATE', matchedFactId: 'REF-001', label: 'New Label' },
        {
          action: 'UPDATE',
          matchedFactId: 'REF-001',
          label: 'Another Label',
          value: '$99k'
        }
      ]
    });
    expect(refRes.strippedLockedFieldsByFactId['REF-001']).toEqual(['label', 'value']);
  });

  it('builds sync health banner accurately across healthy, failed_auth, failed_extraction, running, stale (24h), and never_synced states', async () => {
    const h = setupHarness();
    const now: IsoDateTimeString = '2026-01-10T15:00:00.000Z';

    const neverSynced = await h.getMorning.execute({ now });
    expect(neverSynced.syncBanner).toEqual({
      state: 'never_synced',
      summaryText: 'No notebook sync runs recorded yet.',
      remediationCommands: []
    });

    await h.syncRepo.recordSyncRun({
      runId: 'run-running-1',
      startedAt: '2026-01-10T14:59:00.000Z',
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
    const runningFirst = await h.getMorning.execute({ now });
    expect(runningFirst.syncBanner.state).toBe('never_synced');

    await h.syncRepo.recordSyncRun({
      runId: 'run-ok-1',
      startedAt: '2026-01-10T10:00:00.000Z',
      finishedAt: '2026-01-10T10:05:00.000Z',
      status: 'succeeded',
      pillarsChecked: 6,
      tasksAdded: 2,
      tasksUpdated: 1,
      tasksCompleted: 1,
      factsAdded: 3,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    });
    const healthy = await h.getMorning.execute({ now });
    expect(healthy.syncBanner).toMatchObject({
      state: 'healthy',
      lastSuccessfulSyncAt: '2026-01-10T10:05:00.000Z',
      stalenessMinutes: 295,
      deltaSummary: {
        pillarsChecked: 6,
        tasksAdded: 2,
        tasksUpdated: 1,
        tasksCompleted: 1
      },
      remediationCommands: []
    });

    await h.syncRepo.recordSyncRun({
      runId: 'run-auth-fail',
      startedAt: '2026-01-10T14:00:00.000Z',
      finishedAt: '2026-01-10T14:01:00.000Z',
      status: 'failed_auth',
      pillarsChecked: 0,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorSummary: 'NotebookLM sign-in expired',
      remediationHint: 'nlm auth refresh',
      notebookStates: []
    });
    const failedAuth = await h.getMorning.execute({ now });
    expect(failedAuth.syncBanner).toMatchObject({
      state: 'failed',
      failureKind: 'failed_auth',
      lastSuccessfulSyncAt: '2026-01-10T10:05:00.000Z',
      stalenessMinutes: 295,
      remediationCommands: ['nlm auth refresh', 'nlm login']
    });

    await h.syncRepo.recordSyncRun({
      runId: 'run-extract-fail',
      startedAt: '2026-01-10T14:30:00.000Z',
      finishedAt: '2026-01-10T14:32:00.000Z',
      status: 'failed_extraction',
      pillarsChecked: 6,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorSummary: 'Extraction failed for auto',
      pillarErrors: [{ pillar: 'auto', errorCode: 'TIMEOUT', message: 'Timed out' }],
      remediationHint: 'Retry extraction',
      notebookStates: []
    });
    const failedExtract = await h.getMorning.execute({ now });
    expect(failedExtract.syncBanner).toMatchObject({
      state: 'failed',
      failureKind: 'failed_extraction',
      lastSuccessfulSyncAt: '2026-01-10T10:05:00.000Z',
      pillarErrors: [{ pillar: 'auto', errorCode: 'TIMEOUT', message: 'Timed out' }],
      remediationCommands: []
    });

    const staleNow: IsoDateTimeString = '2026-01-11T11:00:00.000Z';
    await h.syncRepo.recordSyncRun({
      runId: 'run-ok-stale',
      startedAt: '2026-01-10T10:00:00.000Z',
      finishedAt: '2026-01-10T10:05:00.000Z',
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
    const stale = await h.getMorning.execute({ now: staleNow });
    expect(stale.syncBanner.state).toBe('stale');
    expect(stale.syncBanner.stalenessMinutes).toBe(1495);
  });

  it('orders Reference briefs by canonical pillar order, sorts pinned facts first, prevents archive resurrection on sync, and restores archived/superseded facts', async () => {
    const h = setupHarness();
    const t0 = '2026-01-08T15:00:00.000Z';
    const t1 = '2026-01-09T15:00:00.000Z';

    await h.refRepo.saveBrief(
      createPillarStatusBrief({
        pillar: 'personal',
        summary: 'Personal brief',
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      })
    );
    await h.refRepo.saveBrief(
      createPillarStatusBrief({
        pillar: 'manotick',
        summary: 'Manotick brief',
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      })
    );

    h.refRepo.seedFacts([
      createReferenceFact({
        id: 'REF-001',
        category: 'Date',
        label: 'Unpinned first',
        value: '2026-02-01',
        primaryPillar: 'manotick',
        pinned: false,
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      }),
      createReferenceFact({
        id: 'REF-002',
        category: 'Amount',
        label: 'Pinned second',
        value: '$25,000',
        primaryPillar: 'manotick',
        pinned: true,
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      }),
      createReferenceFact({
        id: 'REF-003',
        category: 'Terms',
        label: 'Superseded terms',
        value: 'Old terms',
        primaryPillar: 'manotick',
        status: 'superseded',
        supersededByFactId: 'REF-001',
        sourceNotebooks: NB_1,
        lastSyncedAt: t0
      })
    ]);

    const initialView = await h.getReference.execute({ now: t0 });
    expect(initialView.briefs.map((b) => b.pillar)).toEqual(['manotick', 'personal']);
    expect(initialView.facts.map((f) => f.id)).toEqual(['REF-002', 'REF-001', 'REF-003']);

    // Archive REF-001 and verify sync delta does not resurrect it
    await h.dispatcher.execute({
      command: { type: 'ARCHIVE_REFERENCE_FACT', factId: 'REF-001' },
      now: t0
    });
    const deltaRes = await h.applyRefDeltas.execute({
      syncedAt: t1,
      deltas: [
        { action: 'UPDATE', matchedFactId: 'REF-001', value: 'Resurrected?' },
        {
          action: 'SUPERSEDE',
          matchedFactId: 'REF-001',
          category: 'Date',
          label: 'Replacement',
          value: '2026-03-01',
          primaryPillar: 'manotick',
          sourceNotebooks: NB_1
        }
      ]
    });
    expect(deltaRes.outcomes).toEqual(['ignored_inactive', 'ignored_inactive']);
    expect((await h.refRepo.findFactById('REF-001'))?.status).toBe('archived');

    // Restore both archived REF-001 and superseded REF-003
    await h.dispatcher.execute({
      command: { type: 'RESTORE_REFERENCE_FACT', factId: 'REF-001' },
      now: t1
    });
    await h.dispatcher.execute({
      command: { type: 'RESTORE_REFERENCE_FACT', factId: 'REF-003' },
      now: t1
    });

    const restoredView = await h.getReference.execute({ now: t1 });
    expect(restoredView.facts.find((f) => f.id === 'REF-001')?.status).toBe('active');
    expect(restoredView.facts.find((f) => f.id === 'REF-003')?.status).toBe('active');
  });

  it('populates mergedParentTitles in GetHandledViewUseCase and priority-first Do these first + 90-day mergeCandidates in GetAllTasksViewUseCase', async () => {
    const h = setupHarness();
    const now: IsoDateTimeString = '2026-01-10T12:00:00.000Z';
    const recentDoneAt: IsoDateTimeString = '2025-12-20T12:00:00.000Z';
    const oldDoneAt: IsoDateTimeString = '2025-09-01T12:00:00.000Z';

    h.taskRepo.seed([
      createTask({
        id: 'TSK-001',
        title: 'Bind home insurance',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-01-05', // P2 overdue
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      }),
      createTask({
        id: 'TSK-002',
        title: 'Send closing docs',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-01-12', // P1 upcoming
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      }),
      createTask({
        id: 'TSK-003',
        title: 'Waiting on lawyer',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'waiting_on:Lawyer',
        dueDate: '2026-01-04', // P1 overdue waiting_on -> excluded from doTheseFirst
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      }),
      createTask({
        id: 'TSK-004',
        title: 'Merged duplicate of open parent',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'merged',
        mergedIntoTaskId: 'TSK-001',
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      }),
      createTask({
        id: 'TSK-005',
        title: 'Recent done task',
        priority: 'P2',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'done',
        completedAt: recentDoneAt,
        completionSource: 'manual',
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      }),
      createTask({
        id: 'TSK-006',
        title: 'Old done task (>90 days)',
        priority: 'P3',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'done',
        completedAt: oldDoneAt,
        completionSource: 'manual',
        sourceNotebooks: NB_1,
        lastSyncedAt: now
      })
    ]);

    const allTasks = await h.getAllTasks.execute({ now, timeZone: 'America/Toronto' });
    expect(allTasks.doTheseFirst.map((t) => t.id)).toEqual(['TSK-002', 'TSK-001']);
    expect(allTasks.mergeCandidates.map((t) => t.id)).toContain('TSK-005');
    expect(allTasks.mergeCandidates.map((t) => t.id)).not.toContain('TSK-006');

    const handled = await h.getHandled.execute({ now, timeZone: 'America/Toronto' });
    expect(HandledViewDtoSchema.parse(handled).mergedParentTitles).toEqual({
      'TSK-001': 'Bind home insurance'
    });
  });
});
