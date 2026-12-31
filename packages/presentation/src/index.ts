import type {
  ExecuteCockpitTriageCommandUseCase,
  GetAllTasksViewUseCase,
  GetCockpitHealthUseCase,
  GetHandledViewUseCase,
  GetMorningViewUseCase,
  GetReferenceViewUseCase,
  ISyncRunRepository
} from '@cockpit/application';
import {
  CockpitTriageCommandDtoSchema,
  type MorningViewDto,
  type SyncHealthBannerDto
} from '@cockpit/contracts';
import {
  DEFAULT_OPERATOR_TIME_ZONE,
  DomainInvariantError,
  DomainValidationError
} from '@cockpit/domain';
import { COCKPIT_CLIENT_JS } from './client/cockpit-client.js';
import { COCKPIT_CSS } from './styles/cockpit-css.js';
import { renderMorningMain, type MorningRenderState } from './views/morning-view.js';
import {
  renderReferenceMain,
  type ReferenceFilterParams,
  type ReferenceRenderState
} from './views/reference-view.js';
import {
  renderAllTasksMain,
  renderHandledMain,
  type AllTasksFilterParams,
  type AllTasksRenderState,
  type HandledRenderState
} from './views/secondary-views.js';
import { renderCockpitShell, type CockpitTabId } from './views/shell.js';
import { renderSyncHealthBanner } from './views/sync-banner.js';

export { renderCockpitShell, type CockpitShellRenderInput, type CockpitTabId } from './views/shell.js';
export { renderMorningMain, type MorningRenderState } from './views/morning-view.js';
export {
  renderReferenceMain,
  type ReferenceFilterParams,
  type ReferenceRenderState
} from './views/reference-view.js';
export { renderSyncHealthBanner } from './views/sync-banner.js';
export {
  renderAllTasksMain,
  renderHandledMain,
  type AllTasksFilterParams,
  type AllTasksRenderState,
  type HandledRenderState
} from './views/secondary-views.js';
export { COCKPIT_CSS } from './styles/cockpit-css.js';
export { COCKPIT_CLIENT_JS } from './client/cockpit-client.js';

export async function renderHealthPayload(useCase: GetCockpitHealthUseCase): Promise<string> {
  const result = await useCase.execute();
  return JSON.stringify(result);
}

export interface CockpitDashboardRouteResponse {
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: string;
}

export interface CockpitDashboardDispatchContext {
  readonly search?: string;
  readonly body?: string;
}

export interface CockpitDashboardRoutesDeps {
  readonly healthUseCase: GetCockpitHealthUseCase;
  readonly syncRunRepository: ISyncRunRepository;
  readonly morningViewUseCase?: GetMorningViewUseCase;
  readonly allTasksViewUseCase?: GetAllTasksViewUseCase;
  readonly referenceViewUseCase?: GetReferenceViewUseCase;
  readonly handledViewUseCase?: GetHandledViewUseCase;
  readonly triageCommandUseCase?: ExecuteCockpitTriageCommandUseCase;
  readonly timeZone?: string;
  readonly staleThresholdMinutes?: number;
  readonly now?: () => string;
}

function jsonResponse(statusCode: number, data: unknown): CockpitDashboardRouteResponse {
  return {
    statusCode,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(data)
  };
}

function htmlResponse(statusCode: number, html: string): CockpitDashboardRouteResponse {
  return {
    statusCode,
    contentType: 'text/html; charset=utf-8',
    body: html
  };
}

function parseTasksFilterParams(searchParams: URLSearchParams): AllTasksFilterParams {
  const needsReview = searchParams.get('needsReview') === 'true';
  const pillar = searchParams.get('pillar') ?? undefined;
  const rawOwner = searchParams.get('owner');
  const owner =
    rawOwner === 'me' || rawOwner === 'waiting_on' || rawOwner === 'all'
      ? rawOwner
      : undefined;
  const highlight = searchParams.get('highlight') ?? undefined;
  return {
    needsReview,
    ...(pillar ? { pillar } : {}),
    ...(owner ? { owner } : {}),
    ...(highlight ? { highlight } : {})
  };
}

function parseReferenceFilterParams(searchParams: URLSearchParams): ReferenceFilterParams {
  const pillar = searchParams.get('pillar') ?? undefined;
  return {
    ...(pillar ? { pillar } : {})
  };
}

const SAFE_MORNING_ERROR_MESSAGE =
  'Unable to load Morning view right now. Please try again.';
const SAFE_REFERENCE_ERROR_MESSAGE =
  'Unable to load Reference data right now. Please try again.';
const SAFE_TASKS_ERROR_MESSAGE =
  'Unable to load All tasks right now. Please try again.';
const SAFE_HANDLED_ERROR_MESSAGE =
  'Unable to load Handled tasks right now. Please try again.';

interface RenderedViewBundle {
  readonly activeTab: CockpitTabId;
  readonly generatedAt: string;
  readonly needsReviewCount: number;
  readonly syncBanner: SyncHealthBannerDto;
  readonly mainHtml: string;
  readonly title: string;
}

async function renderViewBundle(
  pathname: string,
  searchParams: URLSearchParams,
  deps: CockpitDashboardRoutesDeps,
  nowIso: string,
  timeZone: string
): Promise<RenderedViewBundle | null> {
  const queryInput = {
    now: nowIso,
    timeZone,
    ...(deps.staleThresholdMinutes !== undefined
      ? { staleThresholdMinutes: deps.staleThresholdMinutes }
      : {})
  };

  if (pathname === '/') {
    if (!deps.morningViewUseCase) {
      return null;
    }
    const morning: MorningViewDto = await deps.morningViewUseCase.execute(queryInput);
    const state: MorningRenderState = { kind: 'success', data: morning };
    return {
      activeTab: 'morning',
      generatedAt: morning.generatedAt,
      needsReviewCount: morning.needsReviewCount,
      syncBanner: morning.syncBanner,
      mainHtml: renderMorningMain(state, timeZone),
      title: 'Morning — Personal Operations Cockpit'
    };
  }

  if (pathname === '/tasks') {
    if (!deps.allTasksViewUseCase) {
      return null;
    }
    const data = await deps.allTasksViewUseCase.execute(queryInput);
    const state: AllTasksRenderState = { kind: 'success', data };
    return {
      activeTab: 'tasks',
      generatedAt: data.generatedAt,
      needsReviewCount: data.needsReviewCount,
      syncBanner: data.syncBanner,
      mainHtml: renderAllTasksMain(state, timeZone, parseTasksFilterParams(searchParams)),
      title: 'All tasks — Personal Operations Cockpit'
    };
  }

  if (pathname === '/reference') {
    if (!deps.referenceViewUseCase) {
      return null;
    }
    const data = await deps.referenceViewUseCase.execute(queryInput);
    const state: ReferenceRenderState = { kind: 'success', data };
    return {
      activeTab: 'reference',
      generatedAt: data.generatedAt,
      needsReviewCount: data.needsReviewCount,
      syncBanner: data.syncBanner,
      mainHtml: renderReferenceMain(state, timeZone, parseReferenceFilterParams(searchParams)),
      title: 'Reference — Personal Operations Cockpit'
    };
  }

  if (pathname === '/handled') {
    if (!deps.handledViewUseCase) {
      return null;
    }
    const data = await deps.handledViewUseCase.execute(queryInput);
    const state: HandledRenderState = { kind: 'success', data };
    return {
      activeTab: 'handled',
      generatedAt: data.generatedAt,
      needsReviewCount: data.needsReviewCount,
      syncBanner: data.syncBanner,
      mainHtml: renderHandledMain(state, timeZone),
      title: 'Handled — Personal Operations Cockpit'
    };
  }

  return null;
}

export function createCockpitDashboardRoutes(
  deps: CockpitDashboardRoutesDeps
): (
  method: string,
  pathname: string,
  context?: CockpitDashboardDispatchContext
) => Promise<CockpitDashboardRouteResponse> {
  const timeZone = deps.timeZone ?? DEFAULT_OPERATOR_TIME_ZONE;
  const getNow = deps.now ?? (() => new Date().toISOString());

  return async (
    method: string,
    pathname: string,
    context: CockpitDashboardDispatchContext = {}
  ): Promise<CockpitDashboardRouteResponse> => {
    const nowIso = getNow();
    const searchParams = new URLSearchParams(context.search ?? '');

    if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
      const body = await renderHealthPayload(deps.healthUseCase);
      return {
        statusCode: 200,
        contentType: 'application/json; charset=utf-8',
        body
      };
    }

    if (method === 'GET' && pathname === '/api/status') {
      const [health, latestSyncRun] = await Promise.all([
        deps.healthUseCase.execute(),
        deps.syncRunRepository.findLatestSyncRun()
      ]);
      return jsonResponse(200, {
        mode: 'single-operator',
        health,
        latestSyncRun
      });
    }

    if (method === 'GET' && pathname === '/assets/cockpit.css') {
      return {
        statusCode: 200,
        contentType: 'text/css; charset=utf-8',
        body: COCKPIT_CSS
      };
    }

    if (method === 'GET' && pathname === '/assets/cockpit.js') {
      return {
        statusCode: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: COCKPIT_CLIENT_JS
      };
    }

    if (method === 'GET' && pathname === '/api/views/morning' && deps.morningViewUseCase) {
      try {
        const data = await deps.morningViewUseCase.execute({
          now: nowIso,
          timeZone,
          ...(deps.staleThresholdMinutes !== undefined
            ? { staleThresholdMinutes: deps.staleThresholdMinutes }
            : {})
        });
        return jsonResponse(200, data);
      } catch {
        return jsonResponse(500, { error: SAFE_MORNING_ERROR_MESSAGE });
      }
    }

    if (method === 'GET' && pathname === '/api/views/tasks' && deps.allTasksViewUseCase) {
      try {
        const data = await deps.allTasksViewUseCase.execute({
          now: nowIso,
          timeZone,
          ...(deps.staleThresholdMinutes !== undefined
            ? { staleThresholdMinutes: deps.staleThresholdMinutes }
            : {})
        });
        return jsonResponse(200, data);
      } catch {
        return jsonResponse(500, { error: SAFE_TASKS_ERROR_MESSAGE });
      }
    }

    if (method === 'GET' && pathname === '/api/views/reference' && deps.referenceViewUseCase) {
      try {
        const data = await deps.referenceViewUseCase.execute({
          now: nowIso,
          timeZone,
          ...(deps.staleThresholdMinutes !== undefined
            ? { staleThresholdMinutes: deps.staleThresholdMinutes }
            : {})
        });
        return jsonResponse(200, data);
      } catch {
        return jsonResponse(500, { error: SAFE_REFERENCE_ERROR_MESSAGE });
      }
    }

    if (method === 'GET' && pathname === '/api/views/handled' && deps.handledViewUseCase) {
      try {
        const data = await deps.handledViewUseCase.execute({
          now: nowIso,
          timeZone,
          ...(deps.staleThresholdMinutes !== undefined
            ? { staleThresholdMinutes: deps.staleThresholdMinutes }
            : {})
        });
        return jsonResponse(200, data);
      } catch {
        return jsonResponse(500, { error: SAFE_HANDLED_ERROR_MESSAGE });
      }
    }

    if (method === 'GET' && pathname === '/api/fragment') {
      const targetRaw = searchParams.get('path') ?? '/';
      let targetUrl: URL;
      try {
        targetUrl = new URL(targetRaw, 'http://localhost');
      } catch {
        return jsonResponse(400, { error: 'Invalid path query parameter.' });
      }
      let bundle: RenderedViewBundle | null;
      try {
        bundle = await renderViewBundle(
          targetUrl.pathname,
          targetUrl.searchParams,
          deps,
          nowIso,
          timeZone
        );
      } catch {
        if (targetUrl.pathname === '/reference') {
          return jsonResponse(500, { error: SAFE_REFERENCE_ERROR_MESSAGE });
        }
        return jsonResponse(500, { error: 'Unable to load view. Please try again.' });
      }
      if (!bundle) {
        return jsonResponse(404, { error: 'Not Found' });
      }
      const inboxPillHtml =
        bundle.needsReviewCount > 0
          ? `<a id="unsorted-inbox-pill" class="inbox-pill" href="/tasks?needsReview=true" data-nav-path="/tasks?needsReview=true">${bundle.needsReviewCount} new item${bundle.needsReviewCount === 1 ? '' : 's'} to sort</a>`
          : '';
      return jsonResponse(200, {
        activeTab: bundle.activeTab,
        needsReviewCount: bundle.needsReviewCount,
        syncBannerHtml: renderSyncHealthBanner(bundle.syncBanner, timeZone),
        inboxPillHtml,
        mainHtml: bundle.mainHtml
      });
    }

    if (method === 'POST' && pathname === '/api/triage') {
      if (!deps.triageCommandUseCase) {
        return jsonResponse(404, { error: 'Not Found' });
      }
      let parsedBody: unknown;
      try {
        parsedBody = context.body ? JSON.parse(context.body) : null;
      } catch {
        return jsonResponse(400, { error: 'Invalid JSON request body.' });
      }

      const cmdParsed = CockpitTriageCommandDtoSchema.safeParse(parsedBody);
      if (!cmdParsed.success) {
        return jsonResponse(400, {
          error: cmdParsed.error.issues.map((i) => i.message).join('; ')
        });
      }

      try {
        const result = await deps.triageCommandUseCase.execute({
          command: cmdParsed.data,
          now: nowIso,
          timeZone
        });
        return jsonResponse(200, { ok: true, result });
      } catch (err) {
        if (err instanceof DomainValidationError) {
          return jsonResponse(400, { error: err.message });
        }
        if (err instanceof DomainInvariantError) {
          return jsonResponse(409, { error: err.message });
        }
        throw err;
      }
    }

    if (
      method === 'GET' &&
      (pathname === '/' ||
        pathname === '/tasks' ||
        pathname === '/reference' ||
        pathname === '/handled')
    ) {
      let bundle: RenderedViewBundle | null = null;
      try {
        bundle = await renderViewBundle(pathname, searchParams, deps, nowIso, timeZone);
      } catch (err) {
        if (pathname === '/') {
          return htmlResponse(
            500,
            renderCockpitShell({
              activeTab: 'morning',
              generatedAt: nowIso,
              timeZone,
              needsReviewCount: 0,
              syncBanner: {
                state: 'never_synced',
                summaryText: 'Sync status unavailable.',
                remediationCommands: []
              },
              mainHtml: renderMorningMain(
                { kind: 'error', message: SAFE_MORNING_ERROR_MESSAGE },
                timeZone
              ),
              title: 'Morning — Personal Operations Cockpit'
            })
          );
        }
        if (pathname === '/reference') {
          return htmlResponse(
            500,
            renderCockpitShell({
              activeTab: 'reference',
              generatedAt: nowIso,
              timeZone,
              needsReviewCount: 0,
              syncBanner: {
                state: 'never_synced',
                summaryText: 'Sync status unavailable.',
                remediationCommands: []
              },
              mainHtml: renderReferenceMain(
                { kind: 'error', message: SAFE_REFERENCE_ERROR_MESSAGE },
                timeZone
              ),
              title: 'Reference — Personal Operations Cockpit'
            })
          );
        }
        if (pathname === '/tasks') {
          return htmlResponse(
            500,
            renderCockpitShell({
              activeTab: 'tasks',
              generatedAt: nowIso,
              timeZone,
              needsReviewCount: 0,
              syncBanner: {
                state: 'never_synced',
                summaryText: 'Sync status unavailable.',
                remediationCommands: []
              },
              mainHtml: renderAllTasksMain(
                { kind: 'error', message: SAFE_TASKS_ERROR_MESSAGE },
                timeZone
              ),
              title: 'All tasks — Personal Operations Cockpit'
            })
          );
        }
        if (pathname === '/handled') {
          return htmlResponse(
            500,
            renderCockpitShell({
              activeTab: 'handled',
              generatedAt: nowIso,
              timeZone,
              needsReviewCount: 0,
              syncBanner: {
                state: 'never_synced',
                summaryText: 'Sync status unavailable.',
                remediationCommands: []
              },
              mainHtml: renderHandledMain(
                { kind: 'error', message: SAFE_HANDLED_ERROR_MESSAGE },
                timeZone
              ),
              title: 'Handled — Personal Operations Cockpit'
            })
          );
        }
        throw err;
      }
      if (bundle) {
        return htmlResponse(
          200,
          renderCockpitShell({
            activeTab: bundle.activeTab,
            generatedAt: bundle.generatedAt,
            timeZone,
            needsReviewCount: bundle.needsReviewCount,
            syncBanner: bundle.syncBanner,
            mainHtml: bundle.mainHtml,
            title: bundle.title
          })
        );
      }

      // Backward-compatible fallback when view use cases are not wired (e.g. minimal boundary test)
      if (pathname === '/') {
        const [health, latestSyncRun] = await Promise.all([
          deps.healthUseCase.execute(),
          deps.syncRunRepository.findLatestSyncRun()
        ]);
        return jsonResponse(200, {
          mode: 'single-operator',
          health,
          latestSyncRun
        });
      }
    }

    return jsonResponse(404, { error: 'Not Found' });
  };
}
