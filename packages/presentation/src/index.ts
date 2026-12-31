import type { GetCockpitHealthUseCase, ISyncRunRepository } from '@cockpit/application';

export async function renderHealthPayload(useCase: GetCockpitHealthUseCase): Promise<string> {
  const result = await useCase.execute();
  return JSON.stringify(result);
}

export interface CockpitDashboardRouteResponse {
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: string;
}

export interface CockpitDashboardRoutesDeps {
  readonly healthUseCase: GetCockpitHealthUseCase;
  readonly syncRunRepository: ISyncRunRepository;
}

export function createCockpitDashboardRoutes(
  deps: CockpitDashboardRoutesDeps
): (method: string, pathname: string) => Promise<CockpitDashboardRouteResponse> {
  return async (method: string, pathname: string): Promise<CockpitDashboardRouteResponse> => {
    if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
      const body = await renderHealthPayload(deps.healthUseCase);
      return {
        statusCode: 200,
        contentType: 'application/json; charset=utf-8',
        body
      };
    }

    if (method === 'GET' && (pathname === '/' || pathname === '/api/status')) {
      const [health, latestSyncRun] = await Promise.all([
        deps.healthUseCase.execute(),
        deps.syncRunRepository.findLatestSyncRun()
      ]);
      return {
        statusCode: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          mode: 'single-operator',
          health,
          latestSyncRun
        })
      };
    }

    return {
      statusCode: 404,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: 'Not Found' })
    };
  };
}
