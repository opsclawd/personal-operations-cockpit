import type {
  AllTasksViewDto,
  HandledViewDto,
  MorningViewDto,
  ReferenceViewDto,
  SyncDeltaSummaryDto,
  SyncHealthBannerDto,
  SyncRunRecordDto,
  TaskDto
} from '@cockpit/contracts';
import {
  assertValidIanaTimeZone,
  buildPillarActivityGrid,
  COCKPIT_PILLARS,
  compareReferenceFacts,
  compareTasksByUrgency,
  DEFAULT_OPERATOR_TIME_ZONE,
  DEFAULT_RECENT_DONE_WINDOW_DAYS,
  evaluateSnoozeWakeUps,
  parseIsoDateTime,
  selectChaseLists,
  selectDoTheseFirstTasks,
  selectDueWithin14Days,
  selectMorningComingUpTasks,
  selectMorningNowTasks,
  toCalendarDateInTimeZone,
  type IsoDateTimeString,
  type Task
} from '@cockpit/domain';
import type { IReferenceRepository } from '../reference/ports.js';
import type { ISyncRunRepository } from '../sync/ports.js';
import type { ITaskRepository } from '../tasks/ports.js';

export interface CockpitViewQueryInput {
  readonly now: IsoDateTimeString;
  readonly timeZone?: string;
  readonly staleThresholdMinutes?: number;
}

const DEFAULT_STALE_THRESHOLD_MINUTES = 1440;

function toTaskDto(task: Task): TaskDto {
  return {
    id: task.id,
    title: task.title,
    ...(task.details !== undefined ? { details: task.details } : {}),
    ...(task.subtopic !== undefined ? { subtopic: task.subtopic } : {}),
    priority: task.priority,
    primaryPillar: task.primaryPillar,
    owner: task.owner,
    status: task.status,
    ...(task.dueDate !== undefined ? { dueDate: task.dueDate } : {}),
    ...(task.snoozedUntil !== undefined ? { snoozedUntil: task.snoozedUntil } : {}),
    ...(task.completedAt !== undefined ? { completedAt: task.completedAt } : {}),
    ...(task.completionSource !== undefined
      ? { completionSource: task.completionSource }
      : {}),
    ...(task.dismissedAt !== undefined ? { dismissedAt: task.dismissedAt } : {}),
    ...(task.mergedIntoTaskId !== undefined
      ? { mergedIntoTaskId: task.mergedIntoTaskId }
      : {}),
    aliases: [...task.aliases],
    lockedFields: [...task.lockedFields],
    sourceNotebooks: task.sourceNotebooks.map((nb) => ({
      notebookId: nb.notebookId,
      notebookName: nb.notebookName
    })),
    needsReview: task.needsReview,
    lastSyncedAt: task.lastSyncedAt,
    ...(task.nextChaseDate !== undefined ? { nextChaseDate: task.nextChaseDate } : {}),
    ...(task.lastChasedAt !== undefined ? { lastChasedAt: task.lastChasedAt } : {}),
    ...(task.deduplicationKey !== undefined
      ? { deduplicationKey: task.deduplicationKey }
      : {})
  };
}

function computeStalenessMinutes(now: IsoDateTimeString, refTimestamp: IsoDateTimeString): number {
  return Math.max(0, Math.floor((Date.parse(now) - Date.parse(refTimestamp)) / 60_000));
}

function toDeltaSummary(run: SyncRunRecordDto): SyncDeltaSummaryDto {
  return {
    pillarsChecked: run.pillarsChecked,
    tasksAdded: run.tasksAdded,
    tasksUpdated: run.tasksUpdated,
    tasksCompleted: run.tasksCompleted,
    factsAdded: run.factsAdded,
    factsUpdated: run.factsUpdated,
    factsCompleted: run.factsCompleted
  };
}

function formatHealthyDeltaSummary(delta: SyncDeltaSummaryDto): string {
  return `All ${delta.pillarsChecked} pillars checked. ${delta.tasksAdded} tasks added, ${delta.tasksUpdated} updated, ${delta.tasksCompleted} completed.`;
}

async function buildSyncHealthBanner(
  syncRunRepository: ISyncRunRepository,
  now: IsoDateTimeString,
  staleThresholdMinutes = DEFAULT_STALE_THRESHOLD_MINUTES
): Promise<SyncHealthBannerDto> {
  const [latest, lastSuccessful] = await Promise.all([
    syncRunRepository.findLatestSyncRun(),
    syncRunRepository.findLatestSuccessfulSyncRun()
  ]);

  if (latest === null) {
    return {
      state: 'never_synced',
      summaryText: 'No notebook sync runs recorded yet.',
      remediationCommands: []
    };
  }

  if (latest.status === 'running') {
    if (lastSuccessful === null) {
      return {
        state: 'never_synced',
        summaryText: 'Initial notebook sync is currently running.',
        remediationCommands: []
      };
    }

    const refTimestamp = lastSuccessful.finishedAt ?? lastSuccessful.startedAt;
    const stalenessMinutes = computeStalenessMinutes(now, refTimestamp);
    const deltaSummary = toDeltaSummary(lastSuccessful);

    if (stalenessMinutes > staleThresholdMinutes) {
      return {
        state: 'stale',
        lastSyncedAt: refTimestamp,
        lastSuccessfulSyncAt: refTimestamp,
        stalenessMinutes,
        deltaSummary,
        summaryText: `Last notebook sync was ${stalenessMinutes} minutes ago.`,
        remediationCommands: []
      };
    }

    return {
      state: 'healthy',
      lastSyncedAt: refTimestamp,
      lastSuccessfulSyncAt: refTimestamp,
      stalenessMinutes,
      deltaSummary,
      summaryText: formatHealthyDeltaSummary(deltaSummary),
      remediationCommands: []
    };
  }

  if (latest.status === 'succeeded') {
    const refTimestamp = latest.finishedAt ?? latest.startedAt;
    const stalenessMinutes = computeStalenessMinutes(now, refTimestamp);
    const deltaSummary = toDeltaSummary(latest);

    if (stalenessMinutes > staleThresholdMinutes) {
      return {
        state: 'stale',
        lastSyncedAt: refTimestamp,
        lastSuccessfulSyncAt: refTimestamp,
        stalenessMinutes,
        deltaSummary,
        summaryText: `Last notebook sync was ${stalenessMinutes} minutes ago.`,
        remediationCommands: []
      };
    }

    return {
      state: 'healthy',
      lastSyncedAt: refTimestamp,
      lastSuccessfulSyncAt: refTimestamp,
      stalenessMinutes,
      deltaSummary,
      summaryText: formatHealthyDeltaSummary(deltaSummary),
      remediationCommands: []
    };
  }

  const lastSuccessfulSyncAt =
    lastSuccessful !== null ? (lastSuccessful.finishedAt ?? lastSuccessful.startedAt) : undefined;
  const refTimestamp = lastSuccessfulSyncAt ?? latest.finishedAt ?? latest.startedAt;
  const stalenessMinutes = computeStalenessMinutes(now, refTimestamp);
  const deltaSummary = lastSuccessful !== null ? toDeltaSummary(lastSuccessful) : undefined;

  if (latest.status === 'failed_auth') {
    return {
      state: 'failed',
      failureKind: 'failed_auth',
      lastSyncedAt: refTimestamp,
      ...(lastSuccessfulSyncAt !== undefined ? { lastSuccessfulSyncAt } : {}),
      stalenessMinutes,
      ...(deltaSummary !== undefined ? { deltaSummary } : {}),
      summaryText:
        latest.errorSummary ?? latest.errorMessage ?? 'NotebookLM sign-in expired.',
      remediationCommands: ['nlm auth refresh', 'nlm login']
    };
  }

  return {
    state: 'failed',
    failureKind: 'failed_extraction',
    lastSyncedAt: refTimestamp,
    ...(lastSuccessfulSyncAt !== undefined ? { lastSuccessfulSyncAt } : {}),
    stalenessMinutes,
    ...(deltaSummary !== undefined ? { deltaSummary } : {}),
    pillarErrors: latest.pillarErrors ? [...latest.pillarErrors] : [],
    summaryText:
      latest.errorSummary ?? latest.errorMessage ?? 'Latest notebook extraction failed.',
    remediationCommands: []
  };
}

function countNeedsReviewTasks(tasks: readonly Task[]): number {
  return tasks.filter(
    (t) => (t.status === 'open' || t.status === 'snoozed') && t.needsReview
  ).length;
}

async function loadTasksWithWakeUps(
  taskRepository: ITaskRepository,
  now: IsoDateTimeString
): Promise<readonly Task[]> {
  const allTasks = await taskRepository.findAll();
  const { tasks, wokenTasks } = evaluateSnoozeWakeUps(allTasks, now);
  if (wokenTasks.length > 0) {
    await taskRepository.saveMany(wokenTasks);
  }
  return tasks;
}

export class GetMorningViewUseCase {
  constructor(
    private readonly taskRepository: ITaskRepository,
    private readonly syncRunRepository: ISyncRunRepository
  ) {}

  async execute(input: CockpitViewQueryInput): Promise<MorningViewDto> {
    const now = parseIsoDateTime(input.now, 'now');
    const timeZone = assertValidIanaTimeZone(
      input.timeZone ?? DEFAULT_OPERATOR_TIME_ZONE
    );
    const todayLocal = toCalendarDateInTimeZone(now, timeZone);

    const tasks = await loadTasksWithWakeUps(this.taskRepository, now);
    const needsReviewCount = countNeedsReviewTasks(tasks);

    const nowTasks = selectMorningNowTasks(tasks, todayLocal);
    const { chaseTodayTasks, upcomingChaseSummary } = selectChaseLists(tasks, todayLocal);
    const comingUpTasks = selectMorningComingUpTasks(tasks, todayLocal, nowTasks);
    const pillarActivityGrid = buildPillarActivityGrid(tasks, todayLocal).map((tile) => ({
      pillar: tile.pillar,
      statusLine: tile.statusLine,
      isNeglected: tile.isNeglected,
      ...(tile.suggestedNextTaskId !== undefined
        ? { suggestedNextTaskId: tile.suggestedNextTaskId }
        : {}),
      ...(tile.suggestedNextTaskTitle !== undefined
        ? { suggestedNextTaskTitle: tile.suggestedNextTaskTitle }
        : {})
    }));

    const syncBanner = await buildSyncHealthBanner(
      this.syncRunRepository,
      now,
      input.staleThresholdMinutes
    );

    return {
      generatedAt: now,
      needsReviewCount,
      nowTasks: nowTasks.map(toTaskDto),
      chaseTodayTasks: chaseTodayTasks.map(toTaskDto),
      upcomingChaseSummary: upcomingChaseSummary.map((item) => ({
        taskId: item.taskId,
        delegateName: item.delegateName,
        nextChaseDate: item.nextChaseDate
      })),
      comingUpTasks: comingUpTasks.map(toTaskDto),
      pillarActivityGrid,
      syncBanner
    };
  }
}

export class GetAllTasksViewUseCase {
  constructor(
    private readonly taskRepository: ITaskRepository,
    private readonly syncRunRepository: ISyncRunRepository
  ) {}

  async execute(input: CockpitViewQueryInput): Promise<AllTasksViewDto> {
    const now = parseIsoDateTime(input.now, 'now');
    const timeZone = assertValidIanaTimeZone(
      input.timeZone ?? DEFAULT_OPERATOR_TIME_ZONE
    );
    const todayLocal = toCalendarDateInTimeZone(now, timeZone);

    const tasks = await loadTasksWithWakeUps(this.taskRepository, now);
    const doTheseFirst = selectDoTheseFirstTasks(tasks, todayLocal);
    const dueWithin14Days = selectDueWithin14Days(tasks, todayLocal);
    const openTasks = [...tasks]
      .filter((t) => t.status === 'open')
      .sort((a, b) => compareTasksByUrgency(a, b, todayLocal));

    const cutoffMs = Date.parse(now) - DEFAULT_RECENT_DONE_WINDOW_DAYS * 86_400_000;
    const mergeCandidates = tasks.filter(
      (t) =>
        t.status === 'open' ||
        (t.status === 'done' &&
          t.completedAt !== undefined &&
          Date.parse(t.completedAt) >= cutoffMs)
    );

    const syncBanner = await buildSyncHealthBanner(
      this.syncRunRepository,
      now,
      input.staleThresholdMinutes
    );

    return {
      generatedAt: now,
      needsReviewCount: countNeedsReviewTasks(tasks),
      doTheseFirst: doTheseFirst.map(toTaskDto),
      dueWithin14Days: dueWithin14Days.map(toTaskDto),
      openTasks: openTasks.map(toTaskDto),
      mergeCandidates: mergeCandidates.map(toTaskDto),
      syncBanner
    };
  }
}

export class GetHandledViewUseCase {
  constructor(
    private readonly taskRepository: ITaskRepository,
    private readonly syncRunRepository: ISyncRunRepository
  ) {}

  async execute(input: CockpitViewQueryInput): Promise<HandledViewDto> {
    const now = parseIsoDateTime(input.now, 'now');
    const tasks = await loadTasksWithWakeUps(this.taskRepository, now);

    const snoozed = tasks.filter((t) => t.status === 'snoozed');
    const done = tasks.filter((t) => t.status === 'done');
    const dismissed = tasks.filter((t) => t.status === 'dismissed');
    const merged = tasks.filter((t) => t.status === 'merged');

    const titleById = new Map<string, string>(tasks.map((t) => [t.id, t.title]));
    const mergedParentTitles: Record<string, string> = {};
    for (const task of merged) {
      if (task.mergedIntoTaskId !== undefined) {
        const parentTitle = titleById.get(task.mergedIntoTaskId);
        if (parentTitle !== undefined) {
          mergedParentTitles[task.mergedIntoTaskId] = parentTitle;
        }
      }
    }

    const syncBanner = await buildSyncHealthBanner(
      this.syncRunRepository,
      now,
      input.staleThresholdMinutes
    );

    return {
      generatedAt: now,
      needsReviewCount: countNeedsReviewTasks(tasks),
      snoozed: snoozed.map(toTaskDto),
      done: done.map(toTaskDto),
      dismissed: dismissed.map(toTaskDto),
      merged: merged.map(toTaskDto),
      mergedParentTitles,
      syncBanner
    };
  }
}

export class GetReferenceViewUseCase {
  constructor(
    private readonly referenceRepository: IReferenceRepository,
    private readonly syncRunRepository: ISyncRunRepository,
    private readonly taskRepository?: ITaskRepository
  ) {}

  async execute(input: CockpitViewQueryInput): Promise<ReferenceViewDto> {
    const now = parseIsoDateTime(input.now, 'now');
    const [briefs, facts, syncBanner, needsReviewTasks] = await Promise.all([
      this.referenceRepository.findAllBriefs(),
      this.referenceRepository.findFacts(),
      buildSyncHealthBanner(this.syncRunRepository, now, input.staleThresholdMinutes),
      this.taskRepository ? this.taskRepository.findAll({ needsReview: true }) : Promise.resolve([])
    ]);

    const pillarOrder = new Map<string, number>(COCKPIT_PILLARS.map((p, idx) => [p, idx]));
    const sortedBriefs = [...briefs].sort(
      (a, b) => (pillarOrder.get(a.pillar) ?? 999) - (pillarOrder.get(b.pillar) ?? 999)
    );
    const sortedFacts = [...facts].sort(compareReferenceFacts);

    return {
      generatedAt: now,
      needsReviewCount: countNeedsReviewTasks(needsReviewTasks),
      briefs: sortedBriefs.map((b) => ({
        pillar: b.pillar,
        summary: b.summary,
        sourceNotebooks: b.sourceNotebooks.map((nb) => ({
          notebookId: nb.notebookId,
          notebookName: nb.notebookName
        })),
        lastSyncedAt: b.lastSyncedAt
      })),
      facts: sortedFacts.map((f) => ({
        id: f.id,
        category: f.category,
        label: f.label,
        value: f.value,
        ...(f.subtopic !== undefined ? { subtopic: f.subtopic } : {}),
        primaryPillar: f.primaryPillar,
        pinned: f.pinned,
        lockedFields: [...f.lockedFields],
        status: f.status,
        ...(f.supersededByFactId !== undefined
          ? { supersededByFactId: f.supersededByFactId }
          : {}),
        ...(f.supersedesFactId !== undefined
          ? { supersedesFactId: f.supersedesFactId }
          : {}),
        sourceNotebooks: f.sourceNotebooks.map((nb) => ({
          notebookId: nb.notebookId,
          notebookName: nb.notebookName
        })),
        lastSyncedAt: f.lastSyncedAt
      })),
      syncBanner
    };
  }
}
