import {
  computeDefaultNextChaseDate,
  deduplicateSourceNotebooks,
  parseCalendarDate,
  parseIsoDateTime,
  parsePillar,
  type CalendarDate,
  type IsoDateTimeString,
  type Pillar,
  type SourceNotebook
} from '../shared/index.js';
import { completeTask } from './lifecycle.js';
import { resolveMergeTarget } from './merge.js';
import { isDelegatedOwner, parseTaskOwner } from './owner.js';
import { createTask, parseTaskId, parseTaskPriority } from './task.js';
import {
  TASK_TITLE_MAX_LENGTH,
  type LockableTaskField,
  type Task,
  type TaskId,
  type TaskPriority
} from './types.js';

export interface TaskAddDelta {
  readonly action: 'ADD';
  readonly title: string;
  readonly details?: string;
  readonly subtopic?: string;
  readonly priority: TaskPriority;
  readonly primaryPillar: Pillar;
  readonly owner: string;
  readonly dueDate?: CalendarDate;
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly deduplicationKey?: string;
}

export interface TaskUpdateDelta {
  readonly action: 'UPDATE';
  readonly matchedTaskId: TaskId;
  readonly title?: string;
  readonly details?: string;
  readonly subtopic?: string;
  readonly priority?: TaskPriority;
  readonly primaryPillar?: Pillar;
  readonly owner?: string;
  readonly dueDate?: CalendarDate;
  readonly sourceNotebooks?: readonly SourceNotebook[];
}

export interface TaskMarkDoneDelta {
  readonly action: 'MARK_DONE';
  readonly matchedTaskId: TaskId;
  readonly reason?: string;
}

export interface TaskNoChangeDelta {
  readonly action: 'NO_CHANGE';
  readonly matchedTaskId: TaskId;
}

export type TaskSyncDelta =
  | TaskAddDelta
  | TaskUpdateDelta
  | TaskMarkDoneDelta
  | TaskNoChangeDelta;

export interface ReduceTaskDeltaOptions {
  readonly syncedAt: IsoDateTimeString;
  readonly allocateTaskId: () => TaskId;
  readonly timeZone?: string;
}

export interface ReduceTaskDeltaResult {
  readonly task: Task | null;
  readonly outcome:
    | 'added'
    | 'deduplicated'
    | 'updated'
    | 'marked_done'
    | 'ignored_inactive'
    | 'no_change';
  readonly strippedLockedFields: readonly LockableTaskField[];
}

function findByDeduplicationKey(
  tasksById: ReadonlyMap<TaskId, Task>,
  deduplicationKey: string
): Task | undefined {
  const normalized = deduplicationKey.trim();
  if (normalized.length === 0) {
    return undefined;
  }
  for (const task of tasksById.values()) {
    if (task.deduplicationKey === normalized) {
      return task;
    }
  }
  return undefined;
}

function isTerminalNonResurrectable(task: Task): boolean {
  return task.status === 'done' || task.status === 'dismissed' || task.status === 'merged';
}

export function reduceTaskSyncDelta(
  tasksById: ReadonlyMap<TaskId, Task>,
  delta: TaskSyncDelta,
  options: ReduceTaskDeltaOptions
): ReduceTaskDeltaResult {
  const syncedAt = parseIsoDateTime(options.syncedAt, 'syncedAt');

  switch (delta.action) {
    case 'ADD': {
      if (delta.deduplicationKey !== undefined) {
        const existing = findByDeduplicationKey(tasksById, delta.deduplicationKey);
        if (existing !== undefined) {
          const resolved = resolveMergeTarget(existing.id, tasksById);
          if (isTerminalNonResurrectable(resolved)) {
            return Object.freeze({
              task: null,
              outcome: 'ignored_inactive',
              strippedLockedFields: Object.freeze([])
            });
          }

          const updated = Object.freeze({
            ...resolved,
            sourceNotebooks: deduplicateSourceNotebooks([
              ...resolved.sourceNotebooks,
              ...delta.sourceNotebooks
            ]),
            lastSyncedAt: syncedAt
          });

          return Object.freeze({
            task: updated,
            outcome: 'deduplicated',
            strippedLockedFields: Object.freeze([])
          });
        }
      }

      const newTask = createTask(
        {
          id: options.allocateTaskId(),
          title: delta.title,
          details: delta.details,
          subtopic: delta.subtopic,
          priority: delta.priority,
          primaryPillar: delta.primaryPillar,
          owner: delta.owner,
          status: 'open',
          dueDate: delta.dueDate,
          sourceNotebooks: delta.sourceNotebooks,
          needsReview: true,
          lastSyncedAt: syncedAt,
          deduplicationKey: delta.deduplicationKey
        },
        {
          delegatedAt: syncedAt,
          timeZone: options.timeZone
        }
      );

      return Object.freeze({
        task: newTask,
        outcome: 'added',
        strippedLockedFields: Object.freeze([])
      });
    }

    case 'UPDATE': {
      const target = resolveMergeTarget(
        parseTaskId(delta.matchedTaskId, 'matchedTaskId'),
        tasksById
      );

      if (isTerminalNonResurrectable(target)) {
        return Object.freeze({
          task: null,
          outcome: 'ignored_inactive',
          strippedLockedFields: Object.freeze([])
        });
      }

      const locked = new Set<LockableTaskField>(target.lockedFields);
      const stripped: LockableTaskField[] = [];

      let title = target.title;
      if (delta.title !== undefined) {
        if (locked.has('title')) {
          stripped.push('title');
        } else {
          const trimmed = delta.title.trim();
          if (trimmed.length > 0 && trimmed.length <= TASK_TITLE_MAX_LENGTH) {
            title = trimmed;
          }
        }
      }

      let details = target.details;
      if (delta.details !== undefined) {
        if (locked.has('details')) {
          stripped.push('details');
        } else {
          const trimmed = delta.details.trim();
          details = trimmed.length > 0 ? trimmed : undefined;
        }
      }

      let subtopic = target.subtopic;
      if (delta.subtopic !== undefined) {
        if (locked.has('subtopic')) {
          stripped.push('subtopic');
        } else {
          const trimmed = delta.subtopic.trim();
          subtopic = trimmed.length > 0 ? trimmed : undefined;
        }
      }

      let priority = target.priority;
      if (delta.priority !== undefined) {
        if (locked.has('priority')) {
          stripped.push('priority');
        } else {
          priority = parseTaskPriority(delta.priority);
        }
      }

      let primaryPillar = target.primaryPillar;
      if (delta.primaryPillar !== undefined) {
        if (locked.has('primaryPillar')) {
          stripped.push('primaryPillar');
        } else {
          primaryPillar = parsePillar(delta.primaryPillar, 'primaryPillar');
        }
      }

      let owner = target.owner;
      let nextChaseDate = target.nextChaseDate;
      if (delta.owner !== undefined) {
        if (locked.has('owner')) {
          stripped.push('owner');
        } else {
          const parsedOwner = parseTaskOwner(delta.owner);
          if (parsedOwner !== target.owner) {
            owner = parsedOwner;
            if (!isDelegatedOwner(owner)) {
              nextChaseDate = undefined;
            } else if (nextChaseDate === undefined && options.timeZone !== undefined) {
              nextChaseDate = computeDefaultNextChaseDate(syncedAt, options.timeZone, 2);
            }
          }
        }
      }

      let dueDate = target.dueDate;
      if (delta.dueDate !== undefined) {
        if (locked.has('dueDate')) {
          stripped.push('dueDate');
        } else {
          dueDate = parseCalendarDate(delta.dueDate, 'dueDate');
        }
      }

      const sourceNotebooks =
        delta.sourceNotebooks && delta.sourceNotebooks.length > 0
          ? deduplicateSourceNotebooks([...target.sourceNotebooks, ...delta.sourceNotebooks])
          : target.sourceNotebooks;

      const updated = Object.freeze({
        ...target,
        title,
        details,
        subtopic,
        priority,
        primaryPillar,
        owner,
        dueDate,
        nextChaseDate,
        sourceNotebooks,
        lastSyncedAt: syncedAt
      });

      return Object.freeze({
        task: updated,
        outcome: 'updated',
        strippedLockedFields: Object.freeze(stripped)
      });
    }

    case 'MARK_DONE': {
      const target = resolveMergeTarget(
        parseTaskId(delta.matchedTaskId, 'matchedTaskId'),
        tasksById
      );

      if (isTerminalNonResurrectable(target)) {
        return Object.freeze({
          task: null,
          outcome: 'ignored_inactive',
          strippedLockedFields: Object.freeze([])
        });
      }

      const completed = completeTask(target, {
        completedAt: syncedAt,
        source: 'sync'
      });

      const updated = Object.freeze({
        ...completed,
        lastSyncedAt: syncedAt
      });

      return Object.freeze({
        task: updated,
        outcome: 'marked_done',
        strippedLockedFields: Object.freeze([])
      });
    }

    case 'NO_CHANGE': {
      resolveMergeTarget(parseTaskId(delta.matchedTaskId, 'matchedTaskId'), tasksById);
      return Object.freeze({
        task: null,
        outcome: 'no_change',
        strippedLockedFields: Object.freeze([])
      });
    }
  }
}
