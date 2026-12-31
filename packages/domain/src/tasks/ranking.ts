import {
  addCalendarDays,
  COCKPIT_PILLARS,
  parseCalendarDate,
  type CalendarDate,
  type Pillar
} from '../shared/index.js';
import { extractDelegateName, isDelegatedOwner } from './owner.js';
import type { Task, TaskId, TaskPriority } from './types.js';

export const MORNING_NOW_CAP = 3;
export const DO_THESE_FIRST_CAP = 5;
export const UPCOMING_WINDOW_DAYS = 14;

const PRIORITY_RANK: Readonly<Record<TaskPriority, number>> = {
  P1: 0,
  P2: 1,
  P3: 2
};

export interface UpcomingChaseItem {
  readonly taskId: TaskId;
  readonly delegateName: string;
  readonly nextChaseDate: CalendarDate;
}

export interface ChaseListsResult {
  readonly chaseTodayTasks: readonly Task[];
  readonly upcomingChaseSummary: readonly UpcomingChaseItem[];
}

export interface PillarActivityTile {
  readonly pillar: Pillar;
  readonly statusLine: string;
  readonly isNeglected: boolean;
  readonly suggestedNextTaskId?: TaskId;
  readonly suggestedNextTaskTitle?: string;
}

export function compareTasksByUrgency(
  a: Task,
  b: Task,
  todayLocal: CalendarDate
): number {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const aOverdue = a.dueDate !== undefined && a.dueDate < validToday;
  const bOverdue = b.dueDate !== undefined && b.dueDate < validToday;

  if (aOverdue !== bOverdue) {
    return aOverdue ? -1 : 1;
  }

  if (a.dueDate !== undefined && b.dueDate !== undefined) {
    if (a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
  } else if (a.dueDate !== undefined || b.dueDate !== undefined) {
    return a.dueDate !== undefined ? -1 : 1;
  }

  const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priorityDiff !== 0) {
    return priorityDiff;
  }

  return a.id.localeCompare(b.id);
}

export function compareTasksByPriorityThenUrgency(
  a: Task,
  b: Task,
  todayLocal: CalendarDate
): number {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priorityDiff !== 0) {
    return priorityDiff;
  }

  const aOverdue = a.dueDate !== undefined && a.dueDate < validToday;
  const bOverdue = b.dueDate !== undefined && b.dueDate < validToday;
  if (aOverdue !== bOverdue) {
    return aOverdue ? -1 : 1;
  }

  if (a.dueDate !== undefined && b.dueDate !== undefined) {
    if (a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
  } else if (a.dueDate !== undefined || b.dueDate !== undefined) {
    return a.dueDate !== undefined ? -1 : 1;
  }

  return a.id.localeCompare(b.id);
}

export function selectMorningNowTasks(
  tasks: readonly Task[],
  todayLocal: CalendarDate,
  cap = MORNING_NOW_CAP
): readonly Task[] {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const eligible = tasks.filter(
    (task) => task.status === 'open' && task.owner === 'me'
  );

  return Object.freeze(
    [...eligible]
      .sort((a, b) => compareTasksByUrgency(a, b, validToday))
      .slice(0, cap)
  );
}

export function selectDoTheseFirstTasks(
  tasks: readonly Task[],
  todayLocal: CalendarDate,
  cap = DO_THESE_FIRST_CAP
): readonly Task[] {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const eligible = tasks.filter(
    (task) => task.status === 'open' && task.owner === 'me'
  );

  return Object.freeze(
    [...eligible]
      .sort((a, b) => compareTasksByPriorityThenUrgency(a, b, validToday))
      .slice(0, cap)
  );
}

export function selectDueWithin14Days(
  tasks: readonly Task[],
  todayLocal: CalendarDate,
  windowDays = UPCOMING_WINDOW_DAYS
): readonly Task[] {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const horizonDate = addCalendarDays(validToday, windowDays);

  const eligible = tasks.filter(
    (task) =>
      task.status === 'open' &&
      task.dueDate !== undefined &&
      task.dueDate <= horizonDate
  );

  return Object.freeze(
    [...eligible].sort((a, b) => compareTasksByUrgency(a, b, validToday))
  );
}

export function selectMorningComingUpTasks(
  tasks: readonly Task[],
  todayLocal: CalendarDate,
  nowTasks: readonly Task[],
  windowDays = UPCOMING_WINDOW_DAYS
): readonly Task[] {
  const nowIds = new Set<TaskId>(nowTasks.map((t) => t.id));
  const withinWindow = selectDueWithin14Days(tasks, todayLocal, windowDays);
  return Object.freeze(withinWindow.filter((task) => !nowIds.has(task.id)));
}

export function selectChaseLists(
  tasks: readonly Task[],
  todayLocal: CalendarDate
): ChaseListsResult {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');

  const delegatedOpen = tasks.filter(
    (task) =>
      task.status === 'open' &&
      isDelegatedOwner(task.owner) &&
      task.nextChaseDate !== undefined
  );

  const chaseTodayTasks = [...delegatedOpen]
    .filter((task) => task.nextChaseDate !== undefined && task.nextChaseDate <= validToday)
    .sort((a, b) => {
      const dateCmp = (a.nextChaseDate ?? '').localeCompare(b.nextChaseDate ?? '');
      if (dateCmp !== 0) {
        return dateCmp;
      }
      return compareTasksByUrgency(a, b, validToday);
    });

  const upcomingChaseSummary = [...delegatedOpen]
    .filter((task) => task.nextChaseDate !== undefined && task.nextChaseDate > validToday)
    .sort((a, b) => {
      const dateCmp = (a.nextChaseDate ?? '').localeCompare(b.nextChaseDate ?? '');
      if (dateCmp !== 0) {
        return dateCmp;
      }
      return a.id.localeCompare(b.id);
    })
    .map((task) =>
      Object.freeze({
        taskId: task.id,
        delegateName: extractDelegateName(task.owner) ?? 'Delegate',
        nextChaseDate: task.nextChaseDate as CalendarDate
      })
    );

  return Object.freeze({
    chaseTodayTasks: Object.freeze(chaseTodayTasks),
    upcomingChaseSummary: Object.freeze(upcomingChaseSummary)
  });
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function formatShortCalendarDate(date: CalendarDate): string {
  const [yStr, mStr, dStr] = date.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAYS[utc.getUTCDay()] ?? '';
  const monthName = MONTHS[month - 1] ?? '';
  return `${weekday} ${day} ${monthName}`;
}

export function buildPillarActivityGrid(
  tasks: readonly Task[],
  todayLocal: CalendarDate
): readonly PillarActivityTile[] {
  const validToday = parseCalendarDate(todayLocal, 'todayLocal');
  const nowTasks = selectMorningNowTasks(tasks, validToday);
  const { chaseTodayTasks } = selectChaseLists(tasks, validToday);
  const due14 = selectDueWithin14Days(tasks, validToday);

  const nowPillars = new Set<Pillar>(nowTasks.map((t) => t.primaryPillar));
  const chaseByPillar = new Map<Pillar, readonly Task[]>();
  for (const task of chaseTodayTasks) {
    const existing = chaseByPillar.get(task.primaryPillar) ?? [];
    chaseByPillar.set(task.primaryPillar, [...existing, task]);
  }
  const due14ByPillar = new Map<Pillar, readonly Task[]>();
  for (const task of due14) {
    const existing = due14ByPillar.get(task.primaryPillar) ?? [];
    due14ByPillar.set(task.primaryPillar, [...existing, task]);
  }

  const activePillars = new Set<Pillar>([
    ...nowPillars,
    ...chaseByPillar.keys(),
    ...due14ByPillar.keys()
  ]);

  const openTasks = tasks.filter((t) => t.status === 'open');

  return Object.freeze(
    COCKPIT_PILLARS.map((pillar) => {
      const pillarOpen = [...openTasks]
        .filter((t) => t.primaryPillar === pillar)
        .sort((a, b) => compareTasksByUrgency(a, b, validToday));
      const isNeglected = !activePillars.has(pillar);
      const suggested = pillarOpen[0];

      let statusLine: string;
      if (nowPillars.has(pillar)) {
        statusLine = 'You are working on it now.';
      } else {
        const chaseTask = chaseByPillar.get(pillar)?.[0];
        if (chaseTask !== undefined) {
          const delegateName = extractDelegateName(chaseTask.owner) ?? 'Delegate';
          statusLine = `Chasing ${delegateName} today.`;
        } else {
          const dueTask = due14ByPillar.get(pillar)?.[0];
          if (dueTask !== undefined && dueTask.dueDate !== undefined) {
            statusLine = `Next deadline is ${formatShortCalendarDate(dueTask.dueDate)}.`;
          } else if (suggested !== undefined) {
            statusLine = `Nothing due soon. Next step: ${suggested.title}`;
          } else {
            statusLine = 'Nothing due soon. No open backlog tasks.';
          }
        }
      }

      return Object.freeze({
        pillar,
        statusLine,
        isNeglected,
        ...(isNeglected && suggested !== undefined
          ? {
              suggestedNextTaskId: suggested.id,
              suggestedNextTaskTitle: suggested.title
            }
          : {})
      });
    })
  );
}
