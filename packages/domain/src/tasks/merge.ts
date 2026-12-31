import {
  deduplicateSourceNotebooks,
  DomainInvariantError,
  DomainValidationError,
  parseIsoDateTime,
  type IsoDateTimeString
} from '../shared/index.js';
import { parseTaskId } from './task.js';
import type { Task, TaskId } from './types.js';

export const DEFAULT_RECENT_DONE_WINDOW_DAYS = 90;

export interface QueryMergeCandidatesOptions {
  readonly now: IsoDateTimeString;
  readonly searchQuery?: string;
  readonly recentDoneWindowDays?: number;
}

export interface MergeDuplicateTaskResult {
  readonly mergedTask: Task;
  readonly targetTask: Task;
}

export interface UnmergeDuplicateTaskResult {
  readonly reopenedTask: Task;
  readonly targetTask: Task;
}

export function queryMergeCandidates(
  sourceTaskId: TaskId,
  tasks: readonly Task[],
  options: QueryMergeCandidatesOptions
): readonly Task[] {
  const validSourceId = parseTaskId(sourceTaskId, 'sourceTaskId');
  const nowMs = Date.parse(parseIsoDateTime(options.now, 'now'));
  const windowDays = options.recentDoneWindowDays ?? DEFAULT_RECENT_DONE_WINDOW_DAYS;
  if (!Number.isInteger(windowDays) || windowDays < 0) {
    throw new DomainValidationError(
      `recentDoneWindowDays must be a non-negative integer, received: ${String(windowDays)}.`
    );
  }
  const cutoffMs = nowMs - windowDays * 86_400_000;
  const query = options.searchQuery?.trim().toLowerCase() ?? '';

  const eligible = tasks.filter((candidate) => {
    if (candidate.id === validSourceId) {
      return false;
    }

    if (candidate.status === 'open') {
      return true;
    }

    if (candidate.status === 'done' && candidate.completedAt !== undefined) {
      return Date.parse(candidate.completedAt) >= cutoffMs;
    }

    return false;
  });

  const filtered =
    query.length === 0
      ? eligible
      : eligible.filter((candidate) => {
          if (
            candidate.id.toLowerCase().includes(query) ||
            candidate.title.toLowerCase().includes(query) ||
            candidate.primaryPillar.toLowerCase().includes(query) ||
            (candidate.subtopic !== undefined &&
              candidate.subtopic.toLowerCase().includes(query))
          ) {
            return true;
          }
          return candidate.aliases.some((alias) => alias.toLowerCase().includes(query));
        });

  return Object.freeze(
    [...filtered].sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'open' ? -1 : 1;
      }
      return a.id.localeCompare(b.id);
    })
  );
}

export function resolveMergeTarget(
  taskId: TaskId,
  tasksById: ReadonlyMap<TaskId, Task>
): Task {
  const validId = parseTaskId(taskId, 'taskId');
  const visited = new Set<TaskId>();
  let current = tasksById.get(validId);

  if (current === undefined) {
    throw new DomainInvariantError(`Task "${validId}" was not found.`);
  }

  while (current.status === 'merged') {
    if (visited.has(current.id)) {
      throw new DomainInvariantError(
        `Cycle detected in task merge chain involving "${current.id}".`
      );
    }
    visited.add(current.id);

    if (current.mergedIntoTaskId === undefined) {
      throw new DomainInvariantError(
        `Merged task "${current.id}" is missing mergedIntoTaskId.`
      );
    }

    const next = tasksById.get(current.mergedIntoTaskId);
    if (next === undefined) {
      throw new DomainInvariantError(
        `Merged task "${current.id}" points to missing target "${current.mergedIntoTaskId}".`
      );
    }
    current = next;
  }

  return current;
}

function appendUniqueAlias(aliases: readonly string[], title: string): readonly string[] {
  const trimmed = title.trim();
  if (trimmed.length === 0 || aliases.includes(trimmed)) {
    return aliases;
  }
  return Object.freeze([...aliases, trimmed]);
}

export function mergeDuplicateTask(
  sourceTask: Task,
  targetTask: Task,
  tasksById?: ReadonlyMap<TaskId, Task>
): MergeDuplicateTaskResult {
  if (sourceTask.id === targetTask.id) {
    throw new DomainInvariantError(`Task "${sourceTask.id}" cannot be merged into itself.`);
  }

  if (sourceTask.status === 'merged') {
    throw new DomainInvariantError(
      `Task "${sourceTask.id}" is already merged into "${String(sourceTask.mergedIntoTaskId)}".`
    );
  }

  if (targetTask.status === 'merged') {
    throw new DomainInvariantError(
      `Cannot merge into task "${targetTask.id}" because it is already merged.`
    );
  }

  if (targetTask.status === 'dismissed') {
    throw new DomainInvariantError(
      `Cannot merge into dismissed task "${targetTask.id}".`
    );
  }

  if (tasksById !== undefined) {
    const resolvedTarget = resolveMergeTarget(targetTask.id, tasksById);
    if (resolvedTarget.id === sourceTask.id) {
      throw new DomainInvariantError(
        `Merging "${sourceTask.id}" into "${targetTask.id}" would create a cycle.`
      );
    }
  }

  const mergedTask: Task = Object.freeze({
    ...sourceTask,
    status: 'merged',
    mergedIntoTaskId: targetTask.id,
    snoozedUntil: undefined,
    completedAt: undefined,
    completionSource: undefined,
    dismissedAt: undefined,
    needsReview: false
  });

  const updatedTarget: Task = Object.freeze({
    ...targetTask,
    aliases: appendUniqueAlias(targetTask.aliases, sourceTask.title),
    sourceNotebooks: deduplicateSourceNotebooks([
      ...targetTask.sourceNotebooks,
      ...sourceTask.sourceNotebooks
    ])
  });

  return Object.freeze({
    mergedTask,
    targetTask: updatedTarget
  });
}

export function unmergeDuplicateTask(
  mergedTask: Task,
  targetTask: Task
): UnmergeDuplicateTaskResult {
  if (mergedTask.status !== 'merged') {
    throw new DomainInvariantError(
      `Cannot unmerge task "${mergedTask.id}" because status is "${mergedTask.status}".`
    );
  }

  if (mergedTask.mergedIntoTaskId !== targetTask.id) {
    throw new DomainInvariantError(
      `Merged task "${mergedTask.id}" points to "${String(mergedTask.mergedIntoTaskId)}", not "${targetTask.id}".`
    );
  }

  const reopenedTask: Task = Object.freeze({
    ...mergedTask,
    status: 'open',
    mergedIntoTaskId: undefined,
    needsReview: false
  });

  const updatedTarget: Task = Object.freeze({
    ...targetTask,
    aliases: Object.freeze(
      targetTask.aliases.filter((alias) => alias !== mergedTask.title)
    )
  });

  return Object.freeze({
    reopenedTask,
    targetTask: updatedTarget
  });
}
