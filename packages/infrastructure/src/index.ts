export * from './persistence/prisma-client.js';
export * from './persistence/prisma-task-repository.js';
export * from './persistence/prisma-reference-repository.js';
export * from './persistence/prisma-sync-run-repository.js';
export * from './backup/pg-dump-backup.js';
export * from './access/access-config.js';
export * from './access/single-operator-auth-gate.js';

import type { ICoreRepository } from '@cockpit/application';

export class InMemoryCoreRepository implements ICoreRepository {
  async ping(): Promise<boolean> {
    return true;
  }
}
