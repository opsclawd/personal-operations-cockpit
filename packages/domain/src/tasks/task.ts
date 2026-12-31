import {
  computeDefaultNextChaseDate,
  deduplicateSourceNotebooks,
  DomainInvariantError,
  DomainValidationError,
  parseCalendarDate,
  parseIsoDateTime,
  parsePillar
} from '../shared/index.js';
import { isDelegatedOwner, parseTaskOwner } from './owner.js';
import {
  LOCKABLE_TASK_FIELDS,
  TASK_COMPLETION_SOURCES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  type CreateTaskInput,
  type CreateTaskOptions,
  type LockableTaskField,
  type Task,
  type TaskCompletionSource,
  type TaskId,
  type TaskPriority,
  type TaskStatus
} from './types.js';

const TASK_ID_REGEX = /^TSK-\d{3,}$/;
const PRIORITY_SET = new Set<string>(TASK_PRIORITIES);
const STATUS_SET = new Set<string>(TASK_STATUSES);
const COMPLETION_SOURCE_SET = new Set<string>(TASK_COMPLETION_SOURCES);
const LOCKABLE_FIELD_SET = new Set<string>(LOCKABLE_TASK_FIELDS);

export function parseTaskId(value: unknown, fieldName = 'taskId'): TaskId {
  if (typeof value !== 'string' || !TASK_ID_REGEX.test(value.trim())) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: "${String(value)}". Expected format TSK-NNN (at least 3 digits).`
    );
  }
  return value.trim();
}

export function parseTaskPriority(value: unknown): TaskPriority {
  if (typeof value !== 'string' || !PRIORITY_SET.has(value)) {
    throw new DomainValidationError(
      `Invalid task priority: "${String(value)}". Expected one of: ${TASK_PRIORITIES.join(', ')}.`
    );
  }
  return value as TaskPriority;
}

export function parseTaskStatus(value: unknown): TaskStatus {
  if (typeof value !== 'string' || !STATUS_SET.has(value)) {
    throw new DomainValidationError(
      `Invalid task status: "${String(value)}". Expected one of: ${TASK_STATUSES.join(', ')}.`
    );
  }
  return value as TaskStatus;
}

function normalizeOptionalText(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeAliases(aliases: readonly string[] | undefined): readonly string[] {
  if (!aliases) {
    return Object.freeze([]);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const alias of aliases) {
    const trimmed = alias.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return Object.freeze(result);
}

function normalizeLockedFields(
  fields: readonly LockableTaskField[] | undefined
): readonly LockableTaskField[] {
  if (!fields) {
    return Object.freeze([]);
  }
  const seen = new Set<LockableTaskField>();
  for (const field of fields) {
    if (!LOCKABLE_FIELD_SET.has(field)) {
      throw new DomainValidationError(`Invalid lockable task field: "${String(field)}".`);
    }
    seen.add(field);
  }
  return Object.freeze(Array.from(seen));
}

export function createTask(
  input: CreateTaskInput,
  options: CreateTaskOptions = {}
): Task {
  if ('pinned' in (input as unknown as Record<string, unknown>)) {
    throw new DomainValidationError(
      'Task pinning is not supported in v1; "pinned" must not be set on Task.'
    );
  }

  const id = parseTaskId(input.id, 'id');

  if (typeof input.title !== 'string') {
    throw new DomainValidationError('Task title must be a string.');
  }
  const title = input.title.trim();
  if (title.length === 0) {
    throw new DomainValidationError('Task title must be a non-empty string.');
  }
  if (title.length > TASK_TITLE_MAX_LENGTH) {
    throw new DomainValidationError(
      `Task title must be strictly under 120 characters (received ${title.length}).`
    );
  }

  const priority = parseTaskPriority(input.priority);
  const primaryPillar = parsePillar(input.primaryPillar, 'primaryPillar');
  const owner = parseTaskOwner(input.owner);
  const status = input.status === undefined ? 'open' : parseTaskStatus(input.status);
  const lastSyncedAt = parseIsoDateTime(input.lastSyncedAt, 'lastSyncedAt');
  const sourceNotebooks = deduplicateSourceNotebooks(input.sourceNotebooks);

  const dueDate =
    input.dueDate === undefined ? undefined : parseCalendarDate(input.dueDate, 'dueDate');
  const snoozedUntil =
    input.snoozedUntil === undefined
      ? undefined
      : parseIsoDateTime(input.snoozedUntil, 'snoozedUntil');
  const completedAt =
    input.completedAt === undefined
      ? undefined
      : parseIsoDateTime(input.completedAt, 'completedAt');
  const dismissedAt =
    input.dismissedAt === undefined
      ? undefined
      : parseIsoDateTime(input.dismissedAt, 'dismissedAt');
  const lastChasedAt =
    input.lastChasedAt === undefined
      ? undefined
      : parseIsoDateTime(input.lastChasedAt, 'lastChasedAt');

  let completionSource: TaskCompletionSource | undefined;
  if (input.completionSource !== undefined) {
    if (!COMPLETION_SOURCE_SET.has(input.completionSource)) {
      throw new DomainValidationError(
        `Invalid completionSource: "${String(input.completionSource)}".`
      );
    }
    completionSource = input.completionSource;
  }

  const mergedIntoTaskId =
    input.mergedIntoTaskId === undefined
      ? undefined
      : parseTaskId(input.mergedIntoTaskId, 'mergedIntoTaskId');

  if (status === 'snoozed' && snoozedUntil === undefined) {
    throw new DomainInvariantError('Snoozed tasks must specify snoozedUntil.');
  }

  if (status === 'merged') {
    if (mergedIntoTaskId === undefined) {
      throw new DomainInvariantError('Merged tasks must specify mergedIntoTaskId.');
    }
    if (mergedIntoTaskId === id) {
      throw new DomainInvariantError(`Task "${id}" cannot be merged into itself.`);
    }
  } else if (mergedIntoTaskId !== undefined) {
    throw new DomainInvariantError(
      'mergedIntoTaskId may only be set when task status is "merged".'
    );
  }

  let nextChaseDate =
    input.nextChaseDate === undefined
      ? undefined
      : parseCalendarDate(input.nextChaseDate, 'nextChaseDate');

  if (isDelegatedOwner(owner) && nextChaseDate === undefined && options.timeZone !== undefined) {
    nextChaseDate = computeDefaultNextChaseDate(
      options.delegatedAt ?? lastSyncedAt,
      options.timeZone,
      2
    );
  }

  return Object.freeze({
    id,
    title,
    details: normalizeOptionalText(input.details),
    subtopic: normalizeOptionalText(input.subtopic),
    priority,
    primaryPillar,
    owner,
    status,
    dueDate,
    snoozedUntil,
    completedAt,
    completionSource,
    dismissedAt,
    mergedIntoTaskId,
    aliases: normalizeAliases(input.aliases),
    lockedFields: normalizeLockedFields(input.lockedFields),
    sourceNotebooks,
    needsReview: input.needsReview ?? false,
    lastSyncedAt,
    nextChaseDate,
    lastChasedAt,
    deduplicationKey: normalizeOptionalText(input.deduplicationKey)
  });
}

export function delegateTask(
  task: Task,
  delegateNameOrOwner: string,
  delegatedAt: Date | string,
  timeZone: string,
  explicitNextChaseDate?: string
): Task {
  const trimmed = delegateNameOrOwner.trim();
  const rawOwner = trimmed.startsWith('waiting_on:') ? trimmed : `waiting_on:${trimmed}`;
  const owner = parseTaskOwner(rawOwner);
  const nextChaseDate =
    explicitNextChaseDate !== undefined
      ? parseCalendarDate(explicitNextChaseDate, 'nextChaseDate')
      : computeDefaultNextChaseDate(delegatedAt, timeZone, 2);

  return Object.freeze({
    ...task,
    owner,
    nextChaseDate
  });
}

export function recordTaskChased(
  task: Task,
  chasedAt: string,
  timeZone: string,
  intervalBusinessDays = 2
): Task {
  if (task.status === 'done' || task.status === 'dismissed' || task.status === 'merged') {
    throw new DomainInvariantError(
      `Cannot record chase on task "${task.id}" with terminal status "${task.status}".`
    );
  }
  if (!isDelegatedOwner(task.owner)) {
    throw new DomainInvariantError(
      `Cannot record chase on task "${task.id}" because owner is "${task.owner}".`
    );
  }
  const validatedChasedAt = parseIsoDateTime(chasedAt, 'chasedAt');
  const nextChaseDate = computeDefaultNextChaseDate(
    validatedChasedAt,
    timeZone,
    intervalBusinessDays
  );

  return Object.freeze({
    ...task,
    lastChasedAt: validatedChasedAt,
    nextChaseDate,
    needsReview: false
  });
}

export function assignTaskToMe(task: Task): Task {
  return Object.freeze({
    ...task,
    owner: 'me',
    nextChaseDate: undefined
  });
}
