import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium, expect as pwExpect, type Browser, type Page } from '@playwright/test';
import {
  ApplyTaskSyncDeltasUseCase,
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
import type { SyncRunRecordDto } from '@cockpit/contracts';
import {
  createPillarStatusBrief,
  createTask,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { createCockpitDashboardRoutes } from '../src/index.js';

const NOW = '2025-12-28T15:42:00.000Z';
const NB_1 = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];
const NB_2 = [
  { notebookId: 'nb-2', notebookName: 'Auto Export' },
  { notebookId: 'nb-3', notebookName: 'Partner Meetings' }
];

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();

  seed(tasks: readonly Task[]): void {
    this.items.clear();
    for (const t of tasks) {
      this.items.set(t.id, t);
    }
  }

  async findById(id: TaskId): Promise<Task | null> {
    return this.items.get(id) ?? null;
  }
  async findByIds(ids: readonly TaskId[]): Promise<readonly Task[]> {
    return ids.map((id) => this.items.get(id)).filter((t): t is Task => t !== undefined);
  }
  async findAll(filter?: { needsReview?: boolean }): Promise<readonly Task[]> {
    const all = Array.from(this.items.values());
    if (filter?.needsReview !== undefined) {
      return all.filter((t) => t.needsReview === filter.needsReview);
    }
    return all;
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
  briefs: PillarStatusBrief[] = [];
  facts: ReferenceFact[] = [];
  async findAllBriefs(): Promise<readonly PillarStatusBrief[]> {
    return this.briefs;
  }
  async findBriefByPillar(p: PillarStatusBrief['pillar']): Promise<PillarStatusBrief | null> {
    return this.briefs.find((b) => b.pillar === p) ?? null;
  }
  async saveBrief(brief: PillarStatusBrief): Promise<void> {
    this.briefs.push(brief);
  }
  async findFactById(id: ReferenceFact['id']): Promise<ReferenceFact | null> {
    return this.facts.find((f) => f.id === id) ?? null;
  }
  async findFacts(): Promise<readonly ReferenceFact[]> {
    return this.facts;
  }
  async saveFact(fact: ReferenceFact): Promise<void> {
    this.facts.push(fact);
  }
  async saveFacts(facts: readonly ReferenceFact[]): Promise<void> {
    for (const f of facts) this.facts.push(f);
  }
}

class FakeSyncRepo implements ISyncRunRepository {
  latestRun: SyncRunRecordDto | null = null;
  async findNotebookSyncState() {
    return null;
  }
  async findAllNotebookSyncStates() {
    return [];
  }
  async saveNotebookSyncState() {}
  async recordSyncRun(run: SyncRunRecordDto) {
    this.latestRun = run;
  }
  async findSyncRunById() {
    return this.latestRun;
  }
  async listSyncRuns() {
    return this.latestRun ? [this.latestRun] : [];
  }
  async findLatestSyncRun() {
    return this.latestRun;
  }
  async findLatestSuccessfulSyncRun() {
    return this.latestRun?.status === 'succeeded' ? this.latestRun : null;
  }
  async pruneSyncRunsOlderThan() {
    return 0;
  }
  async acquireSyncLease() {
    return { acquired: true, expiredStaleRunIds: [] };
  }
  async releaseSyncLease() {}
}

describe('All tasks (/tasks) and Handled (/handled) Playwright E2E + visual verification', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;
  let taskRepo: FakeTaskRepo;
  let refRepo: FakeRefRepo;
  let syncRepo: FakeSyncRepo;
  let applyTaskDeltas: ApplyTaskSyncDeltasUseCase;
  let shouldFailTasksQuery = false;
  let shouldFailHandledQuery = false;

  beforeAll(async () => {
    taskRepo = new FakeTaskRepo();
    refRepo = new FakeRefRepo();
    syncRepo = new FakeSyncRepo();
    const undoStore = new InMemoryTriageUndoStore(5_000);
    applyTaskDeltas = new ApplyTaskSyncDeltasUseCase(taskRepo);

    const realAllTasks = new GetAllTasksViewUseCase(taskRepo, syncRepo);
    const realHandled = new GetHandledViewUseCase(taskRepo, syncRepo);

    const guardedAllTasks = {
      execute: async (input: Parameters<GetAllTasksViewUseCase['execute']>[0]) => {
        if (shouldFailTasksQuery) {
          throw new Error('ECONNREFUSED postgres://secret');
        }
        return realAllTasks.execute(input);
      }
    } as unknown as GetAllTasksViewUseCase;

    const guardedHandled = {
      execute: async (input: Parameters<GetHandledViewUseCase['execute']>[0]) => {
        if (shouldFailHandledQuery) {
          throw new Error('ECONNREFUSED postgres://secret');
        }
        return realHandled.execute(input);
      }
    } as unknown as GetHandledViewUseCase;

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: new GetMorningViewUseCase(taskRepo, syncRepo),
      allTasksViewUseCase: guardedAllTasks,
      referenceViewUseCase: new GetReferenceViewUseCase(refRepo, syncRepo, taskRepo),
      handledViewUseCase: guardedHandled,
      triageCommandUseCase: new ExecuteCockpitTriageCommandUseCase(
        new TaskLifecycleCommandHandler(taskRepo, undoStore),
        new TaskMergeHandler(taskRepo),
        new ReferenceFactCommandHandler(refRepo)
      ),
      timeZone: 'America/Toronto',
      now: () => NOW
    });

    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const parsed = new URL(req.url ?? '/', 'http://localhost');
        const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined;
        dispatch(req.method ?? 'GET', parsed.pathname, {
          search: parsed.search,
          body
        })
          .then((result) => {
            res.statusCode = result.statusCode;
            res.setHeader('Content-Type', result.contentType);
            res.end(result.body);
          })
          .catch((err) => {
            res.statusCode = 500;
            res.end(err instanceof Error ? err.message : 'Internal error');
          });
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    shouldFailTasksQuery = false;
    shouldFailHandledQuery = false;

    syncRepo.latestRun = {
      runId: 'run-e2e',
      status: 'succeeded',
      startedAt: '2025-12-28T10:40:00.000Z',
      finishedAt: '2025-12-28T10:42:00.000Z',
      pillarsChecked: 6,
      tasksAdded: 3,
      tasksUpdated: 2,
      tasksCompleted: 1,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    };

    refRepo.briefs = [
      createPillarStatusBrief({
        pillar: 'manotick',
        summary: 'Closing set for Jan 15. Lawyer reviewing final statement.',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      })
    ];
    refRepo.facts = [];

    taskRepo.seed([
      // P1 overdue -> #1 in Do these first + overdue in 14d timeline
      createTask({
        id: 'TSK-001',
        title: 'Chase missing title on second vehicle',
        subtopic: 'Sourcing',
        priority: 'P1',
        primaryPillar: 'auto',
        owner: 'me',
        dueDate: '2025-12-26',
        sourceNotebooks: NB_2,
        needsReview: true,
        lastSyncedAt: NOW
      }),
      // P1 overdue waiting_on -> EXCLUDED from Do these first, INCLUDED in 14d timeline
      createTask({
        id: 'TSK-002',
        title: 'File holding corp annual return',
        subtopic: 'Holding corporation',
        priority: 'P1',
        primaryPillar: 'personal',
        owner: 'waiting_on:Accountant',
        dueDate: '2025-12-27',
        nextChaseDate: '2025-12-28',
        sourceNotebooks: NB_1,
        needsReview: false,
        lastSyncedAt: NOW
      }),
      // P1 upcoming -> #2 in Do these first
      createTask({
        id: 'TSK-003',
        title: 'Send signed closing docs to lawyer',
        subtopic: 'Closing and legal',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2025-12-29',
        sourceNotebooks: NB_1,
        needsReview: true,
        lastSyncedAt: NOW
      }),
      // P1 upcoming -> #3 in Do these first (has locked priority)
      createTask({
        id: 'TSK-004',
        title: 'Confirm container booking for export',
        subtopic: 'Export logistics',
        priority: 'P1',
        primaryPillar: 'auto',
        owner: 'me',
        dueDate: '2025-12-30',
        lockedFields: ['priority'],
        sourceNotebooks: NB_2,
        needsReview: false,
        lastSyncedAt: NOW
      }),
      // P1 upcoming -> #4 in Do these first
      createTask({
        id: 'TSK-005',
        title: 'Bind home insurance from closing day',
        subtopic: 'Closing and legal',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2025-12-31',
        sourceNotebooks: NB_2,
        needsReview: false,
        lastSyncedAt: NOW
      }),
      // P2 overdue -> #5 in Do these first (ranked after all P1s)
      createTask({
        id: 'TSK-006',
        title: 'Order replacement air filters',
        subtopic: 'Facility operations',
        priority: 'P2',
        primaryPillar: 'brockville',
        owner: 'me',
        dueDate: '2025-12-25',
        sourceNotebooks: NB_1,
        needsReview: false,
        lastSyncedAt: NOW
      }),
      // P2 >14 days -> omitted from 14d timeline
      createTask({
        id: 'TSK-007',
        title: 'Write acceptance tests for rent ledger',
        subtopic: 'Build notes',
        priority: 'P2',
        primaryPillar: 'prop-mgmt',
        owner: 'me',
        dueDate: '2026-01-20',
        sourceNotebooks: NB_1,
        needsReview: false,
        lastSyncedAt: NOW
      }),
      // Recent done (< 90 days) -> included in merge search
      createTask({
        id: 'TSK-008',
        title: 'Sign engagement letter with lawyer',
        subtopic: 'Closing and legal',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'done',
        completedAt: '2025-12-27T12:00:00.000Z',
        completionSource: 'manual',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      }),
      // Old done (> 90 days) -> excluded from merge search
      createTask({
        id: 'TSK-009',
        title: 'Legacy summer inspection archive',
        subtopic: 'Property setup',
        priority: 'P3',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'done',
        completedAt: '2025-08-01T12:00:00.000Z',
        completionSource: 'manual',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      }),
      // Closed by sync
      createTask({
        id: 'TSK-010',
        title: 'Pay December storage invoice',
        subtopic: 'Export logistics',
        priority: 'P2',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'done',
        completedAt: '2025-12-28T10:42:00.000Z',
        completionSource: 'sync',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      }),
      // Snoozed task
      createTask({
        id: 'TSK-011',
        title: 'Review shop lease options',
        subtopic: 'Sourcing',
        priority: 'P2',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'snoozed',
        snoozedUntil: '2026-01-04T12:00:00.000Z',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      }),
      // Dismissed task
      createTask({
        id: 'TSK-012',
        title: 'Start a podcast about flipping cars',
        subtopic: 'Sourcing',
        priority: 'P3',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'dismissed',
        dismissedAt: '2025-12-26T14:00:00.000Z',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      }),
      // Merged child pointing to Done parent TSK-008
      createTask({
        id: 'TSK-013',
        title: 'Follow up on lawyer engagement',
        subtopic: 'Closing and legal',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        status: 'merged',
        mergedIntoTaskId: 'TSK-008',
        sourceNotebooks: NB_1,
        lastSyncedAt: NOW
      })
    ]);
  });

  it('verifies Do these first cap/ranking, 14-day timeline, filters, View brief, and needsReview bulk acknowledge', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page: Page = await context.newPage();

    await page.goto(`${baseUrl}/tasks`);
    await pwExpect(page.locator('#all-tasks-view-root')).toBeVisible();

    // Scenario 1: Do these first has exactly 5 tasks, deterministic priority->overdue->dueDate order, excludes waiting_on, zero pinning
    const doFirstIds = await page
      .locator('#do-these-first-heading')
      .locator('..')
      .locator('.do-first-row')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-task-id')));
    expect(doFirstIds).toEqual(['TSK-001', 'TSK-003', 'TSK-004', 'TSK-005', 'TSK-006']);
    expect(doFirstIds).not.toContain('TSK-002');
    await pwExpect(page.locator('button:has-text("Pin")')).toHaveCount(0);

    // Scenario 2: 14-day timeline header, soft amber overdue at top, chronological, omits >14d TSK-007
    await pwExpect(page.locator('#due-14d-heading')).toHaveText('Due by Sun 11 Jan');
    const timelineRows = page.locator('.timeline-row');
    await pwExpect(timelineRows.nth(0)).toHaveClass(/is-overdue-row/);
    await pwExpect(timelineRows.nth(1)).toHaveClass(/is-overdue-row/);
    const timelineIds = await timelineRows.evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-task-id'))
    );
    expect(timelineIds).toEqual(['TSK-006', 'TSK-001', 'TSK-002', 'TSK-003', 'TSK-004', 'TSK-005']);
    expect(timelineIds).not.toContain('TSK-007');

    // Scenario 3: Pillar filter tabs live counts, owner toggle, View brief link
    await pwExpect(page.locator('[data-tasks-filter-pillar="all"]')).toContainText('all 7');
    await pwExpect(page.locator('[data-tasks-filter-pillar="manotick"]')).toContainText('manotick 2');

    await page.locator('[data-tasks-filter-owner="waiting_on"]').click();
    await pwExpect(page.locator('.tasks-pillar-row')).toHaveCount(1);
    await pwExpect(page.locator('.tasks-pillar-row')).toContainText('Waiting on: Accountant');

    await page.locator('[data-tasks-filter-owner="all"]').click();
    await page.locator('[data-tasks-filter-pillar="manotick"]').click();
    await pwExpect(page.locator('.tasks-pillar-row')).toHaveCount(2);

    // Scenario 4: needsReview filter + inline & bulk acknowledge
    await page.locator('[data-tasks-filter-pillar="all"]').click();
    await page.locator('[data-tasks-filter-needs-review]').click();
    await pwExpect(page.locator('.tasks-pillar-row')).toHaveCount(2);
    await page
      .locator('.tasks-pillar-row[data-task-id="TSK-001"] button[data-triage-action="acknowledge"]')
      .click();
    await pwExpect(page.locator('.tasks-pillar-row')).toHaveCount(1);
    await page.getByRole('button', { name: /Acknowledge all \(1\)/ }).click();
    await pwExpect(page.locator('#tasks-filter-empty')).toBeVisible();

    // Reset filter and click View brief -> Reference?pillar=manotick
    await page.locator('[data-tasks-filter-needs-review]').click();
    await page.locator('[data-tasks-pillar-section="manotick"] .view-brief-link').click();
    await pwExpect(page).toHaveURL(/\/reference\?pillar=manotick/);

    await context.close();
  });

  it('verifies inline auto-locking edits, triage actions with 5s undo, overflow menu, duplicate merge modal, and field unlock', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page: Page = await context.newPage();

    await page.goto(`${baseUrl}/tasks`);

    // Scenario 5: Provenance (+1), delegation pill, lock icon on TSK-004, inline priority edit -> locks field
    const tsk001Row = page.locator('.tasks-pillar-row[data-task-id="TSK-001"]');
    await pwExpect(tsk001Row).toContainText('Sourcing');
    await pwExpect(tsk001Row).toContainText('+1');

    const tsk006Row = page.locator('.tasks-pillar-row[data-task-id="TSK-006"]');
    await tsk006Row.locator('[data-inline-edit="priority"]').click();
    await page.locator('#cockpit-floating-popover [data-set-priority="P1"]').click();
    await pwExpect(tsk006Row.locator('[data-inline-edit="priority"] .lock-indicator')).toBeVisible();

    // Inline Dismiss with 5s undo toast + live count update
    await tsk006Row.locator('button[data-triage-action="dismiss"]').click();
    await pwExpect(page.locator('[data-undo-toast="true"]')).toBeVisible();
    await pwExpect(page.locator('[data-tasks-filter-pillar="all"]')).toContainText('all 6');

    // Scenario 6: Overflow menu -> unlock TSK-004 priority & verify sync update can modify it
    const tsk004Row = page.locator('.tasks-pillar-row[data-task-id="TSK-004"]');
    await pwExpect(tsk004Row.locator('[data-inline-edit="priority"] .lock-indicator')).toBeVisible();
    await tsk004Row.locator('[data-open-overflow]').click();
    await pwExpect(page.locator('.overflow-provenance')).toContainText('Auto Export, Partner Meetings');
    await page.locator('[data-unlock-field="priority"]').click();
    await pwExpect(tsk004Row.locator('[data-inline-edit="priority"] .lock-indicator')).toHaveCount(0);

    await applyTaskDeltas.execute({
      syncedAt: '2025-12-28T16:00:00.000Z',
      deltas: [{ action: 'UPDATE', matchedTaskId: 'TSK-004', priority: 'P2' }]
    });
    expect((await taskRepo.findById('TSK-004'))?.priority).toBe('P2');

    // Owner/chase editing via overflow menu
    await tsk004Row.locator('[data-open-overflow]').click();
    await page.locator('[data-overflow-owner]').click();
    await page.locator('#owner-chase-form input[value="waiting_on"]').check();
    await page.locator('#owner-delegate-input').fill('Broker');
    await page.getByRole('button', { name: 'Save owner' }).click();
    await pwExpect(tsk004Row).toContainText('Waiting on: Broker');

    // Searchable duplicate merge modal: includes open + <90d done (TSK-008), excludes >90d done (TSK-009)
    await tsk001Row.locator('[data-open-overflow]').click();
    await page.locator('[data-overflow-merge]').click();
    await pwExpect(page.locator('#merge-modal-title')).toBeVisible();
    await pwExpect(page.locator('[data-merge-target-id="TSK-008"]')).toBeVisible();
    await pwExpect(page.locator('[data-merge-target-id="TSK-009"]')).toHaveCount(0);

    await page.locator('#merge-search-input').fill('engagement');
    await page.locator('[data-merge-target-id="TSK-008"]').click();
    await page.locator('#confirm-merge-btn').click();
    await pwExpect(page.locator('.tasks-pillar-row[data-task-id="TSK-001"]')).toHaveCount(0);

    await context.close();
  });

  it('verifies Handled four-section lifecycle, Morning Not now demotion, Reopen, Unmerge, and Error/Retry + VIS-CHECK-1', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page: Page = await context.newPage();

    // Morning Not now demotes into Handled Snoozed
    await page.goto(`${baseUrl}/`);
    await page.locator('.now-card[data-task-id="TSK-001"] button[data-triage-action="not-now"]').click();

    // Navigate to Handled
    await page.locator('.tab-link[data-tab-id="handled"]').click();
    await pwExpect(page).toHaveURL(/\/handled/);

    // Scenario 7: Four sections + provenance
    await pwExpect(page.locator('#snoozed-heading')).toHaveText('Snoozed');
    await pwExpect(page.locator('#done-heading')).toHaveText('Done');
    await pwExpect(page.locator('#dismissed-heading')).toHaveText('Dismissed');
    await pwExpect(page.locator('#merged-heading')).toHaveText('Merged');

    await pwExpect(page.locator('.handled-row[data-task-id="TSK-001"]')).toContainText('Wakes Mon 29 Dec');
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-011"]')).toContainText('Wakes Sun 4 Jan');
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-008"]')).toContainText('Done by you, Sat 27 Dec');
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-010"]')).toContainText('Closed by sync, today at 05:42');
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-012"]')).toContainText('Dismissed by you, Fri 26 Dec');
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-013"]')).toContainText('Merged into: Sign engagement letter with lawyer');

    // VIS-CHECK-1 Desktop screenshots (1280x900)
    const outDir = join(process.cwd(), '..', '..', '.ai-tmp', 'vis-check-1');
    mkdirSync(outDir, { recursive: true });
    await page.screenshot({ path: join(outDir, 'handled-desktop.png'), fullPage: true });
    await page.goto(`${baseUrl}/tasks`);
    await page.screenshot({ path: join(outDir, 'all-tasks-desktop.png'), fullPage: true });

    // Mobile 375x812 check: zero horizontal overflow and non-clipped overflow menu
    await page.setViewportSize({ width: 375, height: 812 });
    const tasksOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(tasksOverflow).toBe(false);
    await page.locator('.do-first-row [data-open-overflow]').first().click();
    const menuBox = await page.locator('#cockpit-floating-popover').boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(375);
    await page.screenshot({ path: join(outDir, 'all-tasks-mobile.png'), fullPage: true });

    // Scenario 8: Reopen & Unmerge (even when parent TSK-008 is Done)
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/handled`);
    await page.locator('.handled-row[data-task-id="TSK-011"] button[data-triage-action="reopen"]').click();
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-011"]')).toHaveCount(0);
    expect((await taskRepo.findById('TSK-011'))?.status).toBe('open');

    await page.locator('.handled-row[data-task-id="TSK-013"] button[data-triage-action="unmerge"]').click();
    await pwExpect(page.locator('.handled-row[data-task-id="TSK-013"]')).toHaveCount(0);
    expect((await taskRepo.findById('TSK-013'))?.status).toBe('open');
    expect((await taskRepo.findById('TSK-008'))?.status).toBe('done');

    // Scenario 9: Error & Retry recovery on /tasks and /handled
    shouldFailTasksQuery = true;
    await page.goto(`${baseUrl}/tasks`);
    await pwExpect(page.locator('[data-tasks-state="error"]')).toBeVisible();
    shouldFailTasksQuery = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await pwExpect(page.locator('#all-tasks-view-root')).toBeVisible();

    shouldFailHandledQuery = true;
    await page.goto(`${baseUrl}/handled`);
    await pwExpect(page.locator('[data-handled-state="error"]')).toBeVisible();
    shouldFailHandledQuery = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await pwExpect(page.locator('#handled-view-root')).toBeVisible();

    await context.close();
  }, 15_000);
});
