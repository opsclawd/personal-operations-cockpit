import { describe, expect, it } from 'vitest';
import { GetCockpitHealthUseCase, type ICoreRepository } from '../src/index.js';

describe('GetCockpitHealthUseCase', () => {
  it('returns domain health summary with outbound repository status', async () => {
    const repo: ICoreRepository = { ping: async () => true };
    const useCase = new GetCockpitHealthUseCase(repo);
    await expect(useCase.execute()).resolves.toEqual({
      status: 'ready',
      pillarCount: 6,
      repositoryReachable: true
    });
  });
});
