import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
import {
  COCKPIT_CSS,
  createCockpitDashboardRoutes,
  renderAllTasksMain,
  renderHandledMain,
  renderMorningMain,
  renderReferenceMain
} from '../src/index.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const EXPLICIT_SCREENSHOT_DIR = process.env.COCKPIT_VISUAL_ARTIFACT_DIR;
let screenshotDir = EXPLICIT_SCREENSHOT_DIR ?? '';
let ownsScreenshotDir = false;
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
    return filter?.needsReview !== undefined
      ? all.filter((t) => t.needsReview === filter.needsReview)
      : all;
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

describe('Epic Visual Fidelity, All-State Matrix & Accessibility (VIS-INT-01, OUTCOME-VISUAL-FIDELITY)', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;
  let taskRepo: FakeTaskRepo;
  let refRepo: FakeRefRepo;
  let syncRepo: FakeSyncRepo;
  let simulateError = false;

  const seedRichDataset = () => {
    const t1 = createTask({
      id: 'TSK-001',
      title: 'Wire Manotick closing deposit',
      priority: 'P1',
      primaryPillar: 'manotick',
      dueDate: '2026-04-02',
      owner: 'me',
      subtopic: 'Closing',
      lockedFields: ['priority'],
      needsReview: true,
      lastSyncedAt: FRIDAY_NOW,
      sourceNotebooks: [NOTEBOOK_A, NOTEBOOK_B]
    });
    const t2 = createTask({
      id: 'TSK-002',
      title: 'Inspect Brockville roof flashing',
      priority: 'P1',
      primaryPillar: 'brockville',
      dueDate: '2026-04-05',
      owner: 'me',
      lastSyncedAt: FRIDAY_NOW,
      sourceNotebooks: [NOTEBOOK_A]
    });
    const t3 = createTask({
      id: 'TSK-003',
      title: 'Schedule vehicle safety inspection',
      priority: 'P2',
      primaryPillar: 'auto',
      dueDate: '2026-04-06',
      owner: 'me',
      lastSyncedAt: FRIDAY_NOW,
      sourceNotebooks: [NOTEBOOK_B]
    });
    const t4 = createTask({
      id: 'TSK-004',
      title: 'Confirm lawyer survey certificate',
      priority: 'P2',
      primaryPillar: 'manotick',
      dueDate: '2026-04-04',
      owner: 'waiting_on:Lawyer',
      nextChaseDate: '2026-04-03',
      lastSyncedAt: FRIDAY_NOW,
      sourceNotebooks: [NOTEBOOK_A]
    });
    const t5 = snoozeTask(
      createTask({
        id: 'TSK-005',
        title: 'Review seasonal property tax bill',
        priority: 'P3',
        primaryPillar: 'prop-mgmt',
        owner: 'me',
        lastSyncedAt: FRIDAY_NOW,
        sourceNotebooks: [NOTEBOOK_A]
      }),
      {
        target: { kind: 'explicit_iso', snoozedUntil: '2026-04-10T11:00:00.000Z' },
        now: FRIDAY_NOW
      }
    ).task;
    const t6 = completeTask(
      createTask({
        id: 'TSK-006',
        title: 'Submit signed broker disclosure',
        priority: 'P2',
        primaryPillar: 'relocation',
        owner: 'me',
        lastSyncedAt: FRIDAY_NOW,
        sourceNotebooks: [NOTEBOOK_A]
      }),
      {
        source: 'manual',
        completedAt: '2026-04-02T14:00:00.000Z'
      }
    );
    const t7 = dismissTask(
      createTask({
        id: 'TSK-007',
        title: 'Obsolete driveway resurfacing quote',
        priority: 'P3',
        primaryPillar: 'manotick',
        owner: 'me',
        lastSyncedAt: FRIDAY_NOW,
        sourceNotebooks: [NOTEBOOK_A]
      }),
      '2026-04-02T15:00:00.000Z'
    );
    const mergeResult = mergeDuplicateTask(
      createTask({
        id: 'TSK-008',
        title: 'Duplicate Manotick wire reminder',
        priority: 'P2',
        primaryPillar: 'manotick',
        owner: 'me',
        lastSyncedAt: FRIDAY_NOW,
        sourceNotebooks: [NOTEBOOK_A]
      }),
      t1
    );

    taskRepo.seed([mergeResult.targetTask, t2, t3, t4, t5, t6, t7, mergeResult.mergedTask]);

    refRepo.seed(
      COCKPIT_PILLARS.map((pillar) =>
        createPillarStatusBrief({
          pillar,
          summary: `${pillar} operations brief updated.`,
          sourceNotebooks: [NOTEBOOK_A],
          lastSyncedAt: FRIDAY_NOW
        })
      ),
      [
        createReferenceFact({
          id: 'REF-001',
          category: 'Account',
          label: 'Escrow file number',
          value: 'FILE-2026-001',
          primaryPillar: 'manotick',
          pinned: true,
          lockedFields: ['value'],
          sourceNotebooks: [NOTEBOOK_A, NOTEBOOK_B],
          lastSyncedAt: FRIDAY_NOW
        }),
        createReferenceFact({
          id: 'REF-002',
          category: 'Amount',
          label: 'Closing deposit',
          value: '$50,000 CAD',
          primaryPillar: 'manotick',
          sourceNotebooks: [NOTEBOOK_A],
          lastSyncedAt: FRIDAY_NOW
        })
      ]
    );

    syncRepo.seed([
      {
        runId: 'run-healthy',
        startedAt: '2026-04-03T11:30:00.000Z',
        finishedAt: '2026-04-03T11:32:00.000Z',
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 4,
        tasksUpdated: 1,
        tasksCompleted: 0,
        factsAdded: 2,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      }
    ]);
  };

  beforeAll(async () => {
    if (EXPLICIT_SCREENSHOT_DIR) {
      screenshotDir = EXPLICIT_SCREENSHOT_DIR;
      mkdirSync(screenshotDir, { recursive: true });
    } else {
      screenshotDir = mkdtempSync(join(tmpdir(), 'cockpit-vis-int-01-'));
      ownsScreenshotDir = true;
    }
    taskRepo = new FakeTaskRepo();
    refRepo = new FakeRefRepo();
    syncRepo = new FakeSyncRepo();
    const undoStore = new InMemoryTriageUndoStore(5_000);

    const wrapError = <T extends { execute: (...args: never[]) => Promise<unknown> }>(uc: T): T =>
      ({
        execute: async (...args: never[]) => {
          if (simulateError) {
            throw new Error('Simulated backend failure');
          }
          return uc.execute(...args);
        }
      }) as T;

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: wrapError(new GetMorningViewUseCase(taskRepo, syncRepo)),
      allTasksViewUseCase: wrapError(new GetAllTasksViewUseCase(taskRepo, syncRepo)),
      referenceViewUseCase: wrapError(new GetReferenceViewUseCase(refRepo, syncRepo, taskRepo)),
      handledViewUseCase: wrapError(new GetHandledViewUseCase(taskRepo, syncRepo)),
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
      const body =
        method === 'POST'
          ? await new Promise<string>((resolve) => {
              const chunks: Buffer[] = [];
              req.on('data', (c: Buffer) => chunks.push(c));
              req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            })
          : undefined;
      const response = await dispatch(method, url.pathname, {
        search: url.search,
        ...(body !== undefined ? { body } : {})
      });
      res.statusCode = response.statusCode;
      res.setHeader('Content-Type', response.contentType);
      res.end(response.body);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (ownsScreenshotDir && screenshotDir) {
      rmSync(screenshotDir, { recursive: true, force: true });
    }
  });

  it('verifies approved screen manifest references exist and captures desktop-1280 & mobile-375 screenshots', async () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'docs/design/initiative/screen-manifest.json'), 'utf8')
    ) as { screens: Array<{ screenId: string; route: string; file: string }> };
    expect(manifest.screens).toHaveLength(5);
    for (const screen of manifest.screens) {
      expect(existsSync(join(REPO_ROOT, 'docs/design/initiative', screen.file))).toBe(true);
    }

    seedRichDataset();
    simulateError = false;

    const viewports = [
      { name: 'desktop-1280', width: 1280, height: 900 },
      { name: 'mobile-375', width: 375, height: 812 },
      { name: 'tablet-820', width: 820, height: 1024 }
    ] as const;

    const routes = [
      { id: 'morning-dashboard', path: '/' },
      { id: 'all-tasks-overview', path: '/tasks' },
      { id: 'reference-facts-briefs', path: '/reference' },
      { id: 'handled-tasks', path: '/handled' }
    ] as const;

    for (const vp of viewports) {
      const page: Page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      try {
        for (const r of routes) {
          await page.goto(`${baseUrl}${r.path}`, { waitUntil: 'networkidle' });
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth
          );
          expect(overflow).toBe(false);

          if (vp.name !== 'tablet-820') {
            await page.screenshot({
              path: join(screenshotDir, `${r.id}-${vp.name}.png`),
              fullPage: true
            });
          }
        }

        // Capture morning-sync-failed state
        syncRepo.seed([
          {
            runId: 'run-failed-auth',
            startedAt: FRIDAY_NOW,
            finishedAt: FRIDAY_NOW,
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
            remediationHint: 'nlm auth refresh',
            notebookStates: []
          }
        ]);
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
        await pwExpect(page.locator('#cockpit-sync-banner .sync-bar.is-failed')).toBeVisible();
        if (vp.name !== 'tablet-820') {
          await page.screenshot({
            path: join(screenshotDir, `morning-sync-failed-${vp.name}.png`),
            fullPage: true
          });
        }
        seedRichDataset();
      } finally {
        await page.close();
      }
    }
  }, 60_000);

  it('verifies Loading, Empty, Error, and Success states across all 4 canonical routes plus design tokens & accessibility', async () => {
    // 1. Verify Loading state markup for all 4 views
    expect(renderMorningMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');
    expect(renderAllTasksMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');
    expect(renderReferenceMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');
    expect(renderHandledMain({ kind: 'loading' }, 'America/Toronto')).toContain('aria-busy="true"');

    // 2. Verify semantic design tokens in COCKPIT_CSS
    for (const token of ['#E4E8E5', '#FFFFFF', '#141916', '#16446E', '#DCE8F4', '#F5A614']) {
      expect(COCKPIT_CSS).toContain(token);
    }

    const page: Page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      // 3. Empty state across all 4 routes
      taskRepo.seed([]);
      refRepo.seed([], []);
      syncRepo.seed([]);
      simulateError = false;
      for (const path of ['/', '/tasks', '/reference', '/handled']) {
        await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' });
        await pwExpect(page.locator('#cockpit-main')).toBeVisible();
      }

      // 4. Error state with Retry recovery across all 4 routes
      simulateError = true;
      for (const path of ['/', '/tasks', '/reference', '/handled']) {
        const res = await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' });
        expect(res?.status()).toBe(500);
        await pwExpect(page.locator('#cockpit-main [role="alert"]')).toBeVisible();
        await pwExpect(page.locator('[data-action="retry-view"]')).toBeVisible();
      }

      // 5. Success state + ARIA landmarks + keyboard navigation
      simulateError = false;
      seedRichDataset();
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await pwExpect(page.locator('header.cockpit-header')).toBeVisible();
      await pwExpect(page.locator('nav[aria-label="Dashboard views"]')).toBeVisible();
      await pwExpect(page.locator('main#cockpit-main')).toBeVisible();
      await pwExpect(page.locator('.tab-link[aria-current="page"]')).toHaveAttribute('data-tab-id', 'morning');

      // Keyboard navigation: Tab to All tasks tab and press Enter
      await page.locator('.tab-link[data-tab-id="tasks"]').focus();
      await page.keyboard.press('Enter');
      await pwExpect(page.locator('#all-tasks-view-root')).toBeVisible();
      await pwExpect(page.locator('.tab-link[aria-current="page"]')).toHaveAttribute('data-tab-id', 'tasks');

      // Open merge modal via overflow menu and close via Escape
      const row = page.locator('.tasks-pillar-row', { hasText: 'Inspect Brockville roof flashing' });
      await row.locator('[data-open-overflow="true"]').click();
      await page.locator('[data-overflow-merge]').click();
      const mergeModal = page.locator('.cockpit-modal[role="dialog"]');
      await pwExpect(mergeModal).toBeVisible();
      await pwExpect(mergeModal).toHaveAttribute('aria-modal', 'true');
      await page.keyboard.press('Escape');
      await pwExpect(mergeModal).toHaveCount(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
