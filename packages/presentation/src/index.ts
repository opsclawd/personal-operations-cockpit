import type { GetCockpitHealthUseCase } from '@cockpit/application';

export async function renderHealthPayload(useCase: GetCockpitHealthUseCase): Promise<string> {
  const result = await useCase.execute();
  return JSON.stringify(result);
}
