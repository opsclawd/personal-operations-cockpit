import type {
  AllTasksViewDto,
  HandledViewDto,
  MorningViewDto,
  ReferenceViewDto,
  SyncHealthBannerDto,
  TaskDto
} from '@cockpit/contracts';
import {
  assertValidIanaTimeZone,
  buildPillarActivityGrid,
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

const DEFAULT_STALE_THRESHOLD_MINUTES = 720;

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

async function buildSyncHealthBanner(
  syncRunRepository: ISyncRunRepository,
  now: IsoDateTimeString,
  staleThresholdMinutes = DEFAULT_STALE_THRESHOLD_MINUTES
): Promise<SyncHealthBannerDto> {
  const latest = await syncRunRepository.findLatestSyncRun();
  if (latest === null) {
    return {
      state: 'never_synced',
      summaryText: 'No notebook sync runs recorded yet.',
      remediationCommands: []
    };
  }

  const refTimestamp = latest.finishedAt ?? latest.startedAt;
  const stalenessMinutes = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(refTimestamp)) / 60_000)
  );

  if (latest.status === 'failed_auth' || latest.status === 'failed_extraction') {
    return {
      state: 'failed',
      lastSyncedAt: refTimestamp,
      stalenessMinutes,
      summaryText:
        latest.errorSummary ?? latest.errorMessage ?? 'Latest notebook sync failed.',
      remediationCommands: latest.remediationHint ? [latest.remediationHint] : []
    };
  }

  if (stalenessMinutes > staleThresholdMinutes) {
    return {
      state: 'stale',
      lastSyncedAt: refTimestamp,
      stalenessMinutes,
      summaryText: `Last notebook sync was ${stalenessMinutes} minutes ago.`,
      remediationCommands: []
    };
  }

  return {
    state: 'healthy',
    lastSyncedAt: refTimestamp,
    stalenessMinutes,
    summaryText: 'All configured notebooks synced normally.',
    remediationCommands: []
  };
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
    const needsReviewCount = tasks.filter(
      (t) => (t.status === 'open' || t.status === 'snoozed') && t.needsReview
    ).length;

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

    const syncBanner = await buildSyncHealthBanner(
      this.syncRunRepository,
      now,
      input.staleThresholdMinutes
    );

    return {
      generatedAt: now,
      snoozed: snoozed.map(toTaskDto),
      done: done.map(toTaskDto),
      dismissed: dismissed.map(toTaskDto),
      merged: merged.map(toTaskDto),
      syncBanner
    };
  }
}

export class GetReferenceViewUseCase {
  constructor(
    private readonly referenceRepository: IReferenceRepository,
    private readonly syncRunRepository: ISyncRunRepository
  ) {}

  async execute(input: CockpitViewQueryInput): Promise<ReferenceViewDto> {
    const now = parseIsoDateTime(input.now, 'now');
    const [briefs, facts, syncBanner] = await Promise.all([
      this.referenceRepository.findAllBriefs(),
      this.referenceRepository.findFacts(),
      buildSyncHealthBanner(this.syncRunRepository, now, input.staleThresholdMinutes)
    ]);

    return {
      generatedAt: now,
      briefs: briefs.map((b) => ({
        pillar: b.pillar,
        summary: b.summary,
        sourceNotebooks: b.sourceNotebooks.map((nb) => ({
          notebookId: nb.notebookId,
          notebookName: nb.notebookName
        })),
        lastSyncedAt: b.lastSyncedAt
      })),
      facts: facts.map((f) => ({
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
