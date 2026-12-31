import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  archiveReferenceFact,
  buildPillarActivityGrid,
  completeTask,
  createReferenceFact,
  createTask,
  dismissTask,
  DomainInvariantError,
  DomainValidationError,
  editReferenceFactFields,
  editTaskFields,
  evaluateSnoozeWakeUps,
  mergeDuplicateTask,
  redactSecrets,
  reduceReferenceFactSyncDelta,
  reduceTaskSyncDelta,
  resolveMergeTarget,
  selectChaseLists,
  selectDoTheseFirstTasks,
  selectDueWithin14Days,
  selectMorningNowTasks,
  snoozeTask,
  supersedeReferenceFact,
  unlockReferenceFactFields,
  unlockTaskFields,
  type ReferenceFact,
  type Task,
  type TaskId
} from '../src/index.js';

const NOW = '2026-04-06T12:00:00.000Z';
const LATER = '2026-04-06T15:00:00.000Z';
const NB_PRIMARY = { notebookId: 'nb-manotick', notebookName: 'Manotick House' } as const;
const NB_SECONDARY = { notebookId: 'nb-auto', notebookName: 'Auto' } as const;

export function assertSuiteDurationWithinBudget(
  elapsedMs: number,
  budgetMs = 15_000
): void {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new DomainValidationError('Elapsed suite duration must be a non-negative number.');
  }
  if (elapsedMs > budgetMs) {
    throw new DomainInvariantError(
      `Six-invariant fast suite exceeded ${budgetMs}ms budget (took ${elapsedMs.toFixed(2)}ms).`
    );
  }
}

describe('Six-Invariant Fast Domain Suite (in-memory <= 15s)', () => {
  const suiteStartMs = performance.now();

  it('Invariant 1: preserves lockedFields[] on Tasks and ReferenceFacts against sync overwrites', () => {
    const baseTask = createTask({
      id: 'TSK-101',
      title: 'Inspect sump pump battery',
      priority: 'P2',
      primaryPillar: 'manotick',
      owner: 'me',
      dueDate: '2026-04-10',
      sourceNotebooks: [NB_PRIMARY],
      lastSyncedAt: NOW
    });

    const editedTask = editTaskFields(
      baseTask,
      {
        priority: 'P1',
        dueDate: '2026-04-08',
        primaryPillar: 'prop-mgmt',
        owner: 'waiting_on:Contractor'
      },
      { now: LATER }
    );
    expect(editedTask.lockedFields).toEqual(
      expect.arrayContaining(['priority', 'dueDate', 'primaryPillar', 'owner'])
    );

    const taskMap = new Map<TaskId, Task>([[editedTask.id, editedTask]]);
    const taskSyncResult = reduceTaskSyncDelta(
      taskMap,
      {
        action: 'UPDATE',
        matchedTaskId: editedTask.id,
        title: 'Inspect sump pump battery and alarm',
        priority: 'P3',
        dueDate: '2026-04-20',
        primaryPillar: 'personal',
        owner: 'me',
        sourceNotebooks: [NB_SECONDARY]
      },
      { syncedAt: LATER, allocateTaskId: () => 'TSK-999' }
    );

    expect(taskSyncResult.outcome).toBe('updated');
    expect(taskSyncResult.strippedLockedFields).toEqual(
      expect.arrayContaining(['priority', 'dueDate', 'primaryPillar', 'owner'])
    );
    expect(taskSyncResult.task?.priority).toBe('P1');
    expect(taskSyncResult.task?.dueDate).toBe('2026-04-08');
    expect(taskSyncResult.task?.primaryPillar).toBe('prop-mgmt');
    expect(taskSyncResult.task?.owner).toBe('waiting_on:Contractor');
    expect(taskSyncResult.task?.title).toBe('Inspect sump pump battery and alarm');
    expect(taskSyncResult.task?.sourceNotebooks).toHaveLength(2);

    const unlockedTask = unlockTaskFields(taskSyncResult.task!, ['priority']);
    const afterUnlock = reduceTaskSyncDelta(
      new Map([[unlockedTask.id, unlockedTask]]),
      { action: 'UPDATE', matchedTaskId: unlockedTask.id, priority: 'P3' },
      { syncedAt: LATER, allocateTaskId: () => 'TSK-999' }
    );
    expect(afterUnlock.task?.priority).toBe('P3');

    const baseFact = createReferenceFact({
      id: 'REF-101',
      category: 'Account',
      label: 'Well permit',
      value: 'FILE-1042',
      primaryPillar: 'manotick',
      sourceNotebooks: [NB_PRIMARY],
      lastSyncedAt: NOW
    });

    const editedFact = editReferenceFactFields(baseFact, {
      value: 'FILE-1042-REV2',
      category: 'Vendor',
      primaryPillar: 'prop-mgmt'
    });
    expect(editedFact.lockedFields).toEqual(
      expect.arrayContaining(['value', 'category', 'primaryPillar'])
    );

    const factMap = new Map<string, ReferenceFact>([[editedFact.id, editedFact]]);
    const factSyncResult = reduceReferenceFactSyncDelta(
      factMap,
      {
        action: 'UPDATE',
        matchedFactId: editedFact.id,
        label: 'Well permit updated',
        value: 'FILE-0000',
        category: 'Constraint',
        primaryPillar: 'personal',
        sourceNotebooks: [NB_SECONDARY]
      },
      { syncedAt: LATER, allocateFactId: () => 'REF-999' }
    );

    expect(factSyncResult.outcome).toBe('updated');
    expect(factSyncResult.strippedLockedFields).toEqual(
      expect.arrayContaining(['value', 'category', 'primaryPillar'])
    );
    expect(factSyncResult.fact?.value).toBe('FILE-1042-REV2');
    expect(factSyncResult.fact?.category).toBe('Vendor');
    expect(factSyncResult.fact?.primaryPillar).toBe('prop-mgmt');
    expect(factSyncResult.fact?.label).toBe('Well permit updated');
    expect(factSyncResult.fact?.sourceNotebooks).toHaveLength(2);

    const unlockedFact = unlockReferenceFactFields(factSyncResult.fact!, ['value']);
    const afterFactUnlock = reduceReferenceFactSyncDelta(
      new Map([[unlockedFact.id, unlockedFact]]),
      { action: 'UPDATE', matchedFactId: unlockedFact.id, value: 'FILE-0001' },
      { syncedAt: LATER, allocateFactId: () => 'REF-999' }
    );
    expect(afterFactUnlock.fact?.value).toBe('FILE-0001');
  });

  it('Invariant 2: resolves transitive mergedIntoTaskId chains and forwards sync deltas to canonical task', () => {
    const taskA = createTask({
      id: 'TSK-201',
      title: 'Renew commercial auto policy',
      priority: 'P2',
      primaryPillar: 'auto',
      owner: 'me',
      sourceNotebooks: [NB_PRIMARY],
      lastSyncedAt: NOW
    });
    const taskB = createTask({
      id: 'TSK-202',
      title: 'Renew fleet insurance',
      priority: 'P3',
      primaryPillar: 'auto',
      owner: 'me',
      sourceNotebooks: [NB_SECONDARY],
      lastSyncedAt: NOW
    });
    const taskC = createTask({
      id: 'TSK-203',
      title: 'Confirm auto policy renewal',
      priority: 'P3',
      primaryPillar: 'auto',
      owner: 'me',
      sourceNotebooks: [NB_SECONDARY],
      lastSyncedAt: NOW
    });

    const mergeCB = mergeDuplicateTask(taskC, taskB);
    const mergeBA = mergeDuplicateTask(mergeCB.targetTask, taskA);

    const tasks = new Map<TaskId, Task>([
      [mergeBA.targetTask.id, mergeBA.targetTask],
      [mergeBA.mergedTask.id, mergeBA.mergedTask],
      [mergeCB.mergedTask.id, mergeCB.mergedTask]
    ]);

    const resolved = resolveMergeTarget('TSK-203', tasks);
    expect(resolved.id).toBe('TSK-201');

    const forwarded = reduceTaskSyncDelta(
      tasks,
      {
        action: 'UPDATE',
        matchedTaskId: 'TSK-203',
        priority: 'P1',
        dueDate: '2026-04-09'
      },
      { syncedAt: LATER, allocateTaskId: () => 'TSK-999' }
    );
    expect(forwarded.outcome).toBe('updated');
    expect(forwarded.task?.id).toBe('TSK-201');
    expect(forwarded.task?.priority).toBe('P1');

    // Cycle detection must throw DomainInvariantError
    const cyclicA: Task = { ...taskA, status: 'merged', mergedIntoTaskId: 'TSK-202' };
    const cyclicB: Task = { ...taskB, status: 'merged', mergedIntoTaskId: 'TSK-201' };
    expect(() =>
      resolveMergeTarget(
        'TSK-201',
        new Map([
          ['TSK-201', cyclicA],
          ['TSK-202', cyclicB]
        ])
      )
    ).toThrow(DomainInvariantError);
  });

  it('Invariant 3: prevents resurrection of done, dismissed, merged tasks and archived/superseded facts', () => {
    const doneTask = completeTask(
      createTask({
        id: 'TSK-301',
        title: 'File T1 tax return',
        priority: 'P1',
        primaryPillar: 'personal',
        owner: 'me',
        deduplicationKey: 'dedup-t1-tax',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      { source: 'manual', completedAt: NOW }
    );
    const dismissedTask = dismissTask(
      createTask({
        id: 'TSK-302',
        title: 'Optional garage shelving quote',
        priority: 'P3',
        primaryPillar: 'manotick',
        owner: 'me',
        deduplicationKey: 'dedup-shelving',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      NOW
    );

    const taskMap = new Map<TaskId, Task>([
      [doneTask.id, doneTask],
      [dismissedTask.id, dismissedTask]
    ]);

    expect(
      reduceTaskSyncDelta(
        taskMap,
        { action: 'UPDATE', matchedTaskId: doneTask.id, title: 'Re-opened tax return' },
        { syncedAt: LATER, allocateTaskId: () => 'TSK-NEW' }
      ).outcome
    ).toBe('ignored_inactive');

    expect(
      reduceTaskSyncDelta(
        taskMap,
        {
          action: 'ADD',
          title: 'Optional garage shelving quote',
          priority: 'P2',
          primaryPillar: 'manotick',
          owner: 'me',
          deduplicationKey: 'dedup-shelving',
          sourceNotebooks: [NB_PRIMARY]
        },
        { syncedAt: LATER, allocateTaskId: () => 'TSK-NEW' }
      ).outcome
    ).toBe('ignored_inactive');

    const archivedFact = archiveReferenceFact(
      createReferenceFact({
        id: 'REF-301',
        category: 'Terms',
        label: 'Old insurer',
        value: 'POL-111',
        primaryPillar: 'auto',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      })
    );
    const supersededFact = supersedeReferenceFact(
      createReferenceFact({
        id: 'REF-302',
        category: 'Terms',
        label: 'Former policy',
        value: 'POL-000',
        primaryPillar: 'auto',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      'REF-303'
    );

    const factMap = new Map<string, ReferenceFact>([
      [archivedFact.id, archivedFact],
      [supersededFact.id, supersededFact]
    ]);

    expect(
      reduceReferenceFactSyncDelta(
        factMap,
        { action: 'UPDATE', matchedFactId: archivedFact.id, value: 'POL-999' },
        { syncedAt: LATER, allocateFactId: () => 'REF-NEW' }
      ).outcome
    ).toBe('ignored_inactive');

    expect(
      reduceReferenceFactSyncDelta(
        factMap,
        {
          action: 'SUPERSEDE',
          matchedFactId: supersededFact.id,
          category: 'Terms',
          label: 'Resurrected',
          value: 'POL-222',
          primaryPillar: 'auto',
          sourceNotebooks: [NB_PRIMARY]
        },
        { syncedAt: LATER, allocateFactId: () => 'REF-NEW' }
      ).outcome
    ).toBe('ignored_inactive');
  });

  it('Invariant 4: wakes snoozed tasks back into open state once snooze period elapses', () => {
    const openTask = createTask({
      id: 'TSK-401',
      title: 'Confirm spring landscaping schedule',
      priority: 'P2',
      primaryPillar: 'manotick',
      owner: 'me',
      sourceNotebooks: [NB_PRIMARY],
      lastSyncedAt: NOW
    });

    const { task: snoozed } = snoozeTask(openTask, {
      target: { kind: 'preset', preset: 'tomorrow' },
      now: '2026-04-06T14:00:00.000Z',
      timeZone: 'America/Toronto'
    });
    expect(snoozed.status).toBe('snoozed');
    expect(snoozed.snoozedUntil).toBeDefined();

    // Before wake time: stays snoozed
    const beforeWake = evaluateSnoozeWakeUps([snoozed], '2026-04-06T23:59:59.000Z');
    expect(beforeWake.wokenTasks).toHaveLength(0);
    expect(beforeWake.tasks[0]?.status).toBe('snoozed');

    // At/after wake time: transitions to open and clears snoozedUntil
    const afterWake = evaluateSnoozeWakeUps([snoozed], snoozed.snoozedUntil!);
    expect(afterWake.wokenTasks).toHaveLength(1);
    expect(afterWake.tasks[0]?.status).toBe('open');
    expect(afterWake.tasks[0]?.snoozedUntil).toBeUndefined();
  });

  it('Invariant 5: redacts sensitive secrets with 0 false positives on structured reference codes', () => {
    const structuredReferences = [
      'FILE-0000',
      'MOVE-0000',
      'REF-1042',
      'TSK-042',
      'INV-2026-0091',
      'POL-88412-ON',
      '$14,250.00',
      '2026-04-06',
      '550e8400-e29b-41d4-a716-446655440000',
      'https://example.com/brockville/permits/2026'
    ];

    for (const safeValue of structuredReferences) {
      const result = redactSecrets(`Reference item: ${safeValue}`);
      expect(result.redactionCount).toBe(0);
      expect(result.findings).toHaveLength(0);
      expect(result.redactedText).toBe(`Reference item: ${safeValue}`);
    }

    const secretPayloads = [
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      'OPENAI_API_KEY=sk-proj-abc123def456ghi789jkl012mno345pqr678stu901',
      'ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD',
      'Cookie: SID=abc123xyz456; __Secure-1PSID=def789uvw012ghi345jkl678',
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----'
    ];

    for (const secret of secretPayloads) {
      const result = redactSecrets(secret);
      expect(result.redactionCount).toBeGreaterThan(0);
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.redactedText).toContain('[REDACTED:');
      expect(result.redactedText).not.toContain('sk-proj-');
      expect(result.redactedText).not.toContain('ghp_');
      expect(result.redactedText).not.toContain('BEGIN PRIVATE KEY');
    }
  });

  it('Invariant 6: produces identical deterministic priority ranking across permuted inputs', () => {
    const baseTasks: Task[] = [
      createTask({
        id: 'TSK-501',
        title: 'Overdue P1 municipal inspection',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        dueDate: '2026-04-04',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-502',
        title: 'Due today P1 insurance binder',
        priority: 'P1',
        primaryPillar: 'auto',
        owner: 'me',
        dueDate: '2026-04-06',
        sourceNotebooks: [NB_SECONDARY],
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-503',
        title: 'Waiting on lawyer closing statement',
        priority: 'P1',
        primaryPillar: 'brockville',
        owner: 'waiting_on:Lawyer',
        dueDate: '2026-04-05',
        nextChaseDate: '2026-04-06',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-504',
        title: 'Book movers deposit',
        priority: 'P2',
        primaryPillar: 'relocation',
        owner: 'me',
        dueDate: '2026-04-09',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-505',
        title: 'Review property tax bill',
        priority: 'P2',
        primaryPillar: 'prop-mgmt',
        owner: 'me',
        dueDate: '2026-04-12',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      }),
      createTask({
        id: 'TSK-506',
        title: 'Renew passport photo',
        priority: 'P3',
        primaryPillar: 'personal',
        owner: 'me',
        dueDate: '2026-04-15',
        sourceNotebooks: [NB_PRIMARY],
        lastSyncedAt: NOW
      })
    ];

    const reverseTasks = [...baseTasks].reverse();
    const rotatedTasks = [...baseTasks.slice(3), ...baseTasks.slice(0, 3)];

    const baselineNow = selectMorningNowTasks(baseTasks, '2026-04-06').map((t) => t.id);
    const baselineFirst = selectDoTheseFirstTasks(baseTasks, '2026-04-06').map((t) => t.id);
    const baseline14 = selectDueWithin14Days(baseTasks, '2026-04-06').map((t) => t.id);
    const baselineChase = selectChaseLists(baseTasks, '2026-04-06').chaseTodayTasks.map(
      (t) => t.id
    );
    const baselineGrid = buildPillarActivityGrid(baseTasks, '2026-04-06');

    for (const permutation of [reverseTasks, rotatedTasks]) {
      expect(selectMorningNowTasks(permutation, '2026-04-06').map((t) => t.id)).toEqual(
        baselineNow
      );
      expect(selectDoTheseFirstTasks(permutation, '2026-04-06').map((t) => t.id)).toEqual(
        baselineFirst
      );
      expect(selectDueWithin14Days(permutation, '2026-04-06').map((t) => t.id)).toEqual(baseline14);
      expect(selectChaseLists(permutation, '2026-04-06').chaseTodayTasks.map((t) => t.id)).toEqual(
        baselineChase
      );
      expect(buildPillarActivityGrid(permutation, '2026-04-06')).toEqual(
        baselineGrid
      );
    }

    // Do these first excludes waiting_on tasks
    expect(baselineFirst).not.toContain('TSK-503');
    expect(baselineChase).toContain('TSK-503');
  });

  it('NEG-1 & 15s budget: rejects invalid inputs without mutating state and enforces <= 15s duration', () => {
    const task = createTask({
      id: 'TSK-601',
      title: 'Valid task',
      priority: 'P2',
      primaryPillar: 'personal',
      owner: 'me',
      sourceNotebooks: [NB_PRIMARY],
      lastSyncedAt: NOW
    });

    expect(() =>
      snoozeTask(task, {
        target: { kind: 'custom_date', wakeDate: '2026-04-01' },
        now: NOW,
        timeZone: 'America/Toronto'
      })
    ).toThrow(DomainValidationError);
    expect(task.status).toBe('open');

    expect(() => mergeDuplicateTask(task, task)).toThrow(DomainInvariantError);
    expect(task.status).toBe('open');

    expect(() => assertSuiteDurationWithinBudget(15_001)).toThrow(DomainInvariantError);
    expect(() => assertSuiteDurationWithinBudget(-1)).toThrow(DomainValidationError);

    const elapsedMs = performance.now() - suiteStartMs;
    assertSuiteDurationWithinBudget(elapsedMs, 15_000);
  });
});
