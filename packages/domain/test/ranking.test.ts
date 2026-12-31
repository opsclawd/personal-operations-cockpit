import { describe, expect, it } from 'vitest';
import {
  buildPillarActivityGrid,
  COCKPIT_PILLARS,
  createTask,
  selectChaseLists,
  selectDoTheseFirstTasks,
  selectDueWithin14Days,
  selectMorningComingUpTasks,
  selectMorningNowTasks
} from '../src/index.js';

const TODAY = '2026-01-10';
const SYNC_TS = '2026-01-10T12:00:00Z';
const NB = [{ notebookId: 'nb-1', notebookName: 'Primary' }];

function makeTask(
  id: string,
  overrides: Partial<Parameters<typeof createTask>[0]> = {}
) {
  return createTask({
    id,
    title: `Task ${id}`,
    priority: 'P2',
    primaryPillar: 'manotick',
    owner: 'me',
    sourceNotebooks: NB,
    lastSyncedAt: SYNC_TS,
    ...overrides
  });
}

describe('deterministic ranking, caps, 14-day lists, chase lists, and neglected-pillar grid', () => {
  it('ranks Morning Now (cap 3), Do these first (cap 5 excluding waiting_on), and 14-day lists deterministically', () => {
    const tasks = [
      makeTask('TSK-001', { dueDate: '2026-01-08', priority: 'P3' }), // overdue
      makeTask('TSK-002', { dueDate: '2026-01-10', priority: 'P2' }), // today P2
      makeTask('TSK-003', { dueDate: '2026-01-10', priority: 'P1' }), // today P1
      makeTask('TSK-004', { dueDate: '2026-01-12', priority: 'P1' }),
      makeTask('TSK-005', { dueDate: '2026-01-20', priority: 'P1' }),
      makeTask('TSK-006', { dueDate: '2026-01-24', priority: 'P1' }), // exact 14th day
      makeTask('TSK-007', { dueDate: '2026-01-25', priority: 'P1' }), // 15th day -> excluded from 14d
      makeTask('TSK-008', {
        owner: 'waiting_on:Alex',
        dueDate: '2026-01-09',
        nextChaseDate: '2026-01-10'
      }) // waiting_on -> excluded from Now / Do these first
    ];

    const nowTasks = selectMorningNowTasks(tasks, TODAY);
    expect(nowTasks.map((t) => t.id)).toEqual(['TSK-001', 'TSK-003', 'TSK-002']);

    const doFirst = selectDoTheseFirstTasks(tasks, TODAY);
    expect(doFirst.map((t) => t.id)).toEqual([
      'TSK-003',
      'TSK-004',
      'TSK-005',
      'TSK-006',
      'TSK-007'
    ]);
    expect(doFirst.some((t) => t.owner !== 'me')).toBe(false);

    const due14 = selectDueWithin14Days(tasks, TODAY);
    expect(due14.map((t) => t.id)).toEqual([
      'TSK-001',
      'TSK-008',
      'TSK-003',
      'TSK-002',
      'TSK-004',
      'TSK-005',
      'TSK-006'
    ]);

    const comingUp = selectMorningComingUpTasks(tasks, TODAY, nowTasks);
    expect(comingUp.map((t) => t.id)).toEqual([
      'TSK-008',
      'TSK-004',
      'TSK-005',
      'TSK-006'
    ]);
  });

  it('splits chase today vs upcoming chases and detects neglected pillars across all 6 tiles', () => {
    const tasks = [
      makeTask('TSK-001', { primaryPillar: 'manotick', dueDate: '2026-01-10' }),
      makeTask('TSK-005', { primaryPillar: 'manotick', dueDate: '2026-01-10' }),
      makeTask('TSK-006', { primaryPillar: 'manotick', dueDate: '2026-01-11' }),
      makeTask('TSK-002', {
        primaryPillar: 'brockville',
        owner: 'waiting_on:Contractor',
        nextChaseDate: '2026-01-10'
      }),
      makeTask('TSK-003', {
        primaryPillar: 'auto',
        owner: 'waiting_on:Dealer',
        nextChaseDate: '2026-01-12'
      }),
      makeTask('TSK-004', { primaryPillar: 'personal', priority: 'P1' }) // undated & outside Now cap 3 -> neglected with suggestion
    ];

    const chases = selectChaseLists(tasks, TODAY);
    expect(chases.chaseTodayTasks.map((t) => t.id)).toEqual(['TSK-002']);
    expect(chases.upcomingChaseSummary).toEqual([
      { taskId: 'TSK-003', delegateName: 'Dealer', nextChaseDate: '2026-01-12' }
    ]);

    const grid = buildPillarActivityGrid(tasks, TODAY);
    expect(grid.map((t) => t.pillar)).toEqual([...COCKPIT_PILLARS]);

    const manotick = grid.find((t) => t.pillar === 'manotick');
    const brockville = grid.find((t) => t.pillar === 'brockville');
    const auto = grid.find((t) => t.pillar === 'auto');
    const personal = grid.find((t) => t.pillar === 'personal');
    const relocation = grid.find((t) => t.pillar === 'relocation');

    expect(manotick?.isNeglected).toBe(false);
    expect(manotick?.statusLine).toBe('You are working on it now.');

    expect(brockville?.isNeglected).toBe(false);
    expect(brockville?.statusLine).toBe('Chasing Contractor today.');

    expect(auto?.isNeglected).toBe(true);
    expect(auto?.statusLine).toBe('Nothing due soon. Next step: Task TSK-003');

    expect(personal?.isNeglected).toBe(true);
    expect(personal?.suggestedNextTaskId).toBe('TSK-004');
    expect(personal?.statusLine).toBe('Nothing due soon. Next step: Task TSK-004');

    expect(relocation?.isNeglected).toBe(true);
    expect(relocation?.statusLine).toBe('Nothing due soon. No open backlog tasks.');
  });

  it('orders Do these first by priority (P1 first), then overdue status, then earliest due date, excluding waiting_on', () => {
    const tasks = [
      makeTask('TSK-001', { priority: 'P2', dueDate: '2026-01-05' }), // P2 overdue
      makeTask('TSK-002', { priority: 'P1', dueDate: '2026-01-12' }), // P1 upcoming
      makeTask('TSK-003', { priority: 'P1', dueDate: '2026-01-08' }), // P1 overdue
      makeTask('TSK-004', { priority: 'P1', owner: 'waiting_on:Lawyer', dueDate: '2026-01-07' }), // P1 overdue waiting_on -> excluded
      makeTask('TSK-005', { priority: 'P1' }), // P1 undated
      makeTask('TSK-006', { priority: 'P3', dueDate: '2026-01-04' }), // P3 overdue
      makeTask('TSK-007', { priority: 'P1', dueDate: '2026-01-10' }), // P1 today
      makeTask('TSK-008', { priority: 'P2', dueDate: '2026-01-11' }) // P2 upcoming
    ];

    const doFirst = selectDoTheseFirstTasks(tasks, TODAY);
    expect(doFirst.map((t) => t.id)).toEqual([
      'TSK-003', // P1 overdue
      'TSK-007', // P1 today
      'TSK-002', // P1 upcoming
      'TSK-005', // P1 undated
      'TSK-001'  // P2 overdue
    ]);
    expect(doFirst.some((t) => t.id === 'TSK-004')).toBe(false);
  });
});
