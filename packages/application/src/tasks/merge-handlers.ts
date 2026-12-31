import {
  DomainInvariantError,
  mergeDuplicateTask,
  parseTaskId,
  queryMergeCandidates,
  unmergeDuplicateTask,
  type IsoDateTimeString,
  type Task,
  type TaskId
} from '@cockpit/domain';
import type { ITaskRepository } from './ports.js';

export class TaskMergeHandler {
  constructor(private readonly taskRepository: ITaskRepository) {}

  async searchMergeCandidates(input: {
    readonly sourceTaskId: TaskId;
    readonly now: IsoDateTimeString;
    readonly searchQuery?: string;
    readonly recentDoneWindowDays?: number;
  }): Promise<readonly Task[]> {
    const tasks = await this.taskRepository.findAll();
    return queryMergeCandidates(input.sourceTaskId, tasks, {
      now: input.now,
      searchQuery: input.searchQuery,
      recentDoneWindowDays: input.recentDoneWindowDays
    });
  }

  async mergeDuplicateTask(input: {
    readonly sourceTaskId: TaskId;
    readonly targetTaskId: TaskId;
  }): Promise<{ readonly mergedTask: Task; readonly targetTask: Task }> {
    const sourceId = parseTaskId(input.sourceTaskId, 'sourceTaskId');
    const targetId = parseTaskId(input.targetTaskId, 'targetTaskId');

    const allTasks = await this.taskRepository.findAll();
    const tasksById = new Map<TaskId, Task>(allTasks.map((task) => [task.id, task]));

    const sourceTask = tasksById.get(sourceId);
    if (sourceTask === undefined) {
      throw new DomainInvariantError(`Source task "${sourceId}" was not found.`);
    }
    const targetTask = tasksById.get(targetId);
    if (targetTask === undefined) {
      throw new DomainInvariantError(`Target task "${targetId}" was not found.`);
    }

    const result = mergeDuplicateTask(sourceTask, targetTask, tasksById);
    await this.taskRepository.saveMany([result.mergedTask, result.targetTask]);
    return result;
  }

  async unmergeDuplicateTask(input: {
    readonly taskId: TaskId;
  }): Promise<{ readonly reopenedTask: Task; readonly targetTask: Task }> {
    const validId = parseTaskId(input.taskId, 'taskId');
    const mergedTask = await this.taskRepository.findById(validId);
    if (mergedTask === null) {
      throw new DomainInvariantError(`Task "${validId}" was not found.`);
    }
    if (mergedTask.status !== 'merged' || mergedTask.mergedIntoTaskId === undefined) {
      throw new DomainInvariantError(
        `Cannot unmerge task "${validId}" because status is "${mergedTask.status}".`
      );
    }

    const targetTask = await this.taskRepository.findById(mergedTask.mergedIntoTaskId);
    if (targetTask === null) {
      throw new DomainInvariantError(
        `Merged task "${validId}" references missing target "${mergedTask.mergedIntoTaskId}".`
      );
    }

    const result = unmergeDuplicateTask(mergedTask, targetTask);
    await this.taskRepository.saveMany([result.reopenedTask, result.targetTask]);
    return result;
  }
}
