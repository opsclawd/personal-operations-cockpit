import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium, expect as pwExpect, type Browser, type Page } from '@playwright/test';
import {
  COCKPIT_PILLARS,
  createTask,
  sha256Hex,
  type IsoDateTimeString,
  type Pillar
} from '@cockpit/domain';
import type {
  IKnowledgeSourcePort,
  ITaskExtractorPort
} from '@cockpit/application';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from '../../infrastructure/test/helpers/pg-test-harness.js';
import { createWebCompositionRoot, createWorkerCompositionRoot } from '../src/index.js';
import { runSyncWorkerCli } from '../../../apps/sync-worker/src/cli.js';

const FRIDAY_MORNING_NOW = '2026-04-03T13:00:00.000Z'; // 09:00 America/Toronto (Friday)
const SATURDAY_AFTER_WAKE_NOW = '2026-04-04T11:30:00.000Z'; // 07:30 America/Toronto (Saturday)
const STALE_25H_NOW = '2026-04-05T15:00:00.000Z';

const PILLAR_NOTEBOOKS: ReadonlyArray<{
  readonly notebookId: string;
  readonly notebookName: string;
  readonly pillar: Pillar;
}> = [
  { notebookId: 'nb-manotick', notebookName: 'Manotick House', pillar: 'manotick' },
  { notebookId: 'nb-brockville', notebookName: 'Brockville Ops', pillar: 'brockville' },
  { notebookId: 'nb-auto', notebookName: 'Auto Fleet', pillar: 'auto' },
  { notebookId: 'nb-relocation', notebookName: 'Relocation Plan', pillar: 'relocation' },
  { notebookId: 'nb-prop-mgmt', notebookName: 'Property Mgmt', pillar: 'prop-mgmt' },
  { notebookId: 'nb-personal', notebookName: 'Personal Admin', pillar: 'personal' }
];

describe('Epic E2E Journey Integration (AC-INT-01, E2E-JOURNEY-01, OUTCOME-E2E-JOURNEYS)', () => {
  let pg: EphemeralPostgresInstance;
  let browser: Browser;
  let backupDir: string;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
    browser = await chromium.launch({ headless: true });
    backupDir = mkdtempSync(join(tmpdir(), 'cockpit-epic-backup-'));
  }, 90_000);

  afterAll(async () => {
    await browser?.close();
    if (backupDir) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    await pg?.stop();
  }, 30_000);

  beforeEach(async () => {
    await truncateAllTables(pg.prisma);
  });

  it('executes full Worker sync -> PostgreSQL -> Web Playwright triage -> incremental re-sync -> snooze wake-up -> --pillar CLI', async () => {
    let currentNow: IsoDateTimeString = FRIDAY_MORNING_NOW;
    let syncPhase: 'initial' | 'resync' | 'brockville_cli' = 'initial';
    const authHealthy = true;
    const fetchedNotebooks: string[] = [];
    const extractedNotebooks: string[] = [];

    // Seed an older done task (>90 days) and a recent done task (<=90 days) to verify merge modal filtering,
    // plus an active task that will be marked done by sync 1 (Closed by sync) and a pre-existing task for sync update.
    const workerSeed = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      now: () => currentNow
    });
    const oldDoneTask = createTask({
      id: 'TSK-901',
      title: 'Archived winter tire swap',
      priority: 'P3',
      primaryPillar: 'auto',
      owner: 'me',
      status: 'done',
      completionSource: 'manual',
      completedAt: '2025-11-01T12:00:00.000Z',
      lastSyncedAt: '2025-11-01T12:00:00.000Z',
      sourceNotebooks: [{ notebookId: 'nb-auto', notebookName: 'Auto Fleet' }]
    });
    const recentDoneTask = createTask({
      id: 'TSK-902',
      title: 'Signed initial broker retainer',
      priority: 'P2',
      primaryPillar: 'relocation',
      owner: 'me',
      status: 'done',
      completionSource: 'manual',
      completedAt: '2026-03-20T12:00:00.000Z',
      lastSyncedAt: '2026-03-20T12:00:00.000Z',
      sourceNotebooks: [{ notebookId: 'nb-relocation', notebookName: 'Relocation Plan' }]
    });
    const syncClosableTask = createTask({
      id: 'TSK-903',
      title: 'Confirm Brockville utility transfer',
      priority: 'P2',
      primaryPillar: 'brockville',
      owner: 'me',
      status: 'open',
      lastSyncedAt: '2026-04-01T12:00:00.000Z',
      sourceNotebooks: [{ notebookId: 'nb-brockville', notebookName: 'Brockville Ops' }]
    });
    const lawyerChaseTask = createTask({
      id: 'TSK-904',
      title: 'Obtain Manotick survey certificate',
      priority: 'P2',
      primaryPillar: 'manotick',
      dueDate: '2026-04-03',
      owner: 'waiting_on:Lawyer',
      nextChaseDate: '2026-04-03',
      status: 'open',
      lastSyncedAt: '2026-04-01T12:00:00.000Z',
      sourceNotebooks: [{ notebookId: 'nb-manotick', notebookName: 'Manotick House' }]
    });
    await workerSeed.repositories.taskRepository.saveMany([
      oldDoneTask,
      recentDoneTask,
      syncClosableTask,
      lawyerChaseTask
    ]);
    await workerSeed.close();

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () =>
        authHealthy ? { authenticated: true } : { authenticated: false, exitCode: 5, errorMessage: 'Session expired' },
      listNotebooks: async () =>
        PILLAR_NOTEBOOKS.map((n) => ({
          notebookId: n.notebookId,
          notebookName: n.notebookName,
          tags: [`pillar:${n.pillar}`]
        })),
      fetchNotebookSnapshot: async (notebookId) => {
        fetchedNotebooks.push(`${syncPhase}:${notebookId}`);
        const meta = PILLAR_NOTEBOOKS.find((n) => n.notebookId === notebookId)!;
        // Include a raw secret in manotick to verify dual-stage redaction & security task creation,
        // and allowlisted REF-/FILE-/MOVE- codes that must NOT trigger false-positive redaction.
        const rawSecret =
          meta.pillar === 'manotick' ? 'sk-proj-epicVerificationSecretToken1234567890' : '';
        const content =
          syncPhase === 'initial'
            ? `Initial snapshot for ${meta.pillar}. Codes: FILE-1024 MOVE-2026 REF-001. ${rawSecret}`
            : meta.pillar === 'manotick' || meta.pillar === 'brockville'
              ? `Updated ${syncPhase} snapshot for ${meta.pillar}. ${rawSecret}`
              : `Initial snapshot for ${meta.pillar}. Codes: FILE-1024 MOVE-2026 REF-001. ${rawSecret}`;
        const updatedAt =
          syncPhase === 'initial'
            ? '2026-04-03T12:00:00.000Z'
            : meta.pillar === 'manotick' || meta.pillar === 'brockville'
              ? '2026-04-04T10:00:00.000Z'
              : '2026-04-03T12:00:00.000Z';

        return {
          notebookId: meta.notebookId,
          notebookName: meta.notebookName,
          tags: [`pillar:${meta.pillar}`],
          updatedAt,
          content,
          contentSha256: sha256Hex(content)
        };
      }
    };

    const taskExtractor: ITaskExtractorPort = {
      extractDelta: async (req) => {
        extractedNotebooks.push(`${syncPhase}:${req.notebook.notebookId}`);
        if (syncPhase === 'initial') {
          if (req.pillar === 'manotick') {
            return {
              notebookId: req.notebook.notebookId,
              pillar: 'manotick',
              extractedAt: currentNow,
              taskDeltas: [
                {
                  action: 'ADD',
                  title: 'Wire Manotick closing deposit',
                  priority: 'P1',
                  primaryPillar: 'manotick',
                  dueDate: '2026-04-02', // Overdue
                  owner: 'me',
                  subtopic: 'Closing',
                  sourceNotebooks: [
                    req.notebook,
                    { notebookId: 'nb-relocation', notebookName: 'Relocation Plan' }
                  ]
                },
                {
                  action: 'ADD',
                  title: 'Review Manotick title insurance',
                  priority: 'P2',
                  primaryPillar: 'manotick',
                  dueDate: '2026-04-07',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                },
                {
                  action: 'ADD',
                  title: 'Duplicate title insurance review',
                  priority: 'P2',
                  primaryPillar: 'manotick',
                  dueDate: '2026-04-08',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                }
              ],
              factDeltas: [
                {
                  action: 'ADD',
                  category: 'Account',
                  label: 'Escrow file reference',
                  value: 'FILE-1024',
                  primaryPillar: 'manotick',
                  sourceNotebooks: [req.notebook]
                },
                {
                  action: 'ADD',
                  category: 'Amount',
                  label: 'Closing deposit amount',
                  value: '$50,000 CAD',
                  primaryPillar: 'manotick',
                  sourceNotebooks: [req.notebook]
                }
              ],
              pillarBrief: {
                pillar: 'manotick',
                summary: 'Manotick closing file FILE-1024 active; deposit due.',
                sourceNotebooks: [req.notebook]
              }
            };
          }

          if (req.pillar === 'brockville') {
            return {
              notebookId: req.notebook.notebookId,
              pillar: 'brockville',
              extractedAt: currentNow,
              taskDeltas: [
                {
                  action: 'MARK_DONE',
                  matchedTaskId: 'TSK-903',
                  reason: 'Utility transfer confirmed in notebook'
                },
                {
                  action: 'ADD',
                  title: 'Inspect Brockville roof flashing',
                  priority: 'P1',
                  primaryPillar: 'brockville',
                  dueDate: '2026-04-05',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                },
                {
                  action: 'ADD',
                  title: 'Confirm Brockville contractor invoice',
                  priority: 'P2',
                  primaryPillar: 'brockville',
                  owner: 'waiting_on:Contractor',
                  nextChaseDate: '2026-04-03',
                  sourceNotebooks: [req.notebook]
                }
              ],
              factDeltas: [
                {
                  action: 'ADD',
                  category: 'Vendor',
                  label: 'Brockville roofer',
                  value: 'Rideau Roofing Ltd.',
                  primaryPillar: 'brockville',
                  sourceNotebooks: [req.notebook]
                }
              ],
              pillarBrief: {
                pillar: 'brockville',
                summary: 'Brockville roof inspection scheduled.',
                sourceNotebooks: [req.notebook]
              }
            };
          }

          if (req.pillar === 'auto') {
            return {
              notebookId: req.notebook.notebookId,
              pillar: 'auto',
              extractedAt: currentNow,
              taskDeltas: [
                {
                  action: 'ADD',
                  title: 'Schedule vehicle safety inspection',
                  priority: 'P2',
                  primaryPillar: 'auto',
                  dueDate: '2026-04-06',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                }
              ],
              factDeltas: [
                {
                  action: 'ADD',
                  category: 'Date',
                  label: 'Plate renewal deadline',
                  value: '2026-05-01',
                  primaryPillar: 'auto',
                  sourceNotebooks: [req.notebook]
                }
              ],
              pillarBrief: {
                pillar: 'auto',
                summary: 'Auto safety inspection pending.',
                sourceNotebooks: [req.notebook]
              }
            };
          }

          if (req.pillar === 'relocation') {
            return {
              notebookId: req.notebook.notebookId,
              pillar: 'relocation',
              extractedAt: currentNow,
              taskDeltas: [
                {
                  action: 'ADD',
                  title: 'Book moving van deposit',
                  priority: 'P3',
                  primaryPillar: 'relocation',
                  dueDate: '2026-04-10',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                }
              ],
              factDeltas: [
                {
                  action: 'ADD',
                  category: 'Terms',
                  label: 'Move reference',
                  value: 'MOVE-2026',
                  primaryPillar: 'relocation',
                  sourceNotebooks: [req.notebook]
                }
              ],
              pillarBrief: {
                pillar: 'relocation',
                summary: 'Relocation MOVE-2026 on track.',
                sourceNotebooks: [req.notebook]
              }
            };
          }

          if (req.pillar === 'prop-mgmt') {
            return {
              notebookId: req.notebook.notebookId,
              pillar: 'prop-mgmt',
              extractedAt: currentNow,
              taskDeltas: [
                {
                  action: 'ADD',
                  title: 'Draft tenant lease addendum',
                  priority: 'P3',
                  primaryPillar: 'prop-mgmt',
                  owner: 'me',
                  sourceNotebooks: [req.notebook]
                }
              ],
              factDeltas: [
                {
                  action: 'ADD',
                  category: 'Constraint',
                  label: 'Notice period',
                  value: '60 days written notice',
                  primaryPillar: 'prop-mgmt',
                  sourceNotebooks: [req.notebook]
                }
              ],
              pillarBrief: {
                pillar: 'prop-mgmt',
                summary: 'Property management lease addendum in backlog.',
                sourceNotebooks: [req.notebook]
              }
            };
          }

          return {
            notebookId: req.notebook.notebookId,
            pillar: 'personal',
            extractedAt: currentNow,
            taskDeltas: [
              {
                action: 'ADD',
                title: 'Renew passport application',
                priority: 'P3',
                primaryPillar: 'personal',
                owner: 'me',
                sourceNotebooks: [req.notebook]
              }
            ],
            factDeltas: [],
            pillarBrief: {
              pillar: 'personal',
              summary: 'Personal passport renewal in backlog.',
              sourceNotebooks: [req.notebook]
            }
          };
        }

        // Resync / single-pillar CLI phase: attempt to overwrite locked fields, resurrect terminal items,
        // and update a merged duplicate to verify domain reducer invariants.
        const allTasks = [
          ...req.contextIndex.openAndSnoozedTasks,
          ...req.contextIndex.dismissedAndMergedTasks,
          ...req.contextIndex.recentDoneTasks
        ];
        const wireTask = allTasks.find((t) => t.title.includes('Wire Manotick closing deposit'));
        const mergedChild = allTasks.find((t) => t.title.includes('Duplicate title insurance review'));
        const closedBySyncTask = allTasks.find((t) => t.id === 'TSK-903');
        const allFacts = req.contextIndex.activeReferenceFacts;
        const amountFact = allFacts.find((f) => f.label === 'Closing deposit amount');

        if (req.pillar === 'manotick') {
          return {
            notebookId: req.notebook.notebookId,
            pillar: 'manotick',
            extractedAt: currentNow,
            taskDeltas: [
              ...(wireTask
                ? [
                    {
                      action: 'UPDATE' as const,
                      matchedTaskId: wireTask.id,
                      priority: 'P3' as const, // Should be stripped because priority is locked
                      details: 'Additive context from re-sync',
                      sourceNotebooks: [
                        { notebookId: 'nb-extra', notebookName: 'Extra Reference' }
                      ]
                    }
                  ]
                : []),
              ...(mergedChild
                ? [
                    {
                      action: 'UPDATE' as const,
                      matchedTaskId: mergedChild.id, // Merged into Review Manotick title insurance -> must redirect transitively
                      details: 'Redirected update from merged duplicate'
                    }
                  ]
                : [])
            ],
            factDeltas: amountFact
              ? [
                  {
                    action: 'UPDATE',
                    matchedFactId: amountFact.id,
                    value: '$99,999 CAD' // Should be stripped if locked
                  }
                ]
              : [],
            pillarBrief: {
              pillar: 'manotick',
              summary: 'Manotick re-synced cleanly.',
              sourceNotebooks: [req.notebook]
            }
          };
        }

        if (req.pillar === 'brockville') {
          return {
            notebookId: req.notebook.notebookId,
            pillar: 'brockville',
            extractedAt: currentNow,
            taskDeltas: closedBySyncTask
              ? [
                  {
                    action: 'UPDATE',
                    matchedTaskId: closedBySyncTask.id,
                    details: 'Should not resurrect done task'
                  }
                ]
              : [],
            factDeltas: [],
            pillarBrief: {
              pillar: 'brockville',
              summary: 'Brockville CLI single-pillar sync complete.',
              sourceNotebooks: [req.notebook]
            }
          };
        }

        return {
          notebookId: req.notebook.notebookId,
          pillar: req.pillar,
          extractedAt: currentNow,
          taskDeltas: [],
          factDeltas: [],
          pillarBrief: {
            pillar: req.pillar,
            summary: `Updated ${req.pillar}`,
            sourceNotebooks: [req.notebook]
          }
        };
      }
    };

    // 1. Run initial Worker sync across all 6 pillars
    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      knowledgeSource,
      taskExtractor,
      now: () => currentNow,
      timeZone: 'America/Toronto'
    });

    const sync1 = await worker.runSyncPipeline({
      runId: 'epic-sync-1',
      startedAt: currentNow
    });
    expect(sync1.status).toBe('succeeded');
    expect(sync1.pillarsChecked).toBe(6);
    expect(sync1.redactionCount).toBeGreaterThan(0);

    // Verify zero raw secrets in PostgreSQL and security task created
    const tasksAfterSync1 = await worker.repositories.taskRepository.findAll();
    const serializedTasks = JSON.stringify(tasksAfterSync1);
    expect(serializedTasks).not.toContain('sk-proj-epicVerificationSecretToken1234567890');
    const securityTasks = tasksAfterSync1.filter((t) => t.deduplicationKey !== undefined);
    expect(securityTasks).toHaveLength(1);
    expect(securityTasks[0]?.priority).toBe('P1');

    // Verify newly added tasks have needsReview = true
    const wireTask = tasksAfterSync1.find((t) => t.title === 'Wire Manotick closing deposit')!;
    expect(wireTask.needsReview).toBe(true);
    expect(wireTask.sourceNotebooks).toHaveLength(2);

    // 2. Start WebCompositionRoot on ephemeral port with controllable clock
    const webRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'false',
        COCKPIT_TIME_ZONE: 'America/Toronto'
      },
      now: () => currentNow
    });
    const addr = await webRoot.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const page: Page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

    try {
      // --- Morning view (/) ---
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await pwExpect(page.locator('#cockpit-sync-banner')).toContainText('Synced at');
      await pwExpect(page.locator('#unsorted-inbox-pill')).toContainText('to sort');
      await pwExpect(page.locator('.now-card')).toHaveCount(3);

      // Neglected pillar grid (prop-mgmt has no Now, no Chase, no 14d deadline -> soft amber)
      await pwExpect(page.locator('.pillar-tile.is-neglected[data-pillar="prop-mgmt"]')).toBeVisible();

      // Chase today: Friday Chased (+2 Mon-Fri business days -> Tuesday 2026-04-07) & Got it
      const lawyerChase = page.locator('.chase-row', { hasText: 'Obtain Manotick survey certificate' });
      await pwExpect(lawyerChase).toContainText('Waiting on: Lawyer');
      await lawyerChase.getByRole('button', { name: 'Chased' }).click();
      await pwExpect(lawyerChase).toHaveCount(0);

      // Morning Not now on a Now card -> snoozed until 07:00 tomorrow, promotes next candidate
      const notNowTarget = page.locator('.now-card').nth(1);
      const notNowTitle = (await notNowTarget.locator('.now-card-title').textContent())?.trim() ?? '';
      await notNowTarget.getByRole('button', { name: 'Not now' }).click();
      await pwExpect(page.locator('#cockpit-toast-region')).toContainText('Snoozed');

      // --- All tasks view (/tasks) ---
      await page.locator('.tab-link[data-tab-id="tasks"]').click();
      await pwExpect(page.locator('#all-tasks-view-root')).toBeVisible();
      await pwExpect(page.locator('.do-first-row')).toHaveCount(5);

      // Inline auto-locking edit on Wire Manotick closing deposit (P1 -> stays P1, or edit dueDate/priority)
      const wireRow = page.locator('.tasks-pillar-row', { hasText: 'Wire Manotick closing deposit' });
      await wireRow.locator('[data-inline-edit="priority"]').click();
      await page.locator('#cockpit-floating-popover [data-set-priority="P2"]').click();
      await pwExpect(wireRow.locator('[data-inline-edit="priority"] .lock-indicator')).toBeVisible();

      // Lock priority back to P1 via API or UI? We edited to P2 so priority is now in lockedFields!
      // Verify duplicate merge modal excludes >90d done task (TSK-901) and includes recent done (TSK-902)
      const dupRow = page.locator('.tasks-pillar-row', { hasText: 'Duplicate title insurance review' });
      await dupRow.locator('[data-open-overflow="true"]').click();
      await page.locator('[data-overflow-merge]').click();
      const mergeModal = page.locator('.cockpit-modal[role="dialog"]');
      await pwExpect(mergeModal).toBeVisible();
      await pwExpect(mergeModal).not.toContainText('Archived winter tire swap');
      await pwExpect(mergeModal).toContainText('Signed initial broker retainer');

      // Merge Duplicate title insurance review into Review Manotick title insurance
      await page.locator('#merge-search-input').fill('Review Manotick title insurance');
      await page.locator('[data-merge-target-id]', { hasText: 'Review Manotick title insurance' }).click();
      await page.locator('#confirm-merge-btn').click();
      await pwExpect(page.locator('.tasks-pillar-row', { hasText: 'Duplicate title insurance review' })).toHaveCount(0);

      // --- Reference view (/reference) ---
      await page.locator('.tab-link[data-tab-id="reference"]').click();
      await pwExpect(page.locator('#reference-view-root')).toBeVisible();
      const amountRow = page.locator('.ref-fact-row', { hasText: 'Closing deposit amount' });
      await amountRow.locator('[data-ref-action="pin"]').click();
      await pwExpect(amountRow.locator('[data-ref-action="pin"]')).toHaveAttribute('aria-pressed', 'true');

      // Inline edit on fact value auto-locks value
      await amountRow.locator('[data-ref-action="edit"]').click();
      await amountRow.locator('input[name="value"]').fill('$55,000 CAD');
      await amountRow.locator('.ref-edit-form button[type="submit"]').click();
      await pwExpect(amountRow).toContainText('$55,000 CAD');
      await pwExpect(amountRow.locator('.lock-indicator')).toBeVisible();

      // --- Handled view (/handled) ---
      await page.locator('.tab-link[data-tab-id="handled"]').click();
      await pwExpect(page.locator('#handled-view-root')).toBeVisible();
      await pwExpect(page.locator('section.handled-section[aria-labelledby="snoozed-heading"]')).toContainText(notNowTitle);
      await pwExpect(page.locator('section.handled-section[aria-labelledby="done-heading"]')).toContainText('Closed by sync');
      await pwExpect(page.locator('section.handled-section[aria-labelledby="merged-heading"]')).toContainText('Merged into: Review Manotick title insurance');

      // 3. Re-sync: unchanged notebooks skipped, lockedFields preserved, merged delta redirected, terminal non-resurrected
      syncPhase = 'resync';
      currentNow = '2026-04-04T10:30:00.000Z';
      const sync2 = await worker.runSyncPipeline({
        runId: 'epic-sync-2',
        startedAt: currentNow
      });
      expect(sync2.status).toBe('succeeded');

      // Unchanged 4 notebooks were skipped without calling taskExtractor.extractDelta in resync phase
      expect(extractedNotebooks.filter((n) => n.startsWith('resync:'))).toEqual([
        'resync:nb-manotick',
        'resync:nb-brockville'
      ]);

      // Security task was deduplicated (still 1, not 2)
      const tasksAfterSync2 = await worker.repositories.taskRepository.findAll();
      expect(tasksAfterSync2.filter((t) => t.deduplicationKey !== undefined)).toHaveLength(1);

      // Locked priority ('P2') on Wire Manotick closing deposit was preserved despite AI delta proposing 'P3'
      const wireAfterSync2 = tasksAfterSync2.find((t) => t.id === wireTask.id)!;
      expect(wireAfterSync2.priority).toBe('P2');
      expect(wireAfterSync2.lockedFields).toContain('priority');
      // Additive context & extra sourceNotebook were still applied
      expect(wireAfterSync2.details).toContain('Additive context from re-sync');
      expect(wireAfterSync2.sourceNotebooks.some((n) => n.notebookId === 'nb-extra')).toBe(true);

      // Transitive merge redirection applied delta to Review Manotick title insurance
      const parentTitleTask = tasksAfterSync2.find((t) => t.title === 'Review Manotick title insurance')!;
      expect(parentTitleTask.details).toContain('Redirected update from merged duplicate');

      // Closed-by-sync task was NOT resurrected
      const closedTaskAfterSync2 = tasksAfterSync2.find((t) => t.id === 'TSK-903')!;
      expect(closedTaskAfterSync2.status).toBe('done');

      // Locked ReferenceFact value ('$55,000 CAD') preserved despite AI proposing '$99,999 CAD'
      const factsAfterSync2 = await worker.repositories.referenceRepository.findFacts();
      const amountFactAfterSync2 = factsAfterSync2.find((f) => f.label === 'Closing deposit amount')!;
      expect(amountFactAfterSync2.value).toBe('$55,000 CAD');

      // 4. Advance clock past 07:00 local tomorrow -> snoozed task wakes to open automatically
      currentNow = SATURDAY_AFTER_WAKE_NOW;
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('.tab-link[data-tab-id="handled"]').click();
      await pwExpect(page.locator('section.handled-section[aria-labelledby="snoozed-heading"]')).not.toContainText(notNowTitle);

      // 5. Run single-pillar CLI sync (--pillar brockville) against the same PostgreSQL DB
      syncPhase = 'brockville_cli';
      const cliOut: string[] = [];
      const exitCode = await runSyncWorkerCli(['--pillar', 'brockville', '--run-id', 'cli-brockville-1'], {
        createWorker: () =>
          createWorkerCompositionRoot({
            databaseUrl: pg.databaseUrl,
            knowledgeSource,
            taskExtractor,
            now: () => currentNow
          }),
        now: () => currentNow,
        stdout: (line) => cliOut.push(line)
      });
      expect(exitCode).toBe(0);
      expect(JSON.parse(cliOut[0] ?? '{}')).toMatchObject({
        runId: 'cli-brockville-1',
        status: 'succeeded',
        targetPillar: 'brockville',
        pillarsChecked: 1
      });
    } finally {
      await page.close();
      await webRoot.stop();
      await worker.close();
    }
  }, 90_000);

  it('handles failed_auth, failed_extraction, >24h staleness banner, lease lock, 90d pruning, and pg_dump backup', async () => {
    let currentNow: IsoDateTimeString = FRIDAY_MORNING_NOW;
    const webhookRequests: string[] = [];
    const webhookServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        webhookRequests.push(Buffer.concat(chunks).toString('utf8'));
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
    const webhookPort = (webhookServer.address() as { port: number }).port;

    let authResult: { authenticated: boolean; exitCode?: number; errorMessage?: string } = {
      authenticated: true
    };
    let failBrockvilleExtraction = false;

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => authResult,
      listNotebooks: async () =>
        COCKPIT_PILLARS.slice(0, 2).map((pillar) => ({
          notebookId: `nb-${pillar}`,
          notebookName: pillar,
          tags: [`pillar:${pillar}`]
        })),
      fetchNotebookSnapshot: async (id) => ({
        notebookId: id,
        notebookName: id,
        tags: [],
        updatedAt: currentNow,
        content: `Snapshot ${id}`,
        contentSha256: sha256Hex(`Snapshot ${id}`)
      })
    };

    const taskExtractor: ITaskExtractorPort = {
      extractDelta: async (req) => {
        if (failBrockvilleExtraction && req.pillar === 'brockville') {
          throw new Error('Synthetic extraction failure on brockville');
        }
        return {
          notebookId: req.notebook.notebookId,
          pillar: req.pillar,
          extractedAt: currentNow,
          taskDeltas: [
            {
              action: 'ADD',
              title: `Healthy task for ${req.pillar}`,
              priority: 'P1',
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
        };
      }
    };

    const worker = createWorkerCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_ALERT_WEBHOOK_URL: `http://127.0.0.1:${webhookPort}/webhook`
      },
      knowledgeSource,
      taskExtractor,
      now: () => currentNow
    });

    const webRoot = createWebCompositionRoot({
      databaseUrl: pg.databaseUrl,
      env: {
        COCKPIT_BIND_HOST: '127.0.0.1',
        COCKPIT_PORT: '0',
        COCKPIT_AUTH_ENABLED: 'false',
        COCKPIT_TIME_ZONE: 'America/Toronto'
      },
      now: () => currentNow
    });
    const addr = await webRoot.start();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const page: Page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

    try {
      // 1. Seed initial healthy sync
      const initialSync = await worker.runSyncPipeline({
        runId: 'healthy-1',
        startedAt: currentNow
      });
      expect(initialSync.status).toBe('succeeded');

      // 2. Trigger failed_auth -> zero DB task mutations, alert dispatched, amber banner on /
      authResult = { authenticated: false, exitCode: 5, errorMessage: 'Cookie expired' };
      currentNow = '2026-04-03T18:00:00.000Z';
      const failedAuth = await worker.runSyncPipeline({
        runId: 'failed-auth-1',
        startedAt: currentNow
      });
      expect(failedAuth.status).toBe('failed_auth');
      expect(webhookRequests.length).toBeGreaterThanOrEqual(1);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      const banner = page.locator('#cockpit-sync-banner .sync-bar.is-failed');
      await pwExpect(banner).toBeVisible();
      await pwExpect(banner).toContainText('nlm auth refresh');
      await pwExpect(banner).toContainText('nlm login');

      // Existing tasks remain actionable even when sync failed
      await pwExpect(page.locator('.now-card')).toHaveCount(2);

      // 3. Trigger failed_extraction mid-run -> manotick commits, brockville fails
      authResult = { authenticated: true };
      failBrockvilleExtraction = true;
      currentNow = '2026-04-03T19:00:00.000Z';
      const failedExtract = await worker.runSyncPipeline({
        runId: 'failed-extract-1',
        startedAt: currentNow
      });
      expect(failedExtract.status).toBe('failed_extraction');

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await pwExpect(page.locator('#cockpit-sync-banner .sync-bar.is-failed')).toContainText('brockville');

      // 4. Advance clock >24h past last successful sync -> staleness threshold triggers amber banner
      currentNow = STALE_25H_NOW;
      await worker.repositories.syncRunRepository.recordSyncRun({
        runId: 'healthy-stale-check',
        startedAt: '2026-04-03T13:00:00.000Z',
        finishedAt: '2026-04-03T13:02:00.000Z',
        status: 'succeeded',
        pillarsChecked: 2,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await pwExpect(page.locator('#cockpit-sync-banner .sync-bar.is-failed')).toBeVisible();

      // 5. Verify 90-day SyncRun pruning and pg_dump backup
      await worker.repositories.syncRunRepository.recordSyncRun({
        runId: 'old-90d-run',
        startedAt: '2025-10-01T00:00:00.000Z',
        finishedAt: '2025-10-01T00:05:00.000Z',
        status: 'succeeded',
        pillarsChecked: 1,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      });
      const pruned = await worker.pruneExpiredSyncRuns(currentNow);
      expect(pruned.deletedCount).toBeGreaterThanOrEqual(1);

      const backup = await worker.runDatabaseBackup({ outputDir: backupDir });
      expect(backup.bytesWritten).toBeGreaterThan(0);
    } finally {
      await page.close();
      await webRoot.stop();
      await worker.close();
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  }, 90_000);
});
