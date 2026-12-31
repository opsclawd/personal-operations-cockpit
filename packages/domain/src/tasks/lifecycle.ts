import {
  addCalendarDays,
  assertValidIanaTimeZone,
  computeDefaultNextChaseDate,
  DomainInvariantError,
  DomainValidationError,
  parseCalendarDate,
  parseIsoDateTime,
  parseLocalTime,
  parsePillar,
  resolveLocalTimeInTimeZone,
  toCalendarDateInTimeZone,
  type CalendarDate,
  type IsoDateTimeString,
  type Pillar
} from '../shared/index.js';
import { isDelegatedOwner, parseTaskOwner } from './owner.js';
import { parseTaskPriority } from './task.js';
import {
  LOCKABLE_TASK_FIELDS,
  TASK_TITLE_MAX_LENGTH,
  type LockableTaskField,
  type Task,
  type TaskCompletionSource,
  type TaskPriority
} from './types.js';

export const DEFAULT_OPERATOR_TIME_ZONE = 'America/Toronto';
export const DEFAULT_SNOOZE_WAKE_TIME = '07:00';

export type SnoozePreset = 'tomorrow' | 'next_week' | 'morning_not_now';

export type SnoozeTarget =
  | { readonly kind: 'preset'; readonly preset: SnoozePreset }
  | { readonly kind: 'custom_date'; readonly wakeDate: CalendarDate }
  | { readonly kind: 'explicit_iso'; readonly snoozedUntil: IsoDateTimeString };

export interface SnoozeTaskWarning {
  readonly code: 'SNOOZE_PAST_DUE_DATE';
  readonly wakeDate: CalendarDate;
  readonly dueDate: CalendarDate;
  readonly message: string;
}

export interface SnoozeTaskInput {
  readonly target: SnoozeTarget;
  readonly now: IsoDateTimeString;
  readonly timeZone?: string;
  readonly wakeTime?: string;
}

export interface SnoozeTaskResult {
  readonly task: Task;
  readonly warnings: readonly SnoozeTaskWarning[];
}

export interface CompleteTaskInput {
  readonly completedAt: IsoDateTimeString;
  readonly source: TaskCompletionSource;
}

export interface EditTaskFieldsPatch {
  readonly title?: string;
  readonly details?: string | null;
  readonly subtopic?: string | null;
  readonly priority?: TaskPriority;
  readonly primaryPillar?: Pillar;
  readonly owner?: string;
  readonly dueDate?: CalendarDate | null;
  readonly nextChaseDate?: CalendarDate | null;
}

export interface EditTaskFieldsOptions {
  readonly editedAt?: IsoDateTimeString;
  readonly timeZone?: string;
}

const LOCKABLE_TASK_FIELD_SET = new Set<string>(LOCKABLE_TASK_FIELDS);

export function formatTaskCompletionOrigin(
  source: TaskCompletionSource
): 'Done by you' | 'Closed by sync' {
  return source === 'manual' ? 'Done by you' : 'Closed by sync';
}

export function computeSnoozeWakeUp(input: SnoozeTaskInput): {
  readonly snoozedUntil: IsoDateTimeString;
  readonly wakeLocalDate: CalendarDate;
} {
  const nowIso = parseIsoDateTime(input.now, 'now');
  const timeZone = assertValidIanaTimeZone(input.timeZone ?? DEFAULT_OPERATOR_TIME_ZONE);
  const wakeTime = parseLocalTime(input.wakeTime ?? DEFAULT_SNOOZE_WAKE_TIME, 'wakeTime');
  const todayLocal = toCalendarDateInTimeZone(nowIso, timeZone);

  let snoozedUntil: IsoDateTimeString;
  let wakeLocalDate: CalendarDate;

  switch (input.target.kind) {
    case 'preset': {
      const daysOffset = input.target.preset === 'next_week' ? 7 : 1;
      wakeLocalDate = addCalendarDays(todayLocal, daysOffset);
      snoozedUntil = resolveLocalTimeInTimeZone(wakeLocalDate, wakeTime, timeZone);
      break;
    }
    case 'custom_date': {
      wakeLocalDate = parseCalendarDate(input.target.wakeDate, 'wakeDate');
      snoozedUntil = resolveLocalTimeInTimeZone(wakeLocalDate, wakeTime, timeZone);
      break;
    }
    case 'explicit_iso': {
      snoozedUntil = parseIsoDateTime(input.target.snoozedUntil, 'snoozedUntil');
      wakeLocalDate = toCalendarDateInTimeZone(snoozedUntil, timeZone);
      break;
    }
  }

  if (Date.parse(snoozedUntil) <= Date.parse(nowIso)) {
    throw new DomainValidationError(
      `Snooze wake-up timestamp "${snoozedUntil}" must be strictly in the future relative to "${nowIso}".`
    );
  }

  return { snoozedUntil, wakeLocalDate };
}

export function snoozeTask(task: Task, input: SnoozeTaskInput): SnoozeTaskResult {
  if (task.status !== 'open' && task.status !== 'snoozed') {
    throw new DomainInvariantError(
      `Cannot snooze task "${task.id}" with status "${task.status}".`
    );
  }

  const { snoozedUntil, wakeLocalDate } = computeSnoozeWakeUp(input);
  const warnings: SnoozeTaskWarning[] = [];

  if (task.dueDate !== undefined && wakeLocalDate > task.dueDate) {
    warnings.push(
      Object.freeze({
        code: 'SNOOZE_PAST_DUE_DATE',
        wakeDate: wakeLocalDate,
        dueDate: task.dueDate,
        message: `Snooze wake date (${wakeLocalDate}) is past task due date (${task.dueDate}).`
      })
    );
  }

  const updated = Object.freeze({
    ...task,
    status: 'snoozed' as const,
    snoozedUntil,
    completedAt: undefined,
    completionSource: undefined,
    dismissedAt: undefined,
    mergedIntoTaskId: undefined,
    needsReview: false
  });

  return Object.freeze({
    task: updated,
    warnings: Object.freeze(warnings)
  });
}

export function wakeDueSnoozedTask(task: Task, now: IsoDateTimeString): Task {
  const nowIso = parseIsoDateTime(now, 'now');
  if (task.status !== 'snoozed' || task.snoozedUntil === undefined) {
    return task;
  }

  if (Date.parse(nowIso) < Date.parse(task.snoozedUntil)) {
    return task;
  }

  return Object.freeze({
    ...task,
    status: 'open',
    snoozedUntil: undefined
  });
}

export function evaluateSnoozeWakeUps(
  tasks: readonly Task[],
  now: IsoDateTimeString
): {
  readonly tasks: readonly Task[];
  readonly wokenTasks: readonly Task[];
} {
  const nowIso = parseIsoDateTime(now, 'now');
  const nextTasks: Task[] = [];
  const wokenTasks: Task[] = [];

  for (const task of tasks) {
    const evaluated = wakeDueSnoozedTask(task, nowIso);
    nextTasks.push(evaluated);
    if (evaluated !== task) {
      wokenTasks.push(evaluated);
    }
  }

  return Object.freeze({
    tasks: Object.freeze(nextTasks),
    wokenTasks: Object.freeze(wokenTasks)
  });
}

export function completeTask(task: Task, input: CompleteTaskInput): Task {
  if (task.status !== 'open' && task.status !== 'snoozed') {
    throw new DomainInvariantError(
      `Cannot complete task "${task.id}" with status "${task.status}".`
    );
  }

  const completedAt = parseIsoDateTime(input.completedAt, 'completedAt');

  return Object.freeze({
    ...task,
    status: 'done',
    completedAt,
    completionSource: input.source,
    snoozedUntil: undefined,
    dismissedAt: undefined,
    mergedIntoTaskId: undefined,
    needsReview: input.source === 'manual' ? false : task.needsReview
  });
}

export function dismissTask(task: Task, dismissedAt: IsoDateTimeString): Task {
  if (task.status !== 'open' && task.status !== 'snoozed') {
    throw new DomainInvariantError(
      `Cannot dismiss task "${task.id}" with status "${task.status}".`
    );
  }

  const dismissedAtIso = parseIsoDateTime(dismissedAt, 'dismissedAt');

  return Object.freeze({
    ...task,
    status: 'dismissed',
    dismissedAt: dismissedAtIso,
    snoozedUntil: undefined,
    completedAt: undefined,
    completionSource: undefined,
    mergedIntoTaskId: undefined,
    needsReview: false
  });
}

export function reopenTask(task: Task): Task {
  if (task.status === 'merged') {
    throw new DomainInvariantError(
      `Cannot reopen merged task "${task.id}"; use unmergeDuplicateTask instead.`
    );
  }
  if (task.status === 'open') {
    throw new DomainInvariantError(`Task "${task.id}" is already open.`);
  }

  return Object.freeze({
    ...task,
    status: 'open',
    snoozedUntil: undefined,
    completedAt: undefined,
    completionSource: undefined,
    dismissedAt: undefined,
    mergedIntoTaskId: undefined,
    needsReview: false
  });
}

export function acknowledgeTaskNeedsReview(task: Task): Task {
  if (!task.needsReview) {
    return task;
  }
  return Object.freeze({
    ...task,
    needsReview: false
  });
}

function addLockedFields(
  existing: readonly LockableTaskField[],
  added: readonly LockableTaskField[]
): readonly LockableTaskField[] {
  const seen = new Set<LockableTaskField>(existing);
  for (const field of added) {
    seen.add(field);
  }
  return Object.freeze(Array.from(seen));
}

export function editTaskFields(
  task: Task,
  patch: EditTaskFieldsPatch,
  options: EditTaskFieldsOptions = {}
): Task {
  if (task.status === 'merged') {
    throw new DomainInvariantError(
      `Cannot edit fields on merged task "${task.id}".`
    );
  }

  const hasAnyField =
    patch.title !== undefined ||
    patch.details !== undefined ||
    patch.subtopic !== undefined ||
    patch.priority !== undefined ||
    patch.primaryPillar !== undefined ||
    patch.owner !== undefined ||
    patch.dueDate !== undefined ||
    patch.nextChaseDate !== undefined;

  if (!hasAnyField) {
    throw new DomainValidationError('editTaskFields requires at least one field to update.');
  }

  const newlyLocked: LockableTaskField[] = [];
  let title = task.title;
  let details = task.details;
  let subtopic = task.subtopic;
  let priority = task.priority;
  let primaryPillar = task.primaryPillar;
  let owner = task.owner;
  let dueDate = task.dueDate;
  let nextChaseDate = task.nextChaseDate;

  if (patch.title !== undefined) {
    if (typeof patch.title !== 'string') {
      throw new DomainValidationError('Task title must be a string.');
    }
    const trimmed = patch.title.trim();
    if (trimmed.length === 0) {
      throw new DomainValidationError('Task title must be a non-empty string.');
    }
    if (trimmed.length > TASK_TITLE_MAX_LENGTH) {
      throw new DomainValidationError(
        `Task title must be strictly under 120 characters (received ${trimmed.length}).`
      );
    }
    title = trimmed;
    newlyLocked.push('title');
  }

  if (patch.details !== undefined) {
    details =
      patch.details === null || patch.details.trim().length === 0
        ? undefined
        : patch.details.trim();
    newlyLocked.push('details');
  }

  if (patch.subtopic !== undefined) {
    subtopic =
      patch.subtopic === null || patch.subtopic.trim().length === 0
        ? undefined
        : patch.subtopic.trim();
    newlyLocked.push('subtopic');
  }

  if (patch.priority !== undefined) {
    priority = parseTaskPriority(patch.priority);
    newlyLocked.push('priority');
  }

  if (patch.primaryPillar !== undefined) {
    primaryPillar = parsePillar(patch.primaryPillar, 'primaryPillar');
    newlyLocked.push('primaryPillar');
  }

  if (patch.dueDate !== undefined) {
    dueDate =
      patch.dueDate === null ? undefined : parseCalendarDate(patch.dueDate, 'dueDate');
    newlyLocked.push('dueDate');
  }

  if (patch.owner !== undefined) {
    owner = parseTaskOwner(patch.owner);
    newlyLocked.push('owner');
    if (!isDelegatedOwner(owner)) {
      nextChaseDate = undefined;
    } else if (patch.nextChaseDate === undefined && options.timeZone !== undefined) {
      nextChaseDate = computeDefaultNextChaseDate(
        options.editedAt ?? task.lastSyncedAt,
        options.timeZone,
        2
      );
    }
  }

  if (patch.nextChaseDate !== undefined) {
    nextChaseDate =
      patch.nextChaseDate === null
        ? undefined
        : parseCalendarDate(patch.nextChaseDate, 'nextChaseDate');
  }

  return Object.freeze({
    ...task,
    title,
    details,
    subtopic,
    priority,
    primaryPillar,
    owner,
    dueDate,
    nextChaseDate,
    lockedFields: addLockedFields(task.lockedFields, newlyLocked),
    needsReview: false
  });
}

export function unlockTaskFields(
  task: Task,
  fields?: readonly LockableTaskField[]
): Task {
  if (task.status === 'merged') {
    throw new DomainInvariantError(
      `Cannot unlock fields on merged task "${task.id}".`
    );
  }

  if (fields === undefined) {
    return Object.freeze({
      ...task,
      lockedFields: Object.freeze([]),
      needsReview: false
    });
  }

  const toUnlock = new Set<LockableTaskField>();
  for (const field of fields) {
    if (!LOCKABLE_TASK_FIELD_SET.has(field)) {
      throw new DomainValidationError(`Invalid lockable task field: "${String(field)}".`);
    }
    toUnlock.add(field);
  }

  return Object.freeze({
    ...task,
    lockedFields: Object.freeze(
      task.lockedFields.filter((existing) => !toUnlock.has(existing))
    ),
    needsReview: false
  });
}
