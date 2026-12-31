import {
  acknowledgeTaskNeedsReview,
  completeTask,
  DEFAULT_OPERATOR_TIME_ZONE,
  dismissTask,
  DomainInvariantError,
  DomainValidationError,
  editTaskFields,
  evaluateSnoozeWakeUps,
  parseTaskId,
  recordTaskChased,
  reopenTask,
  snoozeTask,
  unlockTaskFields,
  type EditTaskFieldsPatch,
  type IsoDateTimeString,
  type LockableTaskField,
  type SnoozeTarget,
  type SnoozeTaskWarning,
  type Task,
  type TaskId
} from '@cockpit/domain';
import type { ITaskRepository } from './ports.js';
import type {
  ITriageUndoStore,
  TriageUndoAction,
  TriageUndoHandle
} from './undo-store.js';

export interface TaskCommandResult {
  readonly task: Task;
  readonly undoHandle?: TriageUndoHandle;
}

export interface SnoozeTaskCommandResult extends TaskCommandResult {
  readonly warnings: readonly SnoozeTaskWarning[];
}

export interface UndoTaskTriageResult {
  readonly task: Task;
  readonly undoneAction: TriageUndoAction;
}

export class TaskLifecycleCommandHandler {
  constructor(
    private readonly taskRepository: ITaskRepository,
    private readonly undoStore?: ITriageUndoStore
  ) {}

  private async requireTask(taskId: TaskId): Promise<Task> {
    const validId = parseTaskId(taskId, 'taskId');
    const task = await this.taskRepository.findById(validId);
    if (task === null) {
      throw new DomainInvariantError(`Task "${validId}" was not found.`);
    }
    return task;
  }

  private async recordUndoIfEnabled(
    task: Task,
    action: TriageUndoAction,
    now: IsoDateTimeString
  ): Promise<TriageUndoHandle | undefined> {
    if (this.undoStore === undefined) {
      return undefined;
    }
    return this.undoStore.record({
      taskId: task.id,
      action,
      previousTask: task,
      now
    });
  }

  async completeTask(input: {
    readonly taskId: TaskId;
    readonly now: IsoDateTimeString;
  }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = completeTask(existing, {
      completedAt: input.now,
      source: 'manual'
    });
    await this.taskRepository.save(updated);
    const undoHandle = await this.recordUndoIfEnabled(existing, 'complete', input.now);
    return Object.freeze({ task: updated, undoHandle });
  }

  async snoozeTask(input: {
    readonly taskId: TaskId;
    readonly target: SnoozeTarget;
    readonly now: IsoDateTimeString;
    readonly timeZone?: string;
    readonly wakeTime?: string;
  }): Promise<SnoozeTaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const { task: updated, warnings } = snoozeTask(existing, {
      target: input.target,
      now: input.now,
      timeZone: input.timeZone,
      wakeTime: input.wakeTime
    });
    await this.taskRepository.save(updated);
    const undoHandle = await this.recordUndoIfEnabled(existing, 'snooze', input.now);
    return Object.freeze({ task: updated, warnings, undoHandle });
  }

  async dismissTask(input: {
    readonly taskId: TaskId;
    readonly now: IsoDateTimeString;
  }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = dismissTask(existing, input.now);
    await this.taskRepository.save(updated);
    const undoHandle = await this.recordUndoIfEnabled(existing, 'dismiss', input.now);
    return Object.freeze({ task: updated, undoHandle });
  }

  async reopenTask(input: { readonly taskId: TaskId }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = reopenTask(existing);
    await this.taskRepository.save(updated);
    return Object.freeze({ task: updated });
  }

  async recordTaskChased(input: {
    readonly taskId: TaskId;
    readonly chasedAt: IsoDateTimeString;
    readonly timeZone?: string;
    readonly intervalBusinessDays?: number;
  }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = recordTaskChased(
      existing,
      input.chasedAt,
      input.timeZone ?? DEFAULT_OPERATOR_TIME_ZONE,
      input.intervalBusinessDays
    );
    await this.taskRepository.save(updated);
    const undoHandle = await this.recordUndoIfEnabled(existing, 'chased', input.chasedAt);
    return Object.freeze({ task: updated, undoHandle });
  }

  async editTaskFields(input: {
    readonly taskId: TaskId;
    readonly patch: EditTaskFieldsPatch;
    readonly editedAt?: IsoDateTimeString;
    readonly timeZone?: string;
  }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = editTaskFields(existing, input.patch, {
      editedAt: input.editedAt,
      timeZone: input.timeZone
    });
    await this.taskRepository.save(updated);
    return Object.freeze({ task: updated });
  }

  async unlockTaskFields(input: {
    readonly taskId: TaskId;
    readonly fields?: readonly LockableTaskField[];
  }): Promise<TaskCommandResult> {
    const existing = await this.requireTask(input.taskId);
    const updated = unlockTaskFields(existing, input.fields);
    await this.taskRepository.save(updated);
    return Object.freeze({ task: updated });
  }

  async acknowledgeNeedsReview(input: {
    readonly taskIds: readonly TaskId[];
  }): Promise<readonly Task[]> {
    if (input.taskIds.length === 0) {
      throw new DomainValidationError('acknowledgeNeedsReview requires at least one taskId.');
    }

    const updatedTasks: Task[] = [];
    for (const rawId of input.taskIds) {
      const existing = await this.requireTask(rawId);
      const updated = acknowledgeTaskNeedsReview(existing);
      if (updated !== existing) {
        updatedTasks.push(updated);
      }
    }

    if (updatedTasks.length > 0) {
      await this.taskRepository.saveMany(updatedTasks);
    }

    return Object.freeze(updatedTasks);
  }

  async undoTriage(input: {
    readonly token: string;
    readonly now: IsoDateTimeString;
  }): Promise<UndoTaskTriageResult> {
    if (this.undoStore === undefined) {
      throw new DomainInvariantError('Triage undo store is not configured.');
    }
    const record = await this.undoStore.consume(input.token, input.now);
    await this.taskRepository.save(record.previousTask);
    return Object.freeze({
      task: record.previousTask,
      undoneAction: record.action
    });
  }

  async wakeDueSnoozedTasks(input: {
    readonly now: IsoDateTimeString;
  }): Promise<readonly Task[]> {
    const snoozed = await this.taskRepository.findAll({ statuses: ['snoozed'] });
    const { wokenTasks } = evaluateSnoozeWakeUps(snoozed, input.now);
    if (wokenTasks.length > 0) {
      await this.taskRepository.saveMany(wokenTasks);
    }
    return wokenTasks;
  }
}
