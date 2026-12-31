import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  COCKPIT_PILLARS,
  completeTask,
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  dismissTask,
  mergeDuplicateTask,
  snoozeTask,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { createCockpitDashboardRoutes } from '../src/index.js';

const NOTEBOOK_A = { notebookId: 'nb-1', notebookName: 'Manotick House' } as const;
const NOTEBOOK_B = { notebookId: 'nb-2', notebookName: 'Auto Operations' } as const;
const FRIDAY_NOW = '2026-04-03T13:00:00.000Z';

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();
  seed(tasks: readonly Task[]): void {
    this.items.clear();
    for (const t of tasks) this.items.set(t.id, t);
  }
  async findById(id: TaskId) {
    return this.items.get(id) ?? null;
  }
  async findByIds(ids: readonly TaskId[]) {
    return ids.map((id) => this.items.get(id)).filter((t): t is Task => t !== undefined);
  }
  async findAll(filter?: { needsReview?: boolean }) {
    const all = Array.from(this.items.values());
    if (filter?.needsReview !== undefined) {
      return all.filter((t) => t.needsReview === filter.needsReview);
    }
    return all;
  }
  async findByPillar(pillar: Task['primaryPillar']) {
    return Array.from(this.items.values()).filter((t) => t.primaryPillar === pillar);
  }
  async save(task: Task) {
    this.items.set(task.id, task);
  }
  async saveMany(tasks: readonly Task[]) {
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
  async findFacts() {
    return Array.from(this.facts.values());
  }
  async findFactById(id: string) {
    return this.facts.get(id) ?? null;
  }
  async saveFact(fact: ReferenceFact) {
    this.facts.set(fact.id, fact);
  }
  async saveFacts(facts: readonly ReferenceFact[]) {
    for (const f of facts) this.facts.set(f.id, f);
  }
  async findAllBriefs() {
    return this.briefs;
  }
  async saveBrief(brief: PillarStatusBrief) {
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
    return this.runs.filter((r) => r.status === 'succeeded').at(-1) ?? null;
  }
  async pruneSyncRunsOlderThan() {
    return 0;
  }
  async acquireSyncLease() {
    return { acquired: true, expiredStaleRunIds: [] };
  }
  async releaseSyncLease() {}
}

describe('Calm Utilitarian Visual Conformance & Responsive Breakpoints (1280px & 820px)', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;
  let page: Page;
  let syncRepo: FakeSyncRepo;

  beforeAll(async () => {
    const taskRepo = new FakeTaskRepo();
    const refRepo = new FakeRefRepo();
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
        new ReferenceFactCommandHandler(refRepo),
        undoStore
      ),
      now: () => FRIDAY_NOW,
      timeZone: 'America/Toronto'
    });

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const result = await dispatch(req.method ?? 'GET', url.pathname, {
        search: url.search,
        body: bodyStr
      });
      res.writeHead(result.statusCode, { 'Content-Type': result.contentType });
      res.end(result.body);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const lockedNowTask = createTask({
      id: 'TSK-101',
      title: 'Confirm septic inspection sign-off',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      dueDate: '2026-04-02',
      subtopic: 'Septic',
      lockedFields: ['priority', 'dueDate', 'primaryPillar'],
      sourceNotebooks: [NOTEBOOK_A, NOTEBOOK_B],
      lastSyncedAt: FRIDAY_NOW
    });

    const chaseTask = createTask({
      id: 'TSK-102',
      title: 'Follow up with lawyer on closing binder',
      priority: 'P1',
      primaryPillar: 'brockville',
      owner: 'waiting_on:Lawyer',
      dueDate: '2026-04-03',
      nextChaseDate: '2026-04-03',
      sourceNotebooks: [NOTEBOOK_A],
      lastSyncedAt: FRIDAY_NOW
    });

    const upcomingTask = createTask({
      id: 'TSK-103',
      title: 'Renew auto policy endorsement',
      priority: 'P2',
      primaryPillar: 'auto',
      owner: 'me',
      dueDate: '2026-04-08',
      subtopic: 'Insurance',
      sourceNotebooks: [NOTEBOOK_B],
      lastSyncedAt: FRIDAY_NOW
    });

    const snoozedTask = snoozeTask(
      createTask({
        id: 'TSK-104',
        title: 'Book spring driveway sealing',
        priority: 'P3',
        primaryPillar: 'prop-mgmt',
        owner: 'me',
        sourceNotebooks: [NOTEBOOK_A],
        lastSyncedAt: FRIDAY_NOW
      }),
      { target: { kind: 'preset', preset: 'tomorrow' }, now: FRIDAY_NOW }
    ).task;

    const doneTask = completeTask(
      createTask({
        id: 'TSK-105',
        title: 'Submit T1 personal tax package',
        priority: 'P1',
        primaryPillar: 'personal',
        owner: 'me',
        sourceNotebooks: [NOTEBOOK_A],
        lastSyncedAt: FRIDAY_NOW
      }),
      { source: 'manual', completedAt: FRIDAY_NOW }
    );

    const dismissedTask = dismissTask(
      createTask({
        id: 'TSK-106',
        title: 'Optional moving crate rental',
        priority: 'P3',
        primaryPillar: 'relocation',
        owner: 'me',
        sourceNotebooks: [NOTEBOOK_A],
        lastSyncedAt: FRIDAY_NOW
      }),
      FRIDAY_NOW
    );

    const dupCandidate = createTask({
      id: 'TSK-107',
      title: 'Confirm septic inspection sign-off duplicate',
      priority: 'P2',
      primaryPillar: 'manotick',
      owner: 'me',
      sourceNotebooks: [NOTEBOOK_B],
      lastSyncedAt: FRIDAY_NOW
    });
    const mergedPair = mergeDuplicateTask(dupCandidate, lockedNowTask);

    taskRepo.seed([
      mergedPair.targetTask,
      chaseTask,
      upcomingTask,
      snoozedTask,
      doneTask,
      dismissedTask,
      mergedPair.mergedTask
    ]);

    const briefs = COCKPIT_PILLARS.map((pillar) =>
      createPillarStatusBrief({
        pillar,
        summary: `Active operational status for ${pillar}.`,
        sourceNotebooks: [NOTEBOOK_A],
        lastSyncedAt: FRIDAY_NOW
      })
    );

    const facts: ReferenceFact[] = [
      createReferenceFact({
        id: 'REF-0001',
        category: 'Account',
        label: 'Municipal Permit File',
        value: 'FILE-0000',
        subtopic: 'Permits',
        primaryPillar: 'manotick',
        lockedFields: ['value'],
        sourceNotebooks: [NOTEBOOK_A, NOTEBOOK_B],
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-0002',
        category: 'Account',
        label: 'Relocation Carrier Reference',
        value: 'MOVE-0000',
        subtopic: 'Logistics',
        primaryPillar: 'relocation',
        sourceNotebooks: [NOTEBOOK_A],
        lastSyncedAt: FRIDAY_NOW
      })
    ];
    refRepo.seed(briefs, facts);

    syncRepo.seed([
      {
        runId: 'sync-failed-auth',
        startedAt: '2026-04-03T12:45:00.000Z',
        finishedAt: '2026-04-03T12:45:05.000Z',
        status: 'failed_auth',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        errorSummary: 'NotebookLM authentication expired',
        remediationHint: 'Run nlm auth refresh (or nlm login) on the workstation.',
        notebookStates: []
      }
    ]);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces calm utilitarian tokens, monospace accents, lock icons, +N badges, and non-clipping overflow across all 4 views', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });

    const routes = [
      { path: '/', tabLabel: 'Morning' },
      { path: '/tasks', tabLabel: 'All tasks' },
      { path: '/reference', tabLabel: 'Reference' },
      { path: '/handled', tabLabel: 'Handled' }
    ] as const;

    for (const route of routes) {
      await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'networkidle' });

      // 4-tab navigation shell & active tab
      const tabs = page.locator('.tab-link');
      await pwExpect(tabs).toHaveCount(4);
      await pwExpect(page.locator('.tab-link[aria-current="page"]')).toHaveText(route.tabLabel);

      // Semantic palette tokens & computed body canvas
      const tokens = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        return {
          bgCanvas: rootStyle.getPropertyValue('--bg-canvas').trim().toUpperCase(),
          bgSurface: rootStyle.getPropertyValue('--bg-surface').trim().toUpperCase(),
          inkPrimary: rootStyle.getPropertyValue('--ink-primary').trim().toUpperCase(),
          actionPrimary: rootStyle.getPropertyValue('--action-primary-bg').trim().toUpperCase(),
          actionSecondary: rootStyle.getPropertyValue('--action-secondary-bg').trim().toUpperCase(),
          bannerFailed: rootStyle.getPropertyValue('--bg-sync-failed').trim().toUpperCase()
        };
      });
      expect(tokens.bgCanvas).toBe('#E4E8E5');
      expect(tokens.bgSurface).toBe('#FFFFFF');
      expect(tokens.inkPrimary).toBe('#141916');
      expect(tokens.actionPrimary).toBe('#16446E');
      expect(tokens.actionSecondary).toBe('#DCE8F4');
      expect(tokens.bannerFailed).toBe('#F5A614');

      // CLI recovery commands render in monospace inside sync-failed banner
      const cliCodeFont = await page
        .locator('.sync-command-btn')
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily.toLowerCase());
      expect(cliCodeFont).toMatch(/mono|consolas|menlo|sfmono/);

      // Pillar slugs render in monospace on every view
      const pillarSlugFont = await page
        .locator('.pillar-pill, .pillar-tile-name')
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily.toLowerCase());
      expect(pillarSlugFont).toMatch(/mono|consolas|menlo|sfmono/);
    }

    // Morning view: lock icons & +N provenance badge
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await pwExpect(page.locator('.now-card .lock-indicator').first()).toBeVisible();
    await pwExpect(page.locator('.now-card .provenance-badge').first()).toContainText('+1');

    // All tasks view: non-clipping overflow controls
    await page.goto(`${baseUrl}/tasks`, { waitUntil: 'networkidle' });
    const overflowCheck = await page.evaluate(() => {
      const btn = document.querySelector('.btn-overflow') as HTMLElement | null;
      const row = btn?.closest('.do-first-row, .tasks-pillar-row') as HTMLElement | null;
      if (!btn || !row) return null;
      const btnRect = btn.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      return {
        btnRight: btnRect.right,
        rowRight: rowRect.right,
        viewportWidth: window.innerWidth,
        btnWidth: btnRect.width,
        btnHeight: btnRect.height
      };
    });
    expect(overflowCheck).not.toBeNull();
    expect(overflowCheck!.btnWidth).toBeGreaterThan(0);
    expect(overflowCheck!.btnHeight).toBeGreaterThan(0);
    expect(overflowCheck!.btnRight).toBeLessThanOrEqual(overflowCheck!.rowRight + 1);
    expect(overflowCheck!.btnRight).toBeLessThanOrEqual(overflowCheck!.viewportWidth);

    // Reference view: structured reference code monospace & lock indicator
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });
    const refCodeFont = await page
      .locator('.ref-fact-value.is-code')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily.toLowerCase());
    expect(refCodeFont).toMatch(/mono|consolas|menlo|sfmono/);
    await pwExpect(page.locator('.ref-fact-row .lock-indicator').first()).toBeVisible();
  }, 30_000);

  it('renders full desktop layout at 1280px and stacked layout at 820px without horizontal overflow or clipping', async () => {
    // Desktop 1280px (>= 1024px)
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

    const desktopGridCols = await page
      .locator('.now-grid')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length);
    expect(desktopGridCols).toBe(3);

    // Tablet 820px (768-1023px) across all 4 views
    await page.setViewportSize({ width: 820, height: 1024 });
    for (const path of ['/', '/tasks', '/reference', '/handled']) {
      await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' });

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);

      await pwExpect(page.locator('.tab-nav')).toBeVisible();
      await pwExpect(page.locator('.sync-bar')).toBeVisible();
    }

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const tabletGridCols = await page
      .locator('.now-grid')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length);
    expect(tabletGridCols).toBe(1);
  }, 30_000);
});
