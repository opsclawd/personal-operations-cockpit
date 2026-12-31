import { createCockpitHealthSummary, type CockpitHealthSummary } from '@cockpit/domain';

export * from './tasks/ports.js';
export * from './tasks/lifecycle-handlers.js';
export * from './tasks/merge-handlers.js';
export * from './tasks/apply-task-deltas.js';
export * from './tasks/undo-store.js';
export * from './reference/ports.js';
export * from './reference/reference-handlers.js';
export * from './reference/apply-reference-deltas.js';
export * from './sync/ports.js';
export * from './sync/prune-sync-runs.js';
export * from './sync/preflight-auth.js';
export * from './sync/collect-changed-notebooks.js';
export * from './sync-pipeline/ports.js';
export * from './sync-pipeline/context-compactor.js';
export * from './sync-pipeline/envelope-redactor.js';
export * from './sync-pipeline/orchestrate-delta-sync.js';
export * from './cockpit/queries.js';
export * from './cockpit/triage-dispatcher.js';

export interface ICoreRepository {
  ping(): Promise<boolean>;
}

export class GetCockpitHealthUseCase {
  constructor(private readonly coreRepository: ICoreRepository) {}

  async execute(): Promise<CockpitHealthSummary & { readonly repositoryReachable: boolean }> {
    const repositoryReachable = await this.coreRepository.ping();
    return Object.freeze({
      ...createCockpitHealthSummary(),
      repositoryReachable
    });
  }
}
