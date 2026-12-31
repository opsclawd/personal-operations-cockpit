export * from './persistence/prisma-client.js';
export * from './persistence/prisma-task-repository.js';
export * from './persistence/prisma-reference-repository.js';
export * from './persistence/prisma-sync-run-repository.js';
export * from './persistence/prisma-sync-transaction-manager.js';
export * from './backup/pg-dump-backup.js';
export * from './access/access-config.js';
export * from './access/single-operator-auth-gate.js';
export * from './sync/nlm-cli-contract.js';
export * from './sync/nlm-cli-adapter.js';
export * from './sync/agy-cli-extractor-adapter.js';
export * from './alerts/dashboard-banner-alert-adapter.js';
export * from './alerts/webhook-alert-adapter.js';
export * from './alerts/composite-alert-channel-adapter.js';
export * from './scheduler/workstation-scheduler.js';

import type { ICoreRepository } from '@cockpit/application';

export class InMemoryCoreRepository implements ICoreRepository {
  async ping(): Promise<boolean> {
    return true;
  }
}
