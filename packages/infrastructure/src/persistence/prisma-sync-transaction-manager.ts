import type { PrismaClient } from '@prisma/client';
import type { ISyncTransactionManager, SyncTransactionScope } from '@cockpit/application';
import { PrismaReferenceRepository } from './prisma-reference-repository.js';
import { PrismaSyncRunRepository } from './prisma-sync-run-repository.js';
import { PrismaTaskRepository } from './prisma-task-repository.js';

export class PrismaSyncTransactionManager implements ISyncTransactionManager {
  constructor(private readonly prisma: PrismaClient) {}

  async runInTransaction<T>(work: (scope: SyncTransactionScope) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const scope: SyncTransactionScope = {
        taskRepository: new PrismaTaskRepository(tx),
        referenceRepository: new PrismaReferenceRepository(tx),
        syncRunRepository: new PrismaSyncRunRepository(tx)
      };
      return work(scope);
    });
  }
}
