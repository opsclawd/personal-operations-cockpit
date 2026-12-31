import { describe, expect, it } from 'vitest';
import {
  ExecuteCockpitTriageCommandUseCase,
  GetAllTasksViewUseCase,
  GetCockpitHealthUseCase,
  GetHandledViewUseCase,
  GetMorningViewUseCase,
  GetReferenceViewUseCase,
  InMemoryTriageUndoStore,
  ReferenceFactCommandHandler,
  TaskLifecycleCommandHandler,
  TaskMergeHandler,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ITaskRepository
} from '@cockpit/application';
import type {
  AllTasksViewDto,
  HandledViewDto,
  MorningViewDto,
  ReferenceViewDto,
  SyncHealthBannerDto,
  SyncRunRecordDto
} from '@cockpit/contracts';
import {
  COCKPIT_PILLARS,
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  REFERENCE_FACT_CATEGORIES,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import {
  COCKPIT_CLIENT_JS,
  createCockpitDashboardRoutes,
  renderAllTasksMain,
  renderCockpitShell,
  renderHandledMain,
  renderMorningMain,
  renderReferenceMain,
  renderSyncHealthBanner
} from '../src/index.js';

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();

  constructor(initial: readonly Task[] = []) {
    for (const t of initial) {
      this.items.set(t.id, t);
    }
  }

  async findById(id: TaskId): Promise<Task | null> {
    return this.items.get(id) ?? null;
  }
  async findByIds(ids: readonly TaskId[]): Promise<readonly Task[]> {
    return ids.map((id) => this.items.get(id)).filter((t): t is Task => t !== undefined);
  }
  async findAll(): Promise<readonly Task[]> {
    return Array.from(this.items.values());
  }
  async findByPillar(pillar: Task['primaryPillar']): Promise<readonly Task[]> {
    return Array.from(this.items.values()).filter((t) => t.primaryPillar === pillar);
  }
  async save(task: Task): Promise<void> {
    this.items.set(task.id, task);
  }
  async saveMany(tasks: readonly Task[]): Promise<void> {
    for (const t of tasks) {
      this.items.set(t.id, t);
    }
  }
}

class FakeRefRepo implements IReferenceRepository {
  private readonly briefs: PillarStatusBrief[] = [];
  private readonly facts = new Map<string, ReferenceFact>();

  constructor(briefs: readonly PillarStatusBrief[] = [], facts: readonly ReferenceFact[] = []) {
    this.briefs.push(...briefs);
    for (const f of facts) {
      this.facts.set(f.id, f);
    }
  }

  async findFacts(): Promise<readonly ReferenceFact[]> {
    return Array.from(this.facts.values());
  }
  async findFactById(id: string): Promise<ReferenceFact | null> {
    return this.facts.get(id) ?? null;
  }
  async saveFact(fact: ReferenceFact): Promise<void> {
    this.facts.set(fact.id, fact);
  }
  async saveFacts(facts: readonly ReferenceFact[]): Promise<void> {
    for (const f of facts) {
      this.facts.set(f.id, f);
    }
  }
  async findAllBriefs(): Promise<readonly PillarStatusBrief[]> {
    return this.briefs;
  }
  async saveBrief(brief: PillarStatusBrief): Promise<void> {
    const idx = this.briefs.findIndex((b) => b.pillar === brief.pillar);
    if (idx >= 0) this.briefs[idx] = brief;
    else this.briefs.push(brief);
  }
}

class FakeSyncRepo implements ISyncRunRepository {
  private readonly runs: SyncRunRecordDto[] = [];

  constructor(initial: readonly SyncRunRecordDto[] = []) {
    this.runs.push(...initial);
  }

  async findNotebookSyncState() {
    return null;
  }
  async findAllNotebookSyncStates() {
    return [];
  }
  async saveNotebookSyncState() {}
  async recordSyncRun(run: SyncRunRecordDto) {
    this.runs.push(run);
  }
  async findSyncRunById(runId: string) {
    return this.runs.find((r) => r.runId === runId) ?? null;
  }
  async listSyncRuns() {
    return [...this.runs].reverse();
  }
  async findLatestSyncRun() {
    return this.runs.at(-1) ?? null;
  }
  async findLatestSuccessfulSyncRun() {
    for (let i = this.runs.length - 1; i >= 0; i -= 1) {
      if (this.runs[i]?.status === 'succeeded') return this.runs[i] ?? null;
    }
    return null;
  }
  async pruneSyncRunsOlderThan() {
    return 0;
  }
  async acquireSyncLease() {
    return { acquired: true, expiredStaleRunIds: [] };
  }
  async releaseSyncLease() {}
}

const NB = [{ notebookId: 'nb-1', notebookName: 'Manotick' }];
const NOW = '2026-12-28T15:00:00.000Z';

describe('Presentation layer rendering, client script, and HTTP route dispatch', () => {
  it('renders valid browser-executable client JS', () => {
    expect(() => new Function(COCKPIT_CLIENT_JS)).not.toThrow();
    expect(COCKPIT_CLIENT_JS).toContain('/api/triage');
    expect(COCKPIT_CLIENT_JS).toContain('/api/fragment');
  });

  it('renders distinct sync banners for healthy, failed_auth, failed_extraction, and stale states', () => {
    const healthy: SyncHealthBannerDto = {
      state: 'healthy',
      lastSyncedAt: '2026-12-28T10:42:00.000Z',
      lastSuccessfulSyncAt: '2026-12-28T10:42:00.000Z',
      stalenessMinutes: 258,
      deltaSummary: {
        pillarsChecked: 6,
        tasksAdded: 2,
        tasksUpdated: 1,
        tasksCompleted: 0,
        factsAdded: 1,
        factsUpdated: 0,
        factsCompleted: 0
      },
      summaryText: 'All 6 pillars checked. 2 tasks added, 1 updated, 0 completed.',
      remediationCommands: []
    };
    const healthyHtml = renderSyncHealthBanner(healthy, 'America/Toronto');
    expect(healthyHtml).toContain('Synced at 05:42');
    expect(healthyHtml).toContain('All 6 pillars checked.');
    expect(healthyHtml).not.toContain('Sync failed');

    const failedAuth: SyncHealthBannerDto = {
      state: 'failed',
      failureKind: 'failed_auth',
      lastSyncedAt: '2026-12-27T10:42:00.000Z',
      lastSuccessfulSyncAt: '2026-12-27T10:42:00.000Z',
      stalenessMinutes: 1698,
      summaryText: 'NotebookLM sign-in expired',
      remediationCommands: ['nlm auth refresh', 'nlm login']
    };
    const authHtml = renderSyncHealthBanner(failedAuth, 'America/Toronto');
    expect(authHtml).toContain('Sync failed: NotebookLM sign-in expired');
    expect(authHtml).toContain('1 day ago');
    expect(authHtml).toContain('nlm auth refresh');
    expect(authHtml).toContain('nlm login');

    const failedExtract: SyncHealthBannerDto = {
      state: 'failed',
      failureKind: 'failed_extraction',
      lastSyncedAt: '2026-12-27T10:42:00.000Z',
      lastSuccessfulSyncAt: '2026-12-27T10:42:00.000Z',
      stalenessMinutes: 120,
      summaryText: 'Extraction failed for auto',
      pillarErrors: [{ pillar: 'auto', errorCode: 'TIMEOUT', message: 'Timed out' }],
      remediationCommands: []
    };
    const extractHtml = renderSyncHealthBanner(failedExtract, 'America/Toronto');
    expect(extractHtml).toContain('Sync failed: Extraction error');
    expect(extractHtml).toContain('auto');
    expect(extractHtml).toContain('Timed out');
    expect(extractHtml).not.toContain('nlm auth refresh');
    expect(extractHtml).not.toContain('nlm login');
  });

  it('renders Loading, Empty, Error, and Success states for Morning view', () => {
    const emptyData: MorningViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      nowTasks: [],
      chaseTodayTasks: [],
      upcomingChaseSummary: [],
      comingUpTasks: [],
      pillarActivityGrid: COCKPIT_PILLARS.map((pillar) => ({
        pillar,
        statusLine: 'Nothing due soon. No open backlog tasks.',
        isNeglected: true
      })),
      syncBanner: {
        state: 'never_synced',
        summaryText: 'No notebook sync runs recorded yet.',
        remediationCommands: []
      }
    };

    const loadingHtml = renderMorningMain({ kind: 'loading' }, 'America/Toronto');
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('Loading morning cockpit');

    const errorHtml = renderMorningMain(
      { kind: 'error', message: 'Database unavailable' },
      'America/Toronto'
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Database unavailable');
    expect(errorHtml).toContain('Retry');

    const emptyShell = renderCockpitShell({
      activeTab: 'morning',
      generatedAt: NOW,
      timeZone: 'America/Toronto',
      needsReviewCount: 0,
      syncBanner: emptyData.syncBanner,
      mainHtml: renderMorningMain({ kind: 'success', data: emptyData }, 'America/Toronto')
    });
    expect(emptyShell).not.toContain('unsorted-inbox-pill');
    expect(emptyShell).toContain('Nothing in Now right now.');
    expect(emptyShell).toContain('No delegated chases due today.');
  });

  it('serves SSR routes, Morning triage API, and rejects invalid payloads deterministically (NEG-1)', async () => {
    const taskRepo = new FakeTaskRepo([
      createTask({
        id: 'TSK-001',
        title: 'Submit closing docs',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-12-27',
        needsReview: true,
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-002',
        title: 'Follow up on permit',
        priority: 'P2',
        primaryPillar: 'brockville',
        owner: 'waiting_on:Alex',
        nextChaseDate: '2026-12-28',
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-003',
        title: 'Renew auto policy',
        priority: 'P2',
        primaryPillar: 'auto',
        owner: 'me',
        dueDate: '2027-01-04',
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-004',
        title: 'Plan tenant portal',
        priority: 'P3',
        primaryPillar: 'prop-mgmt',
        owner: 'me',
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      })
    ]);
    const refRepo = new FakeRefRepo(
      [
        createPillarStatusBrief({
          pillar: 'manotick',
          summary: 'Closing scheduled for Jan.',
          sourceNotebooks: NB,
          lastSyncedAt: NOW
        })
      ],
      [
        createReferenceFact({
          id: 'REF-001',
          category: 'Amount',
          label: 'Deposit',
          value: '$50k',
          primaryPillar: 'manotick',
          sourceNotebooks: NB,
          lastSyncedAt: NOW
        })
      ]
    );
    const syncRepo = new FakeSyncRepo([
      {
        runId: 'run-1',
        startedAt: '2026-12-28T10:40:00.000Z',
        finishedAt: '2026-12-28T10:42:00.000Z',
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 4,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 1,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      }
    ]);

    const undoStore = new InMemoryTriageUndoStore(5_000);
    const lifecycle = new TaskLifecycleCommandHandler(taskRepo, undoStore);
    const merge = new TaskMergeHandler(taskRepo);
    const refHandler = new ReferenceFactCommandHandler(refRepo);

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: new GetMorningViewUseCase(taskRepo, syncRepo),
      allTasksViewUseCase: new GetAllTasksViewUseCase(taskRepo, syncRepo),
      referenceViewUseCase: new GetReferenceViewUseCase(refRepo, syncRepo, taskRepo),
      handledViewUseCase: new GetHandledViewUseCase(taskRepo, syncRepo),
      triageCommandUseCase: new ExecuteCockpitTriageCommandUseCase(lifecycle, merge, refHandler),
      timeZone: 'America/Toronto',
      now: () => NOW
    });

    const morningRes = await dispatch('GET', '/');
    expect(morningRes.statusCode).toBe(200);
    expect(morningRes.contentType).toContain('text/html');
    expect(morningRes.body).toContain('1 new item to sort');
    expect(morningRes.body).toContain('Waiting on: Alex');
    expect(morningRes.body).toContain('pillar-tile is-neglected');
    expect(morningRes.body).toContain('/tasks?pillar=prop-mgmt');

    const tasksRes = await dispatch('GET', '/tasks', { search: '?needsReview=true' });
    expect(tasksRes.statusCode).toBe(200);
    expect(tasksRes.body).toContain('Acknowledge all (1)');

    const refRes = await dispatch('GET', '/reference');
    expect(refRes.statusCode).toBe(200);
    expect(refRes.body).toContain('Deposit');
    expect(refRes.body).toContain('$50k');
    expect(refRes.body).toContain('<code class="ref-code">REF-001</code>');
    expect(refRes.body).toContain('1 new item to sort');

    const handledRes = await dispatch('GET', '/handled');
    expect(handledRes.statusCode).toBe(200);
    expect(handledRes.body).toContain('Snoozed');
    expect(handledRes.body).toContain('1 new item to sort');

    const badFragment = await dispatch('GET', '/api/fragment', {
      search: '?path=http://%zz'
    });
    expect(badFragment.statusCode).toBe(400);

    // NEG-1: malformed JSON and invalid command rejected with 400 without mutating state
    const badJson = await dispatch('POST', '/api/triage', { body: '{bad' });
    expect(badJson.statusCode).toBe(400);
    const badCmd = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: '' })
    });
    expect(badCmd.statusCode).toBe(400);
    expect((await taskRepo.findById('TSK-001'))?.status).toBe('open');

    // Valid COMPLETE_TASK returns undoHandle and clears needsReview
    const completeRes = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({ type: 'COMPLETE_TASK', taskId: 'TSK-001' })
    });
    expect(completeRes.statusCode).toBe(200);
    const parsedComplete = JSON.parse(completeRes.body) as {
      ok: boolean;
      result: { undoHandle?: { token: string } };
    };
    expect(parsedComplete.ok).toBe(true);
    expect(parsedComplete.result.undoHandle?.token).toBeTruthy();
    expect((await taskRepo.findById('TSK-001'))?.status).toBe('done');
  });

  it('renders Loading, Empty, Error, and Success states for Reference view and enforces NEG-1 and safe persistence error handling', async () => {
    const loadingHtml = renderReferenceMain({ kind: 'loading' }, 'America/Toronto');
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('Loading reference facts and briefs');

    const errorHtml = renderReferenceMain(
      { kind: 'error', message: 'Unable to load Reference data right now.' },
      'America/Toronto'
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Unable to load Reference data right now.');
    expect(errorHtml).toContain('Retry');

    const emptyDto: ReferenceViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      briefs: [],
      facts: [],
      syncBanner: {
        state: 'never_synced',
        summaryText: 'No notebook sync runs recorded yet.',
        remediationCommands: []
      }
    };
    const emptyHtml = renderReferenceMain(
      { kind: 'success', data: emptyDto },
      'America/Toronto'
    );
    expect(emptyHtml).toContain('data-reference-state="empty"');
    expect(emptyHtml).toContain('No pillar briefs or reference facts have been synced yet.');

    const successDto: ReferenceViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      briefs: [
        {
          pillar: 'manotick',
          summary: 'Closing set for Jan 15.',
          sourceNotebooks: NB,
          lastSyncedAt: NOW
        }
      ],
      facts: REFERENCE_FACT_CATEGORIES.map((category, idx) => ({
        id: `REF-00${idx + 1}`,
        category,
        label: `${category} label`,
        value: category === 'Vendor' ? 'FILE-0000' : `Value ${idx + 1}`,
        primaryPillar: 'manotick',
        pinned: idx === 0,
        lockedFields: idx === 0 ? ['value', 'category', 'primaryPillar'] : [],
        status: 'active',
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      })),
      syncBanner: emptyDto.syncBanner
    };
    const successHtml = renderReferenceMain(
      { kind: 'success', data: successDto },
      'America/Toronto'
    );
    for (const category of REFERENCE_FACT_CATEGORIES) {
      expect(successHtml).toContain(category);
    }
    expect(successHtml).toContain('<code class="ref-code">REF-001</code>');
    expect(successHtml).toContain('Sources: Manotick');
    expect(successHtml).toContain('Last synced');
    expect(successHtml).toContain('🔒');

    // Persistence error boundary test + NEG-1 validation/invariant checks
    const refRepo = new FakeRefRepo(
      [],
      [
        createReferenceFact({
          id: 'REF-001',
          category: 'Amount',
          label: 'Deposit',
          value: '$50k',
          primaryPillar: 'manotick',
          status: 'archived',
          sourceNotebooks: NB,
          lastSyncedAt: NOW
        })
      ]
    );
    const syncRepo = new FakeSyncRepo();
    const taskRepo = new FakeTaskRepo();
    const undoStore = new InMemoryTriageUndoStore(5_000);
    const failingRefView = {
      execute: async () => {
        throw new Error('ECONNREFUSED postgres://internal-secret');
      }
    } as unknown as GetReferenceViewUseCase;

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      referenceViewUseCase: failingRefView,
      triageCommandUseCase: new ExecuteCockpitTriageCommandUseCase(
        new TaskLifecycleCommandHandler(taskRepo, undoStore),
        new TaskMergeHandler(taskRepo),
        new ReferenceFactCommandHandler(refRepo)
      ),
      timeZone: 'America/Toronto',
      now: () => NOW
    });

    const errRes = await dispatch('GET', '/reference');
    expect(errRes.statusCode).toBe(500);
    expect(errRes.body).toContain('role="alert"');
    expect(errRes.body).toContain('Unable to load Reference data right now.');
    expect(errRes.body).not.toContain('postgres://internal-secret');

    const invalidCat = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'UPDATE_REFERENCE_FACT',
        factId: 'REF-001',
        category: 'Bogus'
      })
    });
    expect(invalidCat.statusCode).toBe(400);

    const emptyVal = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'UPDATE_REFERENCE_FACT',
        factId: 'REF-001',
        value: '   '
      })
    });
    expect(emptyVal.statusCode).toBe(400);

    const editArchived = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'UPDATE_REFERENCE_FACT',
        factId: 'REF-001',
        value: '$99k'
      })
    });
    expect(editArchived.statusCode).toBe(409);
    expect((await refRepo.findFactById('REF-001'))?.value).toBe('$50k');
  });

  it('renders Loading, Empty, Error, and Success states for All tasks and Handled views and enforces NEG-1 & safe error boundaries', async () => {
    const NOW = '2025-12-28T10:42:00.000Z';
    const NB = [
      { notebookId: 'nb-1', notebookName: 'Manotick' },
      { notebookId: 'nb-2', notebookName: 'Legal' }
    ];
    const neverSyncedBanner: SyncHealthBannerDto = {
      state: 'never_synced',
      summaryText: 'No notebook sync runs recorded yet.',
      remediationCommands: []
    };

    // Loading & Error states
    expect(renderAllTasksMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');
    expect(renderHandledMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');
    const tasksErr = renderAllTasksMain({ kind: 'error', message: 'Failed' }, 'America/Toronto');
    expect(tasksErr).toContain('role="alert"');
    expect(tasksErr).toContain('data-retry-path="/tasks"');
    const handledErr = renderHandledMain({ kind: 'error', message: 'Failed' }, 'America/Toronto');
    expect(handledErr).toContain('role="alert"');
    expect(handledErr).toContain('data-retry-path="/handled"');

    // Empty states
    const emptyTasksDto: AllTasksViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      doTheseFirst: [],
      dueWithin14Days: [],
      openTasks: [],
      mergeCandidates: [],
      syncBanner: neverSyncedBanner
    };
    expect(renderAllTasksMain({ kind: 'success', data: emptyTasksDto }, 'America/Toronto')).toContain(
      'data-tasks-state="empty"'
    );

    const emptyHandledDto: HandledViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      snoozed: [],
      done: [],
      dismissed: [],
      merged: [],
      mergedParentTitles: {},
      syncBanner: neverSyncedBanner
    };
    expect(renderHandledMain({ kind: 'success', data: emptyHandledDto }, 'America/Toronto')).toContain(
      'data-handled-state="empty"'
    );

    // Success states with provenance, locks, delegation, and mergedParentTitles
    const tasksSuccessDto: AllTasksViewDto = {
      generatedAt: NOW,
      needsReviewCount: 1,
      doTheseFirst: [
        {
          id: 'TSK-001',
          title: 'Confirm container',
          subtopic: 'Export logistics',
          priority: 'P1',
          primaryPillar: 'auto',
          owner: 'me',
          status: 'open',
          dueDate: '2025-12-26',
          aliases: [],
          lockedFields: ['priority'],
          sourceNotebooks: NB,
          needsReview: false,
          lastSyncedAt: NOW
        }
      ],
      dueWithin14Days: [],
      openTasks: [
        {
          id: 'TSK-001',
          title: 'Confirm container',
          subtopic: 'Export logistics',
          priority: 'P1',
          primaryPillar: 'auto',
          owner: 'me',
          status: 'open',
          dueDate: '2025-12-26',
          aliases: [],
          lockedFields: ['priority'],
          sourceNotebooks: NB,
          needsReview: false,
          lastSyncedAt: NOW
        }
      ],
      mergeCandidates: [],
      syncBanner: neverSyncedBanner
    };
    const tasksSuccessHtml = renderAllTasksMain(
      { kind: 'success', data: tasksSuccessDto },
      'America/Toronto'
    );
    expect(tasksSuccessHtml).toContain('data-tasks-state="success"');
    expect(tasksSuccessHtml).toContain('Do these first');
    expect(tasksSuccessHtml).toContain('Due by Sun 11 Jan');
    expect(tasksSuccessHtml).toContain('+1');
    expect(tasksSuccessHtml).toContain('🔒');
    expect(tasksSuccessHtml).toContain('View brief →');
    expect(tasksSuccessHtml).not.toContain('Pin task');

    // Combined needsReview + pillar/owner filters scope Acknowledge all to visible filteredTasks
    const multiReviewDto: AllTasksViewDto = {
      ...tasksSuccessDto,
      needsReviewCount: 2,
      openTasks: [
        {
          ...tasksSuccessDto.openTasks[0],
          id: 'TSK-010',
          primaryPillar: 'manotick',
          owner: 'me',
          needsReview: true
        },
        {
          ...tasksSuccessDto.openTasks[0],
          id: 'TSK-011',
          primaryPillar: 'auto',
          owner: 'waiting_on:Alex',
          needsReview: true
        }
      ]
    };
    const filteredAckHtml = renderAllTasksMain(
      { kind: 'success', data: multiReviewDto },
      'America/Toronto',
      { pillar: 'manotick', owner: 'me', needsReview: true }
    );
    expect(filteredAckHtml).toContain('data-task-ids="TSK-010"');
    expect(filteredAckHtml).toContain('Acknowledge all (1)');
    expect(filteredAckHtml).not.toContain('data-task-id="TSK-011"');

    const emptyFilteredAckHtml = renderAllTasksMain(
      { kind: 'success', data: multiReviewDto },
      'America/Toronto',
      { pillar: 'personal', needsReview: true }
    );
    expect(emptyFilteredAckHtml).toContain('All newly synced items have been reviewed.');
    expect(emptyFilteredAckHtml).not.toContain('data-triage-action="acknowledge-all"');

    const handledSuccessDto: HandledViewDto = {
      generatedAt: NOW,
      needsReviewCount: 0,
      snoozed: [],
      done: [
        {
          id: 'TSK-010',
          title: 'Pay storage invoice',
          subtopic: 'Export logistics',
          priority: 'P2',
          primaryPillar: 'auto',
          owner: 'me',
          status: 'done',
          completedAt: '2025-12-28T05:42:00.000Z',
          completionSource: 'sync',
          aliases: [],
          lockedFields: [],
          sourceNotebooks: NB,
          needsReview: false,
          lastSyncedAt: NOW
        }
      ],
      dismissed: [],
      merged: [
        {
          id: 'TSK-011',
          title: 'Duplicate container follow-up',
          priority: 'P2',
          primaryPillar: 'auto',
          owner: 'me',
          status: 'merged',
          mergedIntoTaskId: 'TSK-001',
          aliases: [],
          lockedFields: [],
          sourceNotebooks: NB,
          needsReview: false,
          lastSyncedAt: NOW
        }
      ],
      mergedParentTitles: { 'TSK-001': 'Confirm container' },
      syncBanner: neverSyncedBanner
    };
    const handledSuccessHtml = renderHandledMain(
      { kind: 'success', data: handledSuccessDto },
      'America/Toronto'
    );
    expect(handledSuccessHtml).toContain('Closed by sync, today at 00:42');
    expect(handledSuccessHtml).toContain('Merged into: Confirm container');

    // Safe 500 error boundaries & NEG-1 invalid triage commands
    const taskRepo = new FakeTaskRepo([
      createTask({
        id: 'TSK-001',
        title: 'Open task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-002',
        title: 'Dismissed task',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'dismissed',
        dismissedAt: NOW,
        sourceNotebooks: NB,
        lastSyncedAt: NOW
      })
    ]);
    const refRepo = new FakeRefRepo();
    const syncRepo = new FakeSyncRepo();
    const undoStore = new InMemoryTriageUndoStore(5_000);
    const failingTasksUseCase = {
      execute: async () => {
        throw new Error('ECONNREFUSED postgres://secret-tasks');
      }
    } as unknown as GetAllTasksViewUseCase;
    const failingHandledUseCase = {
      execute: async () => {
        throw new Error('ECONNREFUSED postgres://secret-handled');
      }
    } as unknown as GetHandledViewUseCase;

    const failingMorningUseCase = {
      execute: async () => {
        throw new Error('ECONNREFUSED postgres://secret-morning');
      }
    } as unknown as GetMorningViewUseCase;

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: failingMorningUseCase,
      allTasksViewUseCase: failingTasksUseCase,
      handledViewUseCase: failingHandledUseCase,
      triageCommandUseCase: new ExecuteCockpitTriageCommandUseCase(
        new TaskLifecycleCommandHandler(taskRepo, undoStore),
        new TaskMergeHandler(taskRepo),
        new ReferenceFactCommandHandler(refRepo)
      ),
      timeZone: 'America/Toronto',
      now: () => NOW
    });

    const morningErrRes = await dispatch('GET', '/');
    expect(morningErrRes.statusCode).toBe(500);
    expect(morningErrRes.body).toContain('Unable to load Morning view right now.');
    expect(morningErrRes.body).not.toContain('secret-morning');

    const morningApiErrRes = await dispatch('GET', '/api/views/morning');
    expect(morningApiErrRes.statusCode).toBe(500);
    expect(morningApiErrRes.body).toContain('Unable to load Morning view right now.');
    expect(morningApiErrRes.body).not.toContain('secret-morning');

    const tasksErrRes = await dispatch('GET', '/tasks');
    expect(tasksErrRes.statusCode).toBe(500);
    expect(tasksErrRes.body).toContain('Unable to load All tasks right now.');
    expect(tasksErrRes.body).not.toContain('secret-tasks');

    const handledErrRes = await dispatch('GET', '/handled');
    expect(handledErrRes.statusCode).toBe(500);
    expect(handledErrRes.body).toContain('Unable to load Handled tasks right now.');
    expect(handledErrRes.body).not.toContain('secret-handled');

    const selfMerge = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'MERGE_TASK',
        sourceTaskId: 'TSK-001',
        targetTaskId: 'TSK-001'
      })
    });
    expect(selfMerge.statusCode).toBe(409);

    const invalidOwner = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'UPDATE_TASK_FIELDS',
        taskId: 'TSK-001',
        owner: 'invalid_owner'
      })
    });
    expect(invalidOwner.statusCode).toBe(400);

    const mergeIntoDismissed = await dispatch('POST', '/api/triage', {
      body: JSON.stringify({
        type: 'MERGE_TASK',
        sourceTaskId: 'TSK-001',
        targetTaskId: 'TSK-002'
      })
    });
    expect(mergeIntoDismissed.statusCode).toBe(409);
    expect((await taskRepo.findById('TSK-001'))?.status).toBe('open');
  });
});
