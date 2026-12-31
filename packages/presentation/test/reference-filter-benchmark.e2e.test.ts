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
  createPillarStatusBrief,
  createReferenceFact,
  DomainInvariantError,
  DomainValidationError,
  REFERENCE_FACT_CATEGORIES,
  type PillarStatusBrief,
  type ReferenceFact,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { createCockpitDashboardRoutes } from '../src/index.js';

const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Operations Ledger' }];
const FRIDAY_NOW = '2026-04-03T13:00:00.000Z';

export function assertFilterLatencyWithinBudget(
  elapsedMs: number,
  budgetMs = 100
): void {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new DomainValidationError('Filter latency must be a non-negative finite number.');
  }
  if (elapsedMs > budgetMs) {
    throw new DomainInvariantError(
      `Client-side Reference filter latency ${elapsedMs.toFixed(2)}ms exceeded ${budgetMs}ms budget.`
    );
  }
}

class FakeTaskRepo implements ITaskRepository {
  private readonly items = new Map<TaskId, Task>();
  async findById(id: TaskId) {
    return this.items.get(id) ?? null;
  }
  async findByIds(ids: readonly TaskId[]) {
    return ids.map((id) => this.items.get(id)).filter((t): t is Task => t !== undefined);
  }
  async findAll() {
    return Array.from(this.items.values());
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

describe('2,000-Fact Reference Client Filter Latency Benchmark (<= 100ms)', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;
  let page: Page;
  let refRepo: FakeRefRepo;
  let syncRepo: FakeSyncRepo;

  beforeAll(async () => {
    const taskRepo = new FakeTaskRepo();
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

    const briefs = COCKPIT_PILLARS.map((pillar, idx) =>
      createPillarStatusBrief({
        pillar,
        summary: `Brief for ${pillar} (index ${idx}): ${pillar === 'brockville' ? 'SpecialBriefNeedleToken' : 'operational baseline'}.`,
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: FRIDAY_NOW
      })
    );

    const facts: ReferenceFact[] = [];
    for (let i = 0; i < 2000; i += 1) {
      const pillar = COCKPIT_PILLARS[i % COCKPIT_PILLARS.length]!;
      const category = REFERENCE_FACT_CATEGORIES[i % REFERENCE_FACT_CATEGORIES.length]!;
      const isNeedle = i === 1987;
      facts.push(
        createReferenceFact({
          id: `REF-${String(i + 1).padStart(4, '0')}`,
          category,
          label: isNeedle ? 'Target Septic Permit' : `Fact label ${i}`,
          value: isNeedle ? 'NEEDLE-9988' : `FILE-${String(i).padStart(4, '0')}`,
          subtopic: i % 5 === 0 ? 'Permits' : 'General',
          primaryPillar: pillar,
          pinned: i < 2,
          sourceNotebooks: NOTEBOOK,
          lastSyncedAt: FRIDAY_NOW
        })
      );
    }

    refRepo.seed(briefs, facts);
    syncRepo.seed([
      {
        runId: 'sync-bench',
        startedAt: '2026-04-03T12:40:00.000Z',
        finishedAt: '2026-04-03T12:41:00.000Z',
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 2000,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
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

  it('filters 2,000 ReferenceFacts and 6 PillarStatusBriefs within <= 100ms with zero API calls', async () => {
    await page.goto(`${baseUrl}/reference`, { waitUntil: 'networkidle' });
    await pwExpect(page.locator('#reference-view-root')).toBeVisible();

    const apiRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) {
        apiRequests.push(req.url());
      }
    });

    // Warm up one filter pass so JIT/style recalc baseline is stable
    await page.locator('#ref-search-input').fill('FILE-0001');
    await page.locator('#ref-search-input').fill('');

    // 1. Keyword search for unique structured reference code
    const searchCodeMs = await page.evaluate(() => {
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const t0 = performance.now();
      input.value = 'NEEDLE-9988';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return performance.now() - t0;
    });
    assertFilterLatencyWithinBudget(searchCodeMs, 100);
    await pwExpect(page.locator('.ref-fact-row:not([hidden])')).toHaveCount(1);
    await pwExpect(page.locator('.ref-fact-row:not([hidden])')).toContainText('NEEDLE-9988');

    // 2. Keyword search matching a PillarStatusBrief summary
    const searchBriefMs = await page.evaluate(() => {
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const t0 = performance.now();
      input.value = 'SpecialBriefNeedleToken';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return performance.now() - t0;
    });
    assertFilterLatencyWithinBudget(searchBriefMs, 100);
    await pwExpect(page.locator('.ref-pillar-section:not([hidden])')).toHaveCount(1);
    await pwExpect(page.locator('.ref-pillar-section:not([hidden])')).toHaveAttribute(
      'data-pillar-section',
      'brockville'
    );

    // 3. Pillar tab switch (manotick)
    const pillarSwitchMs = await page.evaluate(() => {
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const tab = document.querySelector('[data-ref-pillar="manotick"]') as HTMLButtonElement;
      const t0 = performance.now();
      tab.click();
      return performance.now() - t0;
    });
    assertFilterLatencyWithinBudget(pillarSwitchMs, 100);
    await pwExpect(page.locator('.ref-pillar-section:not([hidden])')).toHaveCount(1);

    // 4. Combined pillar + category + keyword filter
    const combinedFilterMs = await page.evaluate(() => {
      const cat = document.getElementById('ref-category-filter') as HTMLSelectElement;
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const t0 = performance.now();
      cat.value = 'Date';
      cat.dispatchEvent(new Event('change', { bubbles: true }));
      input.value = 'FILE-';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return performance.now() - t0;
    });
    assertFilterLatencyWithinBudget(combinedFilterMs, 100);
    const visibleCombined = await page
      .locator('.ref-pillar-section:not([hidden]) .ref-fact-row:not([hidden])')
      .count();
    expect(visibleCombined).toBe(334);

    // 5. Reset back to full 2,000-fact dataset
    const resetMs = await page.evaluate(() => {
      const cat = document.getElementById('ref-category-filter') as HTMLSelectElement;
      const input = document.getElementById('ref-search-input') as HTMLInputElement;
      const allTab = document.querySelector('[data-ref-pillar="all"]') as HTMLButtonElement;
      const t0 = performance.now();
      cat.value = 'all';
      cat.dispatchEvent(new Event('change', { bubbles: true }));
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      allTab.click();
      return performance.now() - t0;
    });
    assertFilterLatencyWithinBudget(resetMs, 100);
    await pwExpect(page.locator('.ref-fact-row:not([hidden])')).toHaveCount(2000);
    expect(apiRequests).toEqual([]);
  }, 30_000);

  it('NEG-1 & latency guardrail: rejects >100ms latency and malformed triage requests without mutating state', async () => {
    expect(() => assertFilterLatencyWithinBudget(100.5, 100)).toThrow(DomainInvariantError);
    expect(() => assertFilterLatencyWithinBudget(-1, 100)).toThrow(DomainValidationError);

    const beforeCount = (await refRepo.findFacts()).length;
    const response = await fetch(`${baseUrl}/api/triage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'unknown_invalid_action', taskId: 'TSK-001' })
    });
    expect(response.status).toBe(400);
    const afterCount = (await refRepo.findFacts()).length;
    expect(afterCount).toBe(beforeCount);
  });
});
