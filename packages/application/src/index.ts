import { createCockpitHealthSummary, type CockpitHealthSummary } from '@cockpit/domain';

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
