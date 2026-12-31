import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  dismissTask,
  DomainInvariantError,
  mergeDuplicateTask,
  queryMergeCandidates,
  resolveMergeTarget,
  snoozeTask,
  unmergeDuplicateTask
} from '../src/index.js';

const NOW = '2026-04-10T15:00:00Z';
const NB_A = [{ notebookId: 'nb-1', notebookName: 'Manotick' }];
const NB_B = [{ notebookId: 'nb-2', notebookName: 'Legal' }];

function makeTask(id: string, title: string, overrides: Partial<Parameters<typeof createTask>[0]> = {}) {
  return createTask({
    id,
    title,
    priority: 'P2',
    primaryPillar: 'manotick',
    owner: 'me',
    sourceNotebooks: NB_A,
    needsReview: true,
    lastSyncedAt: NOW,
    ...overrides
  });
}

describe('duplicate task merge candidates, transitive resolution, and unmerge', () => {
  it('filters merge candidates to open and <=90-day done tasks excluding self, older done, dismissed, merged, and snoozed', () => {
    const taskB = makeTask('TSK-002', 'Source task B');
    const openA = makeTask('TSK-001', 'Confirm wire transfer');
    const recentDone = completeTask(makeTask('TSK-003', 'Wire sent recently'), {
      completedAt: '2026-02-01T12:00:00Z', // within 90 days of 2026-04-10
      source: 'manual'
    });
    const oldDone = completeTask(makeTask('TSK-004', 'Old wire task'), {
      completedAt: '2025-12-01T12:00:00Z', // > 90 days before 2026-04-10
      source: 'manual'
    });
    const dismissed = dismissTask(makeTask('TSK-005', 'Dismissed wire'), NOW);
    const merged = makeTask('TSK-006', 'Already merged wire', {
      status: 'merged',
      mergedIntoTaskId: 'TSK-001'
    });
    const snoozed = snoozeTask(makeTask('TSK-007', 'Snoozed wire'), {
      target: { kind: 'preset', preset: 'tomorrow' },
      now: NOW
    }).task;

    const candidates = queryMergeCandidates(
      taskB.id,
      [taskB, openA, recentDone, oldDone, dismissed, merged, snoozed],
      { now: NOW }
    );
    expect(candidates.map((t) => t.id)).toEqual(['TSK-001', 'TSK-003']);

    const filtered = queryMergeCandidates(
      taskB.id,
      [taskB, openA, recentDone, oldDone, dismissed, merged, snoozed],
      { now: NOW, searchQuery: 'confirm' }
    );
    expect(filtered.map((t) => t.id)).toEqual(['TSK-001']);
  });

  it('merges Task B into Task A without hard deletion and folds aliases and sourceNotebooks', () => {
    const taskA = makeTask('TSK-001', 'Confirm closing wire');
    const taskB = makeTask('TSK-002', 'Verify wire instructions with lawyer', {
      sourceNotebooks: NB_B
    });

    const { mergedTask, targetTask } = mergeDuplicateTask(taskB, taskA);
    expect(mergedTask.status).toBe('merged');
    expect(mergedTask.mergedIntoTaskId).toBe('TSK-001');
    expect(mergedTask.needsReview).toBe(false);

    expect(targetTask.aliases).toEqual(['Verify wire instructions with lawyer']);
    expect(targetTask.sourceNotebooks.map((n) => n.notebookId)).toEqual(['nb-1', 'nb-2']);

    expect(() => mergeDuplicateTask(taskA, taskA)).toThrow(DomainInvariantError);
  });

  it('resolves multi-hop merge chains transitively and detects cycles', () => {
    const taskA = makeTask('TSK-001', 'Terminal task A');
    const taskB = makeTask('TSK-002', 'Middle task B', {
      status: 'merged',
      mergedIntoTaskId: 'TSK-001'
    });
    const taskC = makeTask('TSK-003', 'Leaf task C', {
      status: 'merged',
      mergedIntoTaskId: 'TSK-002'
    });

    const map = new Map([
      [taskA.id, taskA],
      [taskB.id, taskB],
      [taskC.id, taskC]
    ]);
    expect(resolveMergeTarget('TSK-003', map).id).toBe('TSK-001');

    // Cycle detection
    const cyc1 = makeTask('TSK-010', 'Cycle 1', {
      status: 'merged',
      mergedIntoTaskId: 'TSK-011'
    });
    const cyc2 = makeTask('TSK-011', 'Cycle 2', {
      status: 'merged',
      mergedIntoTaskId: 'TSK-010'
    });
    expect(() =>
      resolveMergeTarget(
        'TSK-010',
        new Map([
          [cyc1.id, cyc1],
          [cyc2.id, cyc2]
        ])
      )
    ).toThrow(DomainInvariantError);
  });

  it('unmerges Task B to open regardless of Task A state while removing alias link', () => {
    const taskA = makeTask('TSK-001', 'Target A');
    const taskB = makeTask('TSK-002', 'Duplicate B');
    const { mergedTask, targetTask } = mergeDuplicateTask(taskB, taskA);
    const doneTarget = completeTask(targetTask, { completedAt: NOW, source: 'manual' });

    const unmerged = unmergeDuplicateTask(mergedTask, doneTarget);
    expect(unmerged.reopenedTask.status).toBe('open');
    expect(unmerged.reopenedTask.mergedIntoTaskId).toBeUndefined();
    expect(unmerged.targetTask.status).toBe('done');
    expect(unmerged.targetTask.aliases).not.toContain('Duplicate B');
  });
});
