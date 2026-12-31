import { describe, expect, it } from 'vitest';
import {
  acknowledgeTaskNeedsReview,
  completeTask,
  createTask,
  dismissTask,
  DomainInvariantError,
  DomainValidationError,
  editTaskFields,
  evaluateSnoozeWakeUps,
  formatTaskCompletionOrigin,
  recordTaskChased,
  reopenTask,
  snoozeTask,
  unlockTaskFields
} from '../src/index.js';

const SYNC_TS = '2026-01-08T15:00:00Z';
const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];

function makeOpenTask(overrides: Partial<Parameters<typeof createTask>[0]> = {}) {
  return createTask({
    id: 'TSK-010',
    title: 'Confirm closing wire details',
    priority: 'P1',
    primaryPillar: 'manotick',
    owner: 'me',
    dueDate: '2026-01-09',
    sourceNotebooks: NOTEBOOK,
    needsReview: true,
    lastSyncedAt: SYNC_TS,
    ...overrides
  });
}

describe('task lifecycle transitions, snooze wake-up, and field auto-locking', () => {
  it('snoozes via presets and custom date with past-due soft warning and 07:00 IANA wake-up', () => {
    const task = makeOpenTask({ dueDate: '2026-01-09' });
    const now = '2026-01-08T15:00:00Z'; // 10:00 EST in America/Toronto

    // Tomorrow (2026-01-09 07:00 EST = 12:00Z) -> on dueDate, no warning
    const tomorrowResult = snoozeTask(task, {
      target: { kind: 'preset', preset: 'tomorrow' },
      now,
      timeZone: 'America/Toronto'
    });
    expect(tomorrowResult.task.status).toBe('snoozed');
    expect(tomorrowResult.task.needsReview).toBe(false);
    expect(tomorrowResult.task.snoozedUntil).toBe('2026-01-09T12:00:00.000Z');
    expect(tomorrowResult.warnings).toHaveLength(0);

    // Next Week (2026-01-15 07:00 EST) -> past dueDate (2026-01-09) -> non-blocking soft warning
    const nextWeekResult = snoozeTask(task, {
      target: { kind: 'preset', preset: 'next_week' },
      now,
      timeZone: 'America/Toronto'
    });
    expect(nextWeekResult.task.status).toBe('snoozed');
    expect(nextWeekResult.warnings).toHaveLength(1);
    expect(nextWeekResult.warnings[0]?.code).toBe('SNOOZE_PAST_DUE_DATE');

    // Morning Not now & custom wakeDate
    const morningNotNow = snoozeTask(task, {
      target: { kind: 'preset', preset: 'morning_not_now' },
      now,
      timeZone: 'America/Toronto'
    });
    expect(morningNotNow.task.snoozedUntil).toBe('2026-01-09T12:00:00.000Z');

    const customDate = snoozeTask(task, {
      target: { kind: 'custom_date', wakeDate: '2026-01-12' },
      now,
      timeZone: 'America/Toronto'
    });
    expect(customDate.task.snoozedUntil).toBe('2026-01-12T12:00:00.000Z');
    expect(customDate.warnings[0]?.code).toBe('SNOOZE_PAST_DUE_DATE');

    // 1 second before 07:00 EST -> still snoozed
    const beforeWake = evaluateSnoozeWakeUps(
      [nextWeekResult.task],
      '2026-01-15T11:59:59.000Z'
    );
    expect(beforeWake.wokenTasks).toHaveLength(0);
    expect(beforeWake.tasks[0]?.status).toBe('snoozed');

    // At 07:00 EST -> returns to open
    const atWake = evaluateSnoozeWakeUps(
      [nextWeekResult.task],
      '2026-01-15T12:00:00.000Z'
    );
    expect(atWake.wokenTasks).toHaveLength(1);
    expect(atWake.tasks[0]?.status).toBe('open');
    expect(atWake.tasks[0]?.snoozedUntil).toBeUndefined();
  });

  it('rejects snoozing into the past or snoozing terminal tasks', () => {
    const task = makeOpenTask();
    expect(() =>
      snoozeTask(task, {
        target: { kind: 'custom_date', wakeDate: '2026-01-07' },
        now: '2026-01-08T15:00:00Z',
        timeZone: 'America/Toronto'
      })
    ).toThrow(DomainValidationError);

    const done = completeTask(task, { completedAt: SYNC_TS, source: 'manual' });
    expect(() =>
      snoozeTask(done, {
        target: { kind: 'preset', preset: 'tomorrow' },
        now: '2026-01-08T15:00:00Z'
      })
    ).toThrow(DomainInvariantError);
  });

  it('tracks manual vs sync completion origin, dismiss, and reopen', () => {
    const task = makeOpenTask();
    const manualDone = completeTask(task, { completedAt: SYNC_TS, source: 'manual' });
    expect(manualDone.status).toBe('done');
    expect(manualDone.completionSource).toBe('manual');
    expect(formatTaskCompletionOrigin('manual')).toBe('Done by you');
    expect(manualDone.needsReview).toBe(false);

    const syncDone = completeTask(task, { completedAt: SYNC_TS, source: 'sync' });
    expect(syncDone.completionSource).toBe('sync');
    expect(formatTaskCompletionOrigin('sync')).toBe('Closed by sync');
    expect(syncDone.needsReview).toBe(true);

    const dismissed = dismissTask(task, SYNC_TS);
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.needsReview).toBe(false);

    const reopenedFromDone = reopenTask(manualDone);
    expect(reopenedFromDone.status).toBe('open');
    expect(reopenedFromDone.completedAt).toBeUndefined();
    expect(reopenedFromDone.completionSource).toBeUndefined();

    const reopenedFromDismissed = reopenTask(dismissed);
    expect(reopenedFromDismissed.status).toBe('open');
    expect(reopenedFromDismissed.dismissedAt).toBeUndefined();

    expect(() => reopenTask(reopenedFromDone)).toThrow(DomainInvariantError);
  });

  it('auto-locks manually edited fields without duplicates, clears needsReview, and unlocks', () => {
    const task = makeOpenTask();
    const edited = editTaskFields(
      task,
      {
        priority: 'P2',
        primaryPillar: 'brockville',
        dueDate: '2026-01-14',
        owner: 'waiting_on:Alex',
        title: 'Updated title for wire'
      },
      { editedAt: '2026-01-08T16:00:00Z', timeZone: 'America/Toronto' }
    );

    expect(edited.needsReview).toBe(false);
    expect(edited.nextChaseDate).toBe('2026-01-12'); // Thursday +2 biz days = Monday
    expect(edited.lockedFields).toEqual([
      'title',
      'priority',
      'primaryPillar',
      'dueDate',
      'owner'
    ]);

    // Re-editing priority does not duplicate lockedFields entry
    const reEdited = editTaskFields(edited, { priority: 'P1' });
    expect(reEdited.lockedFields.filter((f) => f === 'priority')).toHaveLength(1);

    const unlockedOne = unlockTaskFields(reEdited, ['priority']);
    expect(unlockedOne.lockedFields).not.toContain('priority');
    expect(unlockedOne.lockedFields).toContain('dueDate');

    const unlockedAll = unlockTaskFields(unlockedOne);
    expect(unlockedAll.lockedFields).toEqual([]);

    expect(() => editTaskFields(task, {})).toThrow(DomainValidationError);
  });

  it('updates delegation chase +2 biz days, clears needsReview, and rejects terminal tasks', () => {
    const delegated = makeOpenTask({ owner: 'waiting_on:Lawyer', needsReview: true });
    // Friday 2026-01-09 -> Tuesday 2026-01-13
    const chased = recordTaskChased(
      delegated,
      '2026-01-09T15:00:00Z',
      'America/Toronto'
    );
    expect(chased.nextChaseDate).toBe('2026-01-13');
    expect(chased.needsReview).toBe(false);

    const done = completeTask(delegated, { completedAt: SYNC_TS, source: 'manual' });
    expect(() =>
      recordTaskChased(done, '2026-01-09T15:00:00Z', 'America/Toronto')
    ).toThrow(DomainInvariantError);

    const acknowledged = acknowledgeTaskNeedsReview(makeOpenTask({ needsReview: true }));
    expect(acknowledged.needsReview).toBe(false);
  });
});
