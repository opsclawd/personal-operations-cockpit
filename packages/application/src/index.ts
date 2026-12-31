import { createCockpitHealthSummary, type CockpitHealthSummary } from '@cockpit/domain';

export * from './tasks/ports.js';
export * from './reference/ports.js';
export * from './sync/ports.js';
export * from './sync/prune-sync-runs.js';
export * from './sync/preflight-auth.js';
export * from './sync/collect-changed-notebooks.js';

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
