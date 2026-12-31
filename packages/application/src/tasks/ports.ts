import type { TaskQueryFilterDto } from '@cockpit/contracts';
import type { Task, TaskId } from '@cockpit/domain';

export * from './undo-store.js';

export interface ITaskRepository {
  nextId(): Promise<TaskId>;
  findById(id: TaskId): Promise<Task | null>;
  findAll(filter?: TaskQueryFilterDto): Promise<readonly Task[]>;
  findByDeduplicationKey(deduplicationKey: string): Promise<Task | null>;
  save(task: Task): Promise<void>;
  saveMany(tasks: readonly Task[]): Promise<void>;
}
