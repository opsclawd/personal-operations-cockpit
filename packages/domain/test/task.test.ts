import { describe, expect, it } from 'vitest';
import {
  assignTaskToMe,
  createTask,
  delegateTask,
  DomainInvariantError,
  DomainValidationError,
  formatTaskOwner,
  parseTaskOwner,
  recordTaskChased
} from '../src/index.js';

const BASE_NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];
const SYNC_TS = '2026-01-08T15:00:00Z';

describe('Task aggregate invariants and delegation chase', () => {
  it('accepts atomic tasks with titles strictly under 120 chars and omits pinning', () => {
    const title119 = 'a'.repeat(119);
    const task = createTask({
      id: 'TSK-014',
      title: title119,
      details: 'Confirm wire instructions with solicitor.',
      subtopic: 'Closing',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'me',
      aliases: ['Wire closing funds', 'Wire closing funds'],
      lockedFields: ['priority'],
      sourceNotebooks: BASE_NOTEBOOK,
      needsReview: true,
      lastSyncedAt: SYNC_TS
    });

    expect(task.id).toBe('TSK-014');
    expect(task.title).toHaveLength(119);
    expect(task.aliases).toEqual(['Wire closing funds']);
    expect(task.needsReview).toBe(true);
    expect('pinned' in task).toBe(false);
  });

  it('rejects titles of 120 characters or more, invalid IDs, invalid priorities, and pinned', () => {
    expect(() =>
      createTask({
        id: 'TSK-014',
        title: 'a'.repeat(120),
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainValidationError);

    expect(() =>
      createTask({
        id: 'TASK-1',
        title: 'Send deposit',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainValidationError);

    expect(() =>
      createTask({
        id: 'TSK-014',
        title: 'Send deposit',
        priority: 'P0' as 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainValidationError);

    expect(() =>
      createTask({
        id: 'TSK-014',
        title: 'Send deposit',
        priority: 'P1',
        primaryPillar: 'manotick',
        owner: 'me',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS,
        pinned: true
      } as unknown as Parameters<typeof createTask>[0])
    ).toThrow(DomainValidationError);
  });

  it('enforces owner encoding and formats Waiting on: <name>', () => {
    expect(parseTaskOwner('me')).toBe('me');
    expect(formatTaskOwner('me')).toBe('Me');

    const delegated = parseTaskOwner('waiting_on: Taz');
    expect(delegated).toBe('waiting_on:Taz');
    expect(formatTaskOwner(delegated)).toBe('Waiting on: Taz');

    expect(() => parseTaskOwner('waiting_on:   ')).toThrow(DomainValidationError);
    expect(() => parseTaskOwner('other:Taz')).toThrow(DomainValidationError);
    expect(() => parseTaskOwner('')).toThrow(DomainValidationError);
  });

  it('sets +2 Mon-Fri business-day nextChaseDate on delegation and updates on chase', () => {
    const task = createTask({
      id: 'TSK-015',
      title: 'Confirm inspection report',
      priority: 'P2',
      primaryPillar: 'brockville',
      owner: 'me',
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });

    // 2026-01-08 is Thursday -> +2 business days = Monday 2026-01-12
    const delegated = delegateTask(task, 'Taz', '2026-01-08T16:00:00Z', 'America/Toronto');
    expect(delegated.owner).toBe('waiting_on:Taz');
    expect(delegated.nextChaseDate).toBe('2026-01-12');

    // Chased on Friday 2026-01-09 -> +2 business days = Tuesday 2026-01-13
    const chased = recordTaskChased(delegated, '2026-01-09T14:00:00Z', 'America/Toronto');
    expect(chased.lastChasedAt).toBe('2026-01-09T14:00:00Z');
    expect(chased.nextChaseDate).toBe('2026-01-13');

    const mineAgain = assignTaskToMe(chased);
    expect(mineAgain.owner).toBe('me');
    expect(mineAgain.nextChaseDate).toBeUndefined();
  });

  it('rejects self-merge and snoozed tasks without snoozedUntil', () => {
    expect(() =>
      createTask({
        id: 'TSK-020',
        title: 'Duplicate task',
        priority: 'P3',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'merged',
        mergedIntoTaskId: 'TSK-020',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainInvariantError);

    expect(() =>
      createTask({
        id: 'TSK-021',
        title: 'Snoozed task',
        priority: 'P3',
        primaryPillar: 'auto',
        owner: 'me',
        status: 'snoozed',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainInvariantError);
  });
});
