import { describe, expect, it } from 'vitest';
import {
  createReferenceFact,
  createTask,
  DomainInvariantError,
  DomainValidationError,
  type Task
} from '@cockpit/domain';
import { compactGlobalContextIndex } from '../src/index.js';

const NOW = '2026-04-01T12:00:00.000Z';
const NB = { notebookId: 'nb-1', notebookName: 'Manotick Notebook' };

function makeTask(
  id: string,
  status: Task['status'],
  overrides: Partial<Parameters<typeof createTask>[0]> = {}
): Task {
  return createTask({
    id,
    title: `Task ${id} title`,
    priority: 'P2',
    primaryPillar: 'manotick',
    owner: 'me',
    status,
    sourceNotebooks: [NB],
    lastSyncedAt: '2026-03-01T00:00:00.000Z',
    ...(status === 'snoozed' ? { snoozedUntil: '2026-04-10T00:00:00.000Z' } : {}),
    ...(status === 'done'
      ? {
          completedAt: overrides.completedAt ?? '2026-03-15T00:00:00.000Z',
          completionSource: 'sync'
        }
      : {}),
    ...(status === 'dismissed' ? { dismissedAt: '2026-03-10T00:00:00.000Z' } : {}),
    ...(status === 'merged' ? { mergedIntoTaskId: 'TSK-001', aliases: [`Alias ${id}`] } : {}),
    ...overrides
  });
}

describe('compactGlobalContextIndex', () => {
  it('retains open, snoozed, active facts, dismissed, merged aliases, and >=90d done tasks within budget', () => {
    const openTask = makeTask('TSK-001', 'open');
    const snoozedTask = makeTask('TSK-002', 'snoozed');
    const dismissedTask = makeTask('TSK-003', 'dismissed');
    const mergedTask = makeTask('TSK-004', 'merged');
    const recentDoneTask = makeTask('TSK-005', 'done', {
      completedAt: '2026-03-20T00:00:00.000Z'
    });
    const activeFact = createReferenceFact({
      id: 'REF-001',
      category: 'Date',
      label: 'Closing Date',
      value: '2026-05-01',
      primaryPillar: 'manotick',
      sourceNotebooks: [NB],
      lastSyncedAt: '2026-03-01T00:00:00.000Z'
    });
    const archivedFact = createReferenceFact({
      id: 'REF-002',
      category: 'Date',
      label: 'Old Date',
      value: '2025-01-01',
      primaryPillar: 'manotick',
      status: 'archived',
      sourceNotebooks: [NB],
      lastSyncedAt: '2026-03-01T00:00:00.000Z'
    });

    const result = compactGlobalContextIndex({
      tasks: [openTask, snoozedTask, dismissedTask, mergedTask, recentDoneTask],
      referenceFacts: [activeFact, archivedFact],
      generatedAt: NOW
    });

    expect(result.tokenBudget).toBe(25_000);
    expect(result.estimatedTokens).toBeLessThanOrEqual(25_000);
    expect(result.truncatedOldestCount).toBe(0);
    expect(result.openAndSnoozedTasks.map((t) => t.id)).toEqual(['TSK-001', 'TSK-002']);
    expect(result.activeReferenceFacts.map((f) => f.id)).toEqual(['REF-001']);
    expect(result.dismissedAndMergedTasks.map((t) => t.id)).toEqual(['TSK-003', 'TSK-004']);
    expect(result.recentDoneTasks.map((t) => t.id)).toEqual(['TSK-005']);
  });

  it('truncates oldest historical merged and done items first when exceeding tokenBudget', () => {
    const openTask = makeTask('TSK-001', 'open');
    const oldDone = makeTask('TSK-010', 'done', {
      completedAt: '2025-06-01T00:00:00.000Z',
      details: 'Old done details '.repeat(12)
    });
    const oldMerged = makeTask('TSK-011', 'merged', {
      lastSyncedAt: '2025-07-01T00:00:00.000Z',
      details: 'Old merged details '.repeat(12)
    });
    const recentDone = makeTask('TSK-012', 'done', {
      completedAt: '2026-03-25T00:00:00.000Z',
      details: 'Recent done details '.repeat(12)
    });

    const full = compactGlobalContextIndex({
      tasks: [openTask, oldDone, oldMerged, recentDone],
      referenceFacts: [],
      generatedAt: NOW,
      tokenBudget: 25_000
    });

    const tightBudget = full.estimatedTokens - 50;
    const compacted = compactGlobalContextIndex({
      tasks: [openTask, oldDone, oldMerged, recentDone],
      referenceFacts: [],
      generatedAt: NOW,
      tokenBudget: tightBudget
    });

    expect(compacted.estimatedTokens).toBeLessThanOrEqual(tightBudget);
    expect(compacted.truncatedOldestCount).toBeGreaterThanOrEqual(1);
    expect(compacted.openAndSnoozedTasks.map((t) => t.id)).toEqual(['TSK-001']);
    expect(compacted.recentDoneTasks.some((t) => t.id === 'TSK-010')).toBe(false);
    expect(compacted.recentDoneTasks.some((t) => t.id === 'TSK-012')).toBe(true);
  });

  it('throws DomainInvariantError if mandatory open/snoozed/active items alone exceed budget', () => {
    const hugeOpen = makeTask('TSK-001', 'open', {
      details: 'x'.repeat(2000)
    });

    expect(() =>
      compactGlobalContextIndex({
        tasks: [hugeOpen],
        referenceFacts: [],
        generatedAt: NOW,
        tokenBudget: 100
      })
    ).toThrow(DomainInvariantError);
  });

  it('rejects invalid tokenBudget (NEG-1)', () => {
    expect(() =>
      compactGlobalContextIndex({
        tasks: [],
        referenceFacts: [],
        generatedAt: NOW,
        tokenBudget: 30_000
      })
    ).toThrow(DomainValidationError);
  });
});
