import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium, expect as pwExpect, type Browser, type Page } from '@playwright/test';
import {
  ApplyReferenceSyncDeltasUseCase,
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
  createPillarStatusBrief,
  createReferenceFact,
  REFERENCE_FACT_CATEGORIES,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { createCockpitDashboardRoutes } from '../src/index.js';

const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];
const FRIDAY_NOW = '2026-04-03T13:00:00.000Z';

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();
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
    for (const t of tasks) this.items.set(t.id, t);
  }
}

class FakeRefRepo implements IReferenceRepository {
  private briefs: PillarStatusBrief[] = [];
  private facts = new Map<string, ReferenceFact>();
  private nextCounter = 9000;

  seed(briefs: readonly PillarStatusBrief[], facts: readonly ReferenceFact[]): void {
    this.briefs = [...briefs];
    this.facts.clear();
    for (const f of facts) this.facts.set(f.id, f);
  }

  async nextFactId(): Promise<string> {
    this.nextCounter += 1;
    return `REF-${this.nextCounter}`;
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

describe('Reference View E2E (Playwright)', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;
  let page: Page;
  let taskRepo: FakeTaskRepo;
  let refRepo: FakeRefRepo;
  let syncRepo: FakeSyncRepo;
  let applyRefDeltas: ApplyReferenceSyncDeltasUseCase;
  let simulateRefError = false;

  beforeAll(async () => {
    taskRepo = new FakeTaskRepo();
    refRepo = new FakeRefRepo();
    syncRepo = new FakeSyncRepo();
    applyRefDeltas = new ApplyReferenceSyncDeltasUseCase(refRepo);

    const undoStore = new InMemoryTriageUndoStore(5_000);
    const baseRefView = new GetReferenceViewUseCase(refRepo, syncRepo, taskRepo);
    const guardedRefView = {
      execute: async (input: { now: string; timeZone?: string; staleThresholdMinutes?: number }) => {
        if (simulateRefError) {
          throw new Error('Simulated persistence failure');
        }
        return baseRefView.execute(input);
      }
    } as unknown as GetReferenceViewUseCase;

    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: syncRepo,
      morningViewUseCase: new GetMorningViewUseCase(taskRepo, syncRepo),
      allTasksViewUseCase: new GetAllTasksViewUseCase(taskRepo, syncRepo),
      referenceViewUseCase: guardedRefView,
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

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  });

  afterAll(async () => {
    await page?.close();
    await browser?.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  beforeEach(() => {
    simulateRefError = false;
    syncRepo.seed([
      {
        runId: 'run-1',
        startedAt: '2026-04-03T12:40:00.000Z',
        finishedAt: '2026-04-03T12:42:00.000Z',
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 1,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 6,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      }
    ]);

    const briefs = COCKPIT_PILLARS.map((pillar) =>
      createPillarStatusBrief({
        pillar,
        summary: `Status narrative for ${pillar} operations.`,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    );

    const facts: ReferenceFact[] = [
      createReferenceFact({
        id: 'REF-001',
        category: 'Date',
        label: 'Closing date',
        value: 'Fri 15 Jan 2027',
        subtopic: 'Closing and legal',
        primaryPillar: 'manotick',
        pinned: false,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-002',
        category: 'Amount',
        label: 'Deposit held in trust',
        value: '$25,000',
        subtopic: 'Closing and legal',
        primaryPillar: 'manotick',
        pinned: true,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-003',
        category: 'Terms',
        label: 'Final walkthrough',
        value: 'One visit, within 48 hours of closing',
        subtopic: 'Closing and legal',
        primaryPillar: 'manotick',
        pinned: false,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-004',
        category: 'Vendor',
        label: 'Lawyer file reference',
        value: 'FILE-0000',
        subtopic: 'Closing and legal',
        primaryPillar: 'manotick',
        pinned: false,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-005',
        category: 'Account',
        label: 'Hydro account',
        value: 'Ends in 0000',
        subtopic: 'Facility operations',
        primaryPillar: 'brockville',
        pinned: false,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-006',
        category: 'Constraint',
        label: 'Storage cap',
        value: 'Max 2 vehicles per lot',
        subtopic: 'Export logistics',
        primaryPillar: 'auto',
        pinned: false,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      }),
      createReferenceFact({
        id: 'REF-007',
        category: 'Terms',
        label: 'Old deposit terms',
        value: '$10,000 initial',
        subtopic: 'Closing and legal',
        primaryPillar: 'manotick',
        status: 'superseded',
        supersededByFactId: 'REF-002',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    ];

    refRepo.seed(briefs, facts);
  });

  it('renders collapsible 6-pillar briefs, typed 6-category ledger, monospace codes, provenance, and responsive layouts (VIS-CHECK-1)', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });

    await pwExpect(page.locator('.ref-pillar-section')).toHaveCount(6);
    await pwExpect(page.locator('.ref-brief-card')).toHaveCount(6);

    // Toggle manotick brief collapsed independently
    const manotickToggle = page.locator('[data-pillar-section="manotick"] .ref-brief-toggle-link');
    await manotickToggle.click();
    await pwExpect(page.locator('#ref-brief-body-manotick')).toBeHidden();
    await pwExpect(page.locator('#ref-brief-body-brockville')).toBeVisible();
    await manotickToggle.click();
    await pwExpect(page.locator('#ref-brief-body-manotick')).toBeVisible();

    // Monospace code & provenance
    await pwExpect(page.locator('[data-fact-id="REF-004"] code.ref-code')).toHaveText('REF-004');
    await pwExpect(page.locator('[data-fact-id="REF-004"] .ref-provenance')).toContainText(
      'Manotick House'
    );

    // Category filter across all 6 categories
    for (const cat of REFERENCE_FACT_CATEGORIES) {
      await page.selectOption('#ref-category-filter', cat);
      const visibleCount = await page.locator('.ref-fact-row:visible').count();
      expect(visibleCount).toBeGreaterThanOrEqual(1);
    }
    await page.selectOption('#ref-category-filter', 'all');

    // Pillar tab filtering
    await page.click('[data-ref-pillar="brockville"]');
    await pwExpect(page.locator('[data-pillar-section="brockville"]')).toBeVisible();
    await pwExpect(page.locator('[data-pillar-section="manotick"]')).toBeHidden();
    await page.click('[data-ref-pillar="all"]');
    await pwExpect(page.locator('[data-pillar-section="manotick"]')).toBeVisible();

    // Capture desktop and mobile screenshots and verify zero horizontal overflow
    const outDir = join(import.meta.dirname, '..', '..', '..', '.ai-tmp', 'vis-check-1');
    mkdirSync(outDir, { recursive: true });
    await page.screenshot({ path: join(outDir, 'reference-desktop.png'), fullPage: true });
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: join(outDir, 'reference-mobile.png'), fullPage: true });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);
  });

  it('executes instant client-side search across 2,000 ReferenceFacts and 6 briefs within 100ms without backend queries', async () => {
    const briefs = COCKPIT_PILLARS.map((pillar) =>
      createPillarStatusBrief({
        pillar,
        summary: `Brief for ${pillar} operations.`,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    );
    const largeFacts: ReferenceFact[] = [];
    for (let i = 1; i <= 2000; i += 1) {
      const pillar = COCKPIT_PILLARS[i % COCKPIT_PILLARS.length]!;
      const category = REFERENCE_FACT_CATEGORIES[i % REFERENCE_FACT_CATEGORIES.length]!;
      largeFacts.push(
        createReferenceFact({
          id: `REF-${String(i).padStart(4, '0')}`,
          category,
          label: i === 1777 ? 'Needle Escrow Code' : `Fact label ${i}`,
          value: i === 1777 ? 'NEEDLE-9988' : `Value ${i}`,
          primaryPillar: pillar,
          pinned: i <= 3,
          sourceNotebooks: NOTEBOOK,
          lastSyncedAt: FRIDAY_NOW
        })
      );
    }
    refRepo.seed(briefs, largeFacts);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });

    const apiRequests: string[] = [];
    const listener = (req: { url: () => string }) => {
      if (req.url().includes('/api/')) {
        apiRequests.push(req.url());
      }
    };
    page.on('request', listener);

    const searchDurationMs = await page.evaluate(() => {
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const start = performance.now();
      input.value = 'NEEDLE-9988';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return performance.now() - start;
    });

    expect(searchDurationMs).toBeLessThanOrEqual(100);
    await pwExpect(page.locator('.ref-fact-row[data-fact-id="REF-1777"]')).toBeVisible();
    expect(await page.locator('.ref-fact-row:visible').count()).toBe(1);

    const clearDurationMs = await page.evaluate(() => {
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const start = performance.now();
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return performance.now() - start;
    });

    expect(clearDurationMs).toBeLessThanOrEqual(100);
    expect(apiRequests).toEqual([]);
    page.off('request', listener);
  });

  it('supports Pin-to-top, inline auto-locking Edit, Archive non-resurrection, and Restore', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });

    // Pin REF-001 and verify it moves above unpinned facts in manotick
    await page.click('[data-fact-id="REF-001"] [data-ref-action="pin"]');
    await pwExpect(page.locator('[data-fact-id="REF-001"] [data-ref-action="pin"]')).toHaveText(
      'Pinned'
    );
    const manotickOrder = await page
      .locator('[data-pillar-section="manotick"] .ref-fact-row:visible')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-fact-id')));
    expect(manotickOrder.slice(0, 2)).toEqual(['REF-001', 'REF-002']);

    // Unpin REF-001
    await page.click('[data-fact-id="REF-001"] [data-ref-action="pin"]');
    await pwExpect(page.locator('[data-fact-id="REF-001"] [data-ref-action="pin"]')).toHaveText(
      'Pin'
    );

    // Inline edit REF-001 (value, category, primaryPillar) -> padlock indicators & sync protection
    await page.click('[data-fact-id="REF-001"] [data-ref-action="edit"]');
    const form = page.locator('[data-fact-id="REF-001"] .ref-edit-form');
    await form.locator('input[name="value"]').fill('Mon 18 Jan 2027');
    await form.locator('select[name="category"]').selectOption('Terms');
    await form.locator('select[name="primaryPillar"]').selectOption('relocation');
    await form.locator('button[type="submit"]').click();

    const editedRow = page.locator('[data-pillar-section="relocation"] .ref-fact-row[data-fact-id="REF-001"]');
    await pwExpect(editedRow).toBeVisible();
    await pwExpect(editedRow.locator('.ref-fact-value')).toHaveText('Mon 18 Jan 2027');
    expect(await editedRow.locator('.lock-indicator').count()).toBe(3);

    // Subsequent sync delta must not overwrite locked fields
    await applyRefDeltas.execute({
      syncedAt: '2026-04-04T09:00:00.000Z',
      deltas: [
        {
          action: 'UPDATE',
          matchedFactId: 'REF-001',
          value: 'Overwritten?',
          category: 'Date',
          primaryPillar: 'manotick'
        }
      ]
    });
    expect((await refRepo.findFactById('REF-001'))?.value).toBe('Mon 18 Jan 2027');

    // Archive REF-003 -> removed from default view and not resurrected by sync
    await page.click('[data-fact-id="REF-003"] [data-ref-action="archive"]');
    await pwExpect(page.locator('.ref-fact-row[data-fact-id="REF-003"]')).toBeHidden();
    await applyRefDeltas.execute({
      syncedAt: '2026-04-04T10:00:00.000Z',
      deltas: [{ action: 'UPDATE', matchedFactId: 'REF-003', value: 'Resurrected?' }]
    });
    expect((await refRepo.findFactById('REF-003'))?.status).toBe('archived');

    // Include archived reveals archived REF-003 and superseded REF-007, and Restore recovers REF-007
    await page.check('#ref-include-archived');
    await pwExpect(page.locator('.ref-fact-row[data-fact-id="REF-003"]')).toBeVisible();
    await pwExpect(page.locator('.ref-fact-row[data-fact-id="REF-007"]')).toBeVisible();
    await page.click('[data-fact-id="REF-007"] [data-ref-action="restore"]');
    await page.uncheck('#ref-include-archived');
    await pwExpect(page.locator('.ref-fact-row[data-fact-id="REF-007"]')).toBeVisible();
  });

  it('renders Empty and Error/Retry visual states cleanly', async () => {
    refRepo.seed([], []);
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });
    await pwExpect(page.locator('[data-reference-state="empty"]')).toBeVisible();

    simulateRefError = true;
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });
    await pwExpect(page.locator('[role="alert"]')).toContainText(
      'Unable to load Reference data right now.'
    );
    simulateRefError = false;
    await page.click('[data-action="retry-view"]');
    await pwExpect(page.locator('[data-reference-state="empty"]')).toBeVisible();
  });
});
