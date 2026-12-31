import {
  reduceTaskSyncDelta,
  type IsoDateTimeString,
  type LockableTaskField,
  type ReduceTaskDeltaResult,
  type Task,
  type TaskId,
  type TaskSyncDelta
} from '@cockpit/domain';
import type { ITaskRepository } from './ports.js';

export interface ApplyTaskSyncDeltasInput {
  readonly deltas: readonly TaskSyncDelta[];
  readonly syncedAt: IsoDateTimeString;
  readonly timeZone?: string;
}

export interface ApplyTaskSyncDeltasResult {
  readonly savedTasks: readonly Task[];
  readonly outcomes: readonly ReduceTaskDeltaResult['outcome'][];
  readonly strippedLockedFieldsByTaskId: Readonly<
    Record<TaskId, readonly LockableTaskField[]>
  >;
}

export class ApplyTaskSyncDeltasUseCase {
  constructor(private readonly taskRepository: ITaskRepository) {}

  async execute(input: ApplyTaskSyncDeltasInput): Promise<ApplyTaskSyncDeltasResult> {
    const existingTasks = await this.taskRepository.findAll();
    const tasksById = new Map<TaskId, Task>(existingTasks.map((t) => [t.id, t]));
    const modifiedIds = new Set<TaskId>();
    const outcomes: ReduceTaskDeltaResult['outcome'][] = [];
    const strippedMap: Record<TaskId, readonly LockableTaskField[]> = {};

    for (const delta of input.deltas) {
      let preallocatedId: TaskId | undefined;
      if (delta.action === 'ADD') {
        const hasMatch =
          delta.deduplicationKey !== undefined &&
          Array.from(tasksById.values()).some(
            (t) => t.deduplicationKey === delta.deduplicationKey?.trim()
          );
        if (!hasMatch) {
          preallocatedId = await this.taskRepository.nextId();
        }
      }

      const result = reduceTaskSyncDelta(tasksById, delta, {
        syncedAt: input.syncedAt,
        timeZone: input.timeZone,
        allocateTaskId: () => {
          if (preallocatedId === undefined) {
            throw new Error('Unexpected task ID allocation request.');
          }
          return preallocatedId;
        }
      });

      outcomes.push(result.outcome);
      if (result.task !== null) {
        tasksById.set(result.task.id, result.task);
        modifiedIds.add(result.task.id);
        if (result.strippedLockedFields.length > 0) {
          const existing = strippedMap[result.task.id] ?? [];
          const merged = Array.from(
            new Set([...existing, ...result.strippedLockedFields])
          );
          strippedMap[result.task.id] = Object.freeze(merged);
        }
      }
    }

    const savedTasks = Array.from(modifiedIds).map((id) => tasksById.get(id) as Task);
    if (savedTasks.length > 0) {
      await this.taskRepository.saveMany(savedTasks);
    }

    return Object.freeze({
      savedTasks: Object.freeze(savedTasks),
      outcomes: Object.freeze(outcomes),
      strippedLockedFieldsByTaskId: Object.freeze(strippedMap)
    });
  }
}
