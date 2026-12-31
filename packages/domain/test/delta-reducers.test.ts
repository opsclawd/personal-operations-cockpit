import { describe, expect, it } from 'vitest';
import {
  archiveReferenceFact,
  completeTask,
  createReferenceFact,
  createTask,
  dismissTask,
  editReferenceFactFields,
  reduceReferenceFactSyncDelta,
  reduceTaskSyncDelta,
  restoreReferenceFact,
  unlockReferenceFactFields,
  unlockTaskFields
} from '../src/index.js';

const T1 = '2026-01-08T15:00:00Z';
const T2 = '2026-01-09T15:00:00Z';
const NB_1 = [{ notebookId: 'nb-1', notebookName: 'Manotick' }];
const NB_2 = [{ notebookId: 'nb-2', notebookName: 'Legal' }];

describe('delta reducers, locked-field stripping, transitive redirect, and non-resurrection', () => {
  it('strips AI deltas targeting locked task fields while applying additive notebooks and lastSyncedAt', () => {
    const task = createTask({
      id: 'TSK-001',
      title: 'Operator title',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      dueDate: '2026-01-12',
      lockedFields: ['priority', 'dueDate'],
      sourceNotebooks: NB_1,
      lastSyncedAt: T1
    });

    const tasksById = new Map([[task.id, task]]);
    const result = reduceTaskSyncDelta(
      tasksById,
      {
        action: 'UPDATE',
        matchedTaskId: 'TSK-001',
        priority: 'P3',
        dueDate: '2026-02-01',
        details: 'Added context from legal notebook',
        sourceNotebooks: NB_2
      },
      { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
    );

    expect(result.outcome).toBe('updated');
    expect(result.strippedLockedFields).toEqual(['priority', 'dueDate']);
    expect(result.task?.priority).toBe('P1');
    expect(result.task?.dueDate).toBe('2026-01-12');
    expect(result.task?.details).toBe('Added context from legal notebook');
    expect(result.task?.lastSyncedAt).toBe(T2);
    expect(result.task?.sourceNotebooks.map((n) => n.notebookId)).toEqual(['nb-1', 'nb-2']);

    // Unlocking priority allows subsequent sync delta to update it
    const unlocked = unlockTaskFields(result.task!, ['priority']);
    const afterUnlock = reduceTaskSyncDelta(
      new Map([[unlocked.id, unlocked]]),
      {
        action: 'UPDATE',
        matchedTaskId: 'TSK-001',
        priority: 'P2'
      },
      { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
    );
    expect(afterUnlock.task?.priority).toBe('P2');
  });

  it('transitively redirects AI deltas across multi-hop merge chains C -> B -> A', () => {
    const taskA = createTask({
      id: 'TSK-001',
      title: 'Terminal A',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      lockedFields: ['priority'],
      sourceNotebooks: NB_1,
      lastSyncedAt: T1
    });
    const taskB = createTask({
      id: 'TSK-002',
      title: 'Middle B',
      priority: 'P2',
      primaryPillar: 'manotick',
      owner: 'me',
      status: 'merged',
      mergedIntoTaskId: 'TSK-001',
      sourceNotebooks: NB_1,
      lastSyncedAt: T1
    });
    const taskC = createTask({
      id: 'TSK-003',
      title: 'Leaf C',
      priority: 'P3',
      primaryPillar: 'manotick',
      owner: 'me',
      status: 'merged',
      mergedIntoTaskId: 'TSK-002',
      sourceNotebooks: NB_1,
      lastSyncedAt: T1
    });

    const tasksById = new Map([
      [taskA.id, taskA],
      [taskB.id, taskB],
      [taskC.id, taskC]
    ]);

    const result = reduceTaskSyncDelta(
      tasksById,
      {
        action: 'UPDATE',
        matchedTaskId: 'TSK-003',
        priority: 'P3',
        details: 'Forwarded through chain'
      },
      { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
    );

    expect(result.task?.id).toBe('TSK-001');
    expect(result.task?.priority).toBe('P1');
    expect(result.task?.details).toBe('Forwarded through chain');
    expect(result.strippedLockedFields).toEqual(['priority']);
  });

  it('enforces strict non-resurrection for done, dismissed, and merged tasks and deduplicates active deduplicationKey in-place', () => {
    const doneTask = completeTask(
      createTask({
        id: 'TSK-001',
        title: 'Done task',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: NB_1,
        deduplicationKey: 'sec-key-1',
        lastSyncedAt: T1
      }),
      { completedAt: T1, source: 'manual' }
    );
    const dismissedTask = dismissTask(
      createTask({
        id: 'TSK-002',
        title: 'Dismissed task',
        priority: 'P2',
        primaryPillar: 'auto',
        owner: 'me',
        sourceNotebooks: NB_1,
        lastSyncedAt: T1
      }),
      T1
    );
    const activeSecTask = createTask({
      id: 'TSK-003',
      title: 'Active security task',
      priority: 'P1',
      primaryPillar: 'personal',
      owner: 'me',
      sourceNotebooks: NB_1,
      deduplicationKey: 'sec-key-active',
      lastSyncedAt: T1
    });

    const tasksById = new Map([
      [doneTask.id, doneTask],
      [dismissedTask.id, dismissedTask],
      [activeSecTask.id, activeSecTask]
    ]);

    expect(
      reduceTaskSyncDelta(
        tasksById,
        { action: 'UPDATE', matchedTaskId: 'TSK-001', title: 'Reactivate' },
        { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
      ).outcome
    ).toBe('ignored_inactive');

    expect(
      reduceTaskSyncDelta(
        tasksById,
        { action: 'UPDATE', matchedTaskId: 'TSK-002', title: 'Reactivate' },
        { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
      ).outcome
    ).toBe('ignored_inactive');

    // ADD with deduplicationKey matching terminal done task -> ignored_inactive
    expect(
      reduceTaskSyncDelta(
        tasksById,
        {
          action: 'ADD',
          title: 'Re-extracted sec task',
          priority: 'P1',
          primaryPillar: 'manotick',
          owner: 'me',
          sourceNotebooks: NB_2,
          deduplicationKey: 'sec-key-1'
        },
        { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
      ).outcome
    ).toBe('ignored_inactive');

    // ADD with deduplicationKey matching active task -> deduplicated in-place
    const dedupResult = reduceTaskSyncDelta(
      tasksById,
      {
        action: 'ADD',
        title: 'Duplicate sec task',
        priority: 'P2',
        primaryPillar: 'personal',
        owner: 'me',
        sourceNotebooks: NB_2,
        deduplicationKey: 'sec-key-active'
      },
      { syncedAt: T2, allocateTaskId: () => 'TSK-999' }
    );
    expect(dedupResult.outcome).toBe('deduplicated');
    expect(dedupResult.task?.id).toBe('TSK-003');
    expect(dedupResult.task?.sourceNotebooks.map((n) => n.notebookId)).toEqual(['nb-1', 'nb-2']);
  });

  it('auto-locks reference fact fields, strips locked AI deltas, unlocks, supersedes, and prevents resurrection', () => {
    const fact = createReferenceFact({
      id: 'REF-001',
      category: 'Amount',
      label: 'Closing Deposit',
      value: '$50,000',
      primaryPillar: 'manotick',
      sourceNotebooks: NB_1,
      lastSyncedAt: T1
    });

    const edited = editReferenceFactFields(fact, {
      label: 'Certified Deposit',
      value: '$55,000',
      category: 'Terms',
      primaryPillar: 'brockville',
      pinned: true
    });
    expect(edited.lockedFields).toEqual([
      'category',
      'label',
      'value',
      'primaryPillar',
      'pinned'
    ]);

    const updatedBySync = reduceReferenceFactSyncDelta(
      new Map([[edited.id, edited]]),
      {
        action: 'UPDATE',
        matchedFactId: 'REF-001',
        value: '$99,999',
        subtopic: 'Escrow',
        sourceNotebooks: NB_2
      },
      { syncedAt: T2, allocateFactId: () => 'REF-999' }
    );
    expect(updatedBySync.strippedLockedFields).toEqual(['value']);
    expect(updatedBySync.fact?.value).toBe('$55,000');
    expect(updatedBySync.fact?.subtopic).toBe('Escrow');
    expect(updatedBySync.fact?.lastSyncedAt).toBe(T2);

    const unlocked = unlockReferenceFactFields(updatedBySync.fact!, ['value']);
    const afterUnlock = reduceReferenceFactSyncDelta(
      new Map([[unlocked.id, unlocked]]),
      { action: 'UPDATE', matchedFactId: 'REF-001', value: '$60,000' },
      { syncedAt: T2, allocateFactId: () => 'REF-999' }
    );
    expect(afterUnlock.fact?.value).toBe('$60,000');

    const archived = archiveReferenceFact(afterUnlock.fact!, T2);
    expect(
      reduceReferenceFactSyncDelta(
        new Map([[archived.id, archived]]),
        { action: 'UPDATE', matchedFactId: 'REF-001', value: '$1' },
        { syncedAt: T2, allocateFactId: () => 'REF-999' }
      ).outcome
    ).toBe('ignored_inactive');

    const restored = restoreReferenceFact(archived);
    expect(restored.status).toBe('active');
  });
});
