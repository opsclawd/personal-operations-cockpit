import type { IReferenceRepository } from '../reference/ports.js';
import type { ISyncRunRepository } from '../sync/ports.js';
import type { ITaskRepository } from '../tasks/ports.js';

export interface SyncTransactionScope {
  readonly taskRepository: ITaskRepository;
  readonly referenceRepository: IReferenceRepository;
  readonly syncRunRepository: ISyncRunRepository;
}

export interface ISyncTransactionManager {
  runInTransaction<T>(work: (scope: SyncTransactionScope) => Promise<T>): Promise<T>;
}

export interface ISyncLogger {
  info(message: string, metadata?: Readonly<Record<string, unknown>>): void;
  warn(message: string, metadata?: Readonly<Record<string, unknown>>): void;
  error(message: string, metadata?: Readonly<Record<string, unknown>>): void;
}
