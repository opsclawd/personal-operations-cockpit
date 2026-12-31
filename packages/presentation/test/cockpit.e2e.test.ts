import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium, expect as pwExpect, type Browser, type Page } from '@playwright/test';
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
import type { SyncRunRecordDto } from '@cockpit/contracts';
import {
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { createCockpitDashboardRoutes } from '../src/index.js';

const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Operations' }];
// Friday 2026-04-03T13:00:00Z -> 09:00 America/Toronto
const FRIDAY_NOW = '2026-04-03T13:00:00.000Z';

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();
  seed(tasks: readonly Task[]): void {
    this.items.clear();
    for (const t of tasks) this.items.set(t.id, t);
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
    for (const t of tasks) this.items.set(t.id, t);
  }
}

class FakeRefRepo implements IReferenceRepository {
  private briefs: PillarStatusBrief[] = [];
  private facts = new Map<string, ReferenceFact>();
  seed(briefs: readonly PillarStatusBrief[], facts: readonly ReferenceFact[]): void {
    this.briefs = [...briefs];
    this.facts.clear();
    for (const f of facts) this.facts.set(f.id, f);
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
    for (const f of facts) this.facts.set(f.id, f);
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
  private runs: SyncRunRecordDto[] = [];
  seed(runs: readonly SyncRunRecordDto[]): void {
    this.runs = [...runs];
  }
  async findLatestSyncRun(): Promise<SyncRunRecordDto | null> {
    return this.runs[0] ?? null;
  }
  async findLatestSuccessfulSyncRun(): Promise<SyncRunRecordDto | null> {
    return this.runs.find((r) => r.status === 'succeeded') ?? null;
  }
  async recordSyncRun(run: SyncRunRecordDto): Promise<void> {
    this.runs.unshift(run);
  }
  async findSyncRunById(runId: string): Promise<SyncRunRecordDto | null> {
    return this.runs.find((r) => r.runId === runId) ?? null;
  }
  async listRecentSyncRuns(): Promise<readonly SyncRunRecordDto[]> {
    return this.runs;
  }
  async pruneSyncRunsOlderThan(): Promise<number> {
    return 0;
  }
  async acquireSyncLease(): Promise<{ acquired: true; expiredStaleRunIds: readonly string[] }> {
    return { acquired: true, expiredStaleRunIds: [] };
  }
  async releaseSyncLease(): Promise<void> {}
}

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function seedStandardScenario(taskRepo: FakeTaskRepo, refRepo: FakeRefRepo, syncRepo: FakeSyncRepo): void {
  taskRepo.seed([
    createTask({
      id: 'TSK-001',
      title: 'Approve payroll run',
      priority: 'P1',
      primaryPillar: 'brockville',
      owner: 'me',
      status: 'open',
      dueDate: '2026-04-02', // overdue
      needsReview: true,
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-002',
      title: 'Sign closing papers',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      status: 'open',
      dueDate: '2026-04-03',
      needsReview: true,
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-003',
      title: 'Renew health insurance',
      priority: 'P2',
      primaryPillar: 'personal',
      owner: 'me',
      status: 'open',
      dueDate: '2026-04-04',
      needsReview: true,
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-004',
      title: 'Submit AI Summit slides',
      priority: 'P1',
      primaryPillar: 'auto',
      owner: 'me',
      status: 'open',
      dueDate: '2026-04-08',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-005',
      title: 'Order server rack PDU',
      priority: 'P2',
      primaryPillar: 'relocation',
      owner: 'me',
      status: 'open',
      dueDate: '2026-04-12',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-006',
      title: 'Confirm Q2 audit schedule',
      priority: 'P2',
      primaryPillar: 'brockville',
      owner: 'waiting_on:Alex',
      status: 'open',
      nextChaseDate: '2026-04-03',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-007',
      title: 'Verify contractor invoice',
      priority: 'P2',
      primaryPillar: 'manotick',
      owner: 'waiting_on:Sam',
      status: 'open',
      nextChaseDate: '2026-04-02',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-008',
      title: 'Check permit status',
      priority: 'P3',
      primaryPillar: 'manotick',
      owner: 'waiting_on:Jordan',
      status: 'open',
      nextChaseDate: '2026-04-07',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    }),
    createTask({
      id: 'TSK-009',
      title: 'Inspect roof flashing',
      priority: 'P3',
      primaryPillar: 'prop-mgmt',
      owner: 'me',
      status: 'open',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: FRIDAY_NOW
    })
  ]);

  refRepo.seed(
    [
      createPillarStatusBrief({
        pillar: 'brockville',
        summary: 'Q2 tax and payroll cycle active.',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    ],
    [
      createReferenceFact({
        id: 'REF-001',
        category: 'Account',
        label: 'Trust Account',
        value: 'ACC-4410',
        primaryPillar: 'brockville',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    ]
  );

  syncRepo.seed([
    {
      runId: 'run-ok-1',
      startedAt: '2026-04-03T12:00:00.000Z',
      finishedAt: '2026-04-03T12:05:00.000Z',
      status: 'succeeded',
      pillarsChecked: 6,
      tasksAdded: 3,
      tasksUpdated: 1,
      tasksCompleted: 0,
      factsAdded: 1,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    }
  ]);
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
}

describe('Cockpit Playwright E2E & VIS-CHECK-1', () => {
  let taskRepo: FakeTaskRepo;
  let refRepo: FakeRefRepo;
  let syncRepo: FakeSyncRepo;
  let server: Server;
  let baseUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    taskRepo = new FakeTaskRepo();
    refRepo = new FakeRefRepo();
    syncRepo = new FakeSyncRepo();
    const undoStore = new InMemoryTriageUndoStore(5_000);
    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: new GetMorningViewUseCase(taskRepo, syncRepo),
      allTasksViewUseCase: new GetAllTasksViewUseCase(taskRepo, syncRepo),
      referenceViewUseCase: new GetReferenceViewUseCase(refRepo, syncRepo, taskRepo),
      handledViewUseCase: new GetHandledViewUseCase(taskRepo, syncRepo),
      triageCommandUseCase: new ExecuteCockpitTriageCommandUseCase(
        new TaskLifecycleCommandHandler(taskRepo, undoStore),
        new TaskMergeHandler(taskRepo),
        new ReferenceFactCommandHandler(refRepo)
      ),
      timeZone: 'America/Toronto',
      now: () => FRIDAY_NOW
    });

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      const body = method === 'POST' ? await readBody(req) : undefined;
      const out = await dispatch(method, url.pathname, {
        search: url.search,
        ...(body !== undefined ? { body } : {})
      });
      res.statusCode = out.statusCode;
      res.setHeader('Content-Type', out.contentType);
      res.end(out.body);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch();
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    seedStandardScenario(taskRepo, refRepo, syncRepo);
  });

  it('AC-1: displays healthy sync bar across all 4 tabs, and renders failed_auth / failed_extraction banners while keeping triage and Reference usable', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    // Stub clipboard API to verify real copy call
    await page.addInitScript(() => {
      (window as unknown as { __copiedCommands: string[] }).__copiedCommands = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedCommands: string[] }).__copiedCommands.push(text);
          }
        }
      });
    });

    await page.goto(baseUrl);
    await pwExpect(page.locator('#cockpit-sync-banner')).toContainText('All 6 pillars checked.');
    await pwExpect(page.locator('.sync-bar.is-failed')).toHaveCount(0);

    // Navigate across all 4 tabs
    for (const tabLabel of ['All tasks', 'Reference', 'Handled', 'Morning']) {
      await page.getByRole('link', { name: tabLabel }).click();
      await pwExpect(page.locator('#cockpit-sync-banner')).toContainText('All 6 pillars checked.');
    }

    // Switch to failed_auth
    syncRepo.seed([
      {
        runId: 'run-fail-auth',
        startedAt: '2026-04-03T12:30:00.000Z',
        finishedAt: '2026-04-03T12:31:00.000Z',
        status: 'failed_auth',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      },
      {
        runId: 'run-ok-prev',
        startedAt: '2026-04-02T10:00:00.000Z',
        finishedAt: '2026-04-02T10:05:00.000Z',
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
      }
    ]);

    await page.reload();
    await pwExpect(page.locator('.sync-bar.is-failed')).toBeVisible();
    await pwExpect(page.locator('.sync-bar.is-failed')).toContainText('Existing tasks and reference facts stay readable, and you can still triage them while sync is paused.');
    await pwExpect(page.locator('button[data-copy-command="nlm auth refresh"]')).toBeVisible();
    await pwExpect(page.locator('button[data-copy-command="nlm login"]')).toBeVisible();

    await page.locator('button[data-copy-command="nlm auth refresh"]').click();
    await pwExpect(page.locator('button[data-copy-command="nlm auth refresh"] .sync-command-copy-tag')).toHaveText('Copied');
    const copied = await page.evaluate(
      () => (window as unknown as { __copiedCommands: string[] }).__copiedCommands
    );
    expect(copied).toEqual(['nlm auth refresh']);

    // Reference reading remains usable
    await page.getByRole('link', { name: 'Reference' }).click();
    await pwExpect(page.locator('#cockpit-main')).toContainText('ACC-4410');

    // Switch to failed_extraction: per-pillar detail without auth commands
    syncRepo.seed([
      {
        runId: 'run-fail-ext',
        startedAt: '2026-04-03T12:45:00.000Z',
        finishedAt: '2026-04-03T12:46:00.000Z',
        status: 'failed_extraction',
        pillarsChecked: 5,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        pillarErrors: [{ pillar: 'brockville', message: 'Notebook timed out' }],
        notebookStates: []
      }
    ]);

    await page.getByRole('link', { name: 'Morning' }).click();
    await pwExpect(page.locator('.sync-bar.is-failed')).toContainText('brockville: Notebook timed out');
    await pwExpect(page.locator('button[data-copy-command="nlm auth refresh"]')).toHaveCount(0);
    await pwExpect(page.locator('button[data-copy-command="nlm login"]')).toHaveCount(0);

    await context.close();
  }, 30_000);

  it('AC-2: Now focus zone cap-of-3, Done + promotion + 5s undo toast, Not now snoozing to Handled -> Snoozed, and Coming up navigation', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(baseUrl);

    const nowCards = page.locator('.now-card');
    await pwExpect(nowCards).toHaveCount(3);
    await pwExpect(nowCards.nth(0)).toContainText('Approve payroll run');
    await pwExpect(nowCards.nth(1)).toContainText('Sign closing papers');
    await pwExpect(nowCards.nth(2)).toContainText('Renew health insurance');

    // Click Done on top task -> TSK-004 promotes + 5s undo toast appears
    await nowCards.nth(0).getByRole('button', { name: 'Done' }).click();
    await pwExpect(page.locator('[data-undo-toast="true"]')).toBeVisible();
    await pwExpect(page.locator('.now-card')).toContainText(['Sign closing papers', 'Renew health insurance', 'Submit AI Summit slides']);

    // Click Undo -> TSK-001 restored
    await page.locator('[data-undo-toast="true"] button.toast-undo-btn').click();
    await pwExpect(page.locator('.now-card').nth(0)).toContainText('Approve payroll run');

    // Click Not now on TSK-001 -> snoozed until 07:00 tomorrow local time, TSK-004 promoted
    await page.locator('.now-card').nth(0).getByRole('button', { name: 'Not now' }).click();
    await pwExpect(page.locator('.now-card')).toContainText(['Sign closing papers', 'Renew health insurance', 'Submit AI Summit slides']);
    const snoozedTask = await taskRepo.findById('TSK-001');
    expect(snoozedTask?.status).toBe('snoozed');
    expect(snoozedTask?.snoozedUntil).toBe('2026-04-04T11:00:00.000Z'); // 07:00 EDT

    // Verify visible under Handled -> Snoozed
    await page.getByRole('link', { name: 'Handled' }).click();
    await pwExpect(page.locator('#cockpit-main')).toContainText('Approve payroll run');

    // Return to Morning, check Coming up excludes Now items and navigates to /tasks?highlight=...
    await page.getByRole('link', { name: 'Morning' }).click();
    await pwExpect(page.locator('.coming-up-row')).toContainText(['Order server rack PDU']);
    await page.locator('.coming-up-row', { hasText: 'Order server rack PDU' }).click();
    await pwExpect(page).toHaveURL(/\/tasks\?highlight=TSK-005/);
    await pwExpect(page.locator('[data-task-id="TSK-005"].is-highlighted')).toBeVisible();

    await context.close();
  }, 30_000);

  it('AC-3 & AC-4: Chase today Friday +2 business-day advancement, Got it, inbox pill clearing, and soft-amber neglected pillar navigation', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(baseUrl);

    // Chase today renders Waiting on: <name> and upcoming footer
    const chaseSection = page.locator('section[aria-labelledby="chase-heading"]');
    await pwExpect(chaseSection).toContainText('Waiting on: Alex');
    await pwExpect(chaseSection).toContainText('Waiting on: Sam');
    await pwExpect(page.locator('.chase-footer')).toContainText('Jordan');

    // Click Chased on Friday -> advances nextChaseDate to Tuesday 2026-04-07
    await page.locator('.chase-row', { hasText: 'Confirm Q2 audit schedule' }).getByRole('button', { name: 'Chased' }).click();
    await pwExpect(chaseSection).not.toContainText('Confirm Q2 audit schedule');
    const chasedTask = await taskRepo.findById('TSK-006');
    expect(chasedTask?.nextChaseDate).toBe('2026-04-07');

    // Click Got it on remaining chase task
    await page.locator('.chase-row', { hasText: 'Verify contractor invoice' }).getByRole('button', { name: 'Got it' }).click();
    await pwExpect(chaseSection).not.toContainText('Verify contractor invoice');
    expect((await taskRepo.findById('TSK-007'))?.status).toBe('done');

    // Inbox pill shows 3 new items to sort -> direct triage decrements to 2
    await pwExpect(page.locator('#unsorted-inbox-pill')).toContainText('3 new items to sort');
    await page.locator('.now-card').nth(0).getByRole('button', { name: 'Done' }).click();
    await pwExpect(page.locator('#unsorted-inbox-pill')).toContainText('2 new items to sort');

    // Click inbox pill -> /tasks?needsReview=true -> Acknowledge all
    await page.locator('#unsorted-inbox-pill').click();
    await pwExpect(page).toHaveURL(/\/tasks\?needsReview=true/);
    await page.getByRole('button', { name: /Acknowledge all/ }).click();
    await pwExpect(page.locator('#unsorted-inbox-pill')).toHaveCount(0);

    // Back to Morning -> neglected pillar prop-mgmt highlighted in soft amber -> navigates to /tasks?pillar=prop-mgmt
    await page.getByRole('link', { name: 'Morning' }).click();
    const neglectedTile = page.locator('.pillar-tile.is-neglected', { hasText: 'prop-mgmt' });
    await pwExpect(neglectedTile).toHaveCount(1);
    await pwExpect(neglectedTile).toContainText('Inspect roof flashing');
    await neglectedTile.click();
    await pwExpect(page).toHaveURL(/\/tasks\?pillar=prop-mgmt/);
    await pwExpect(page.locator('#cockpit-main')).toContainText('Inspect roof flashing');

    await context.close();
  }, 30_000);

  it('handles Empty, Loading, Error/Retry states, and VIS-CHECK-1 responsive viewports (375x812 & 1280x900)', async () => {
    const outDir = join(import.meta.dirname, '..', '..', '..', '.ai-tmp', 'vis-check-1');
    mkdirSync(outDir, { recursive: true });

    // 1. Desktop 1280x900 healthy screenshot
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const desktopPage = await desktopCtx.newPage();
    await desktopPage.goto(baseUrl);
    await assertNoHorizontalOverflow(desktopPage);
    await desktopPage.screenshot({ path: join(outDir, 'morning-healthy-1280.png'), fullPage: true });

    // 2. Mobile 375x812 healthy screenshot
    const mobileCtx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(baseUrl);
    await assertNoHorizontalOverflow(mobilePage);
    await mobilePage.screenshot({ path: join(outDir, 'morning-healthy-375.png'), fullPage: true });

    // 3. Sync-failed screenshots (1280 & 375)
    syncRepo.seed([
      {
        runId: 'run-fail-auth-vis',
        startedAt: '2026-04-03T12:30:00.000Z',
        finishedAt: '2026-04-03T12:31:00.000Z',
        status: 'failed_auth',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      }
    ]);
    await desktopPage.reload();
    await assertNoHorizontalOverflow(desktopPage);
    await desktopPage.screenshot({ path: join(outDir, 'morning-sync-failed-1280.png'), fullPage: true });

    await mobilePage.reload();
    await assertNoHorizontalOverflow(mobilePage);
    await mobilePage.screenshot({ path: join(outDir, 'morning-sync-failed-375.png'), fullPage: true });

    // 4. Error & Retry state via /api/fragment interception
    let failOnce = true;
    await desktopPage.route('**/api/fragment**', async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({ status: 500, body: 'Boom' });
        return;
      }
      await route.continue();
    });
    await desktopPage.getByRole('link', { name: 'All tasks' }).click();
    await pwExpect(desktopPage.locator('#cockpit-main [role="alert"]')).toContainText('Unable to load view');
    await desktopPage.getByRole('button', { name: 'Retry' }).click();
    await pwExpect(desktopPage.locator('#cockpit-main')).toContainText('All open tasks');

    // 5. Empty state
    taskRepo.seed([]);
    await desktopPage.getByRole('link', { name: 'Morning' }).click();
    await pwExpect(desktopPage.locator('#unsorted-inbox-pill')).toHaveCount(0);
    await pwExpect(desktopPage.locator('#cockpit-main')).toContainText('Nothing in Now right now. Your focus queue is clear.');

    await desktopCtx.close();
    await mobileCtx.close();
  }, 30_000);
});
