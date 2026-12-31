import {
  SYNC_CONTEXT_MAX_TOKENS,
  type GlobalContextIndexDto,
  type ReferenceFactDto,
  type TaskDto
} from '@cockpit/contracts';
import {
  DomainInvariantError,
  DomainValidationError,
  parseIsoDateTime,
  type IsoDateTimeString,
  type ReferenceFact,
  type Task
} from '@cockpit/domain';

export const DEFAULT_RECENT_DONE_WINDOW_DAYS = 90;

export interface CompactGlobalContextIndexInput {
  readonly tasks: readonly Task[];
  readonly referenceFacts: readonly ReferenceFact[];
  readonly generatedAt: IsoDateTimeString;
  readonly tokenBudget?: number;
  readonly recentDoneWindowDays?: number;
}

interface TruncationCandidate {
  readonly tier: number;
  readonly timestampMs: number;
  readonly id: string;
  readonly bucket: 'dismissedAndMerged' | 'recentDone';
}

export function estimateTokenCount(value: unknown): number {
  const serialized = JSON.stringify(value);
  return Math.ceil(serialized.length / 4);
}

function toTaskDto(task: Task): TaskDto {
  return {
    ...task,
    aliases: [...task.aliases],
    lockedFields: [...task.lockedFields],
    sourceNotebooks: task.sourceNotebooks.map((n) => ({ ...n }))
  };
}

function toReferenceFactDto(fact: ReferenceFact): ReferenceFactDto {
  return {
    ...fact,
    lockedFields: [...fact.lockedFields],
    sourceNotebooks: fact.sourceNotebooks.map((n) => ({ ...n }))
  };
}

function toTimestampMs(iso: IsoDateTimeString | undefined, fallbackIso: IsoDateTimeString): number {
  return Date.parse(iso ?? fallbackIso);
}

function measureContextIndexDto(
  draft: Omit<GlobalContextIndexDto, 'estimatedTokens'>
): GlobalContextIndexDto {
  const initialEstimate = estimateTokenCount({ ...draft, estimatedTokens: 0 });
  const withEstimate: GlobalContextIndexDto = {
    ...draft,
    estimatedTokens: initialEstimate
  };
  const finalEstimate = estimateTokenCount(withEstimate);
  return Object.freeze({
    ...draft,
    estimatedTokens: finalEstimate
  });
}

export function compactGlobalContextIndex(
  input: CompactGlobalContextIndexInput
): GlobalContextIndexDto {
  const generatedAt = parseIsoDateTime(input.generatedAt, 'generatedAt');
  const tokenBudget = input.tokenBudget ?? SYNC_CONTEXT_MAX_TOKENS;
  if (!Number.isInteger(tokenBudget) || tokenBudget <= 0 || tokenBudget > SYNC_CONTEXT_MAX_TOKENS) {
    throw new DomainValidationError(
      `tokenBudget must be a positive integer <= ${SYNC_CONTEXT_MAX_TOKENS}, received: ${String(tokenBudget)}.`
    );
  }

  const recentDoneWindowDays = input.recentDoneWindowDays ?? DEFAULT_RECENT_DONE_WINDOW_DAYS;
  if (!Number.isInteger(recentDoneWindowDays) || recentDoneWindowDays <= 0) {
    throw new DomainValidationError(
      `recentDoneWindowDays must be a positive integer, received: ${String(recentDoneWindowDays)}.`
    );
  }

  const openAndSnoozedTasks: TaskDto[] = [];
  const dismissedAndMergedTasks: TaskDto[] = [];
  const recentDoneTasks: TaskDto[] = [];

  for (const task of input.tasks) {
    if (task.status === 'open' || task.status === 'snoozed') {
      openAndSnoozedTasks.push(toTaskDto(task));
    } else if (task.status === 'dismissed' || task.status === 'merged') {
      dismissedAndMergedTasks.push(toTaskDto(task));
    } else if (task.status === 'done') {
      recentDoneTasks.push(toTaskDto(task));
    }
  }

  const activeReferenceFacts: ReferenceFactDto[] = input.referenceFacts
    .filter((fact) => fact.status === 'active')
    .map(toReferenceFactDto);

  const mandatoryOnly = measureContextIndexDto({
    generatedAt,
    tokenBudget,
    truncatedOldestCount: 0,
    openAndSnoozedTasks,
    activeReferenceFacts,
    dismissedAndMergedTasks: [],
    recentDoneTasks: []
  });

  if (mandatoryOnly.estimatedTokens > tokenBudget) {
    throw new DomainInvariantError(
      `Mandatory open/snoozed tasks and active reference facts (${mandatoryOnly.estimatedTokens} tokens) exceed context tokenBudget (${tokenBudget}).`
    );
  }

  const cutoffMs = Date.parse(generatedAt) - recentDoneWindowDays * 86_400_000;
  const candidates: TruncationCandidate[] = [];

  for (const task of recentDoneTasks) {
    const timestampMs = toTimestampMs(task.completedAt, task.lastSyncedAt);
    candidates.push({
      tier: timestampMs < cutoffMs ? 1 : 3,
      timestampMs,
      id: task.id,
      bucket: 'recentDone'
    });
  }

  for (const task of dismissedAndMergedTasks) {
    if (task.status === 'merged') {
      const timestampMs = Date.parse(task.lastSyncedAt);
      candidates.push({
        tier: timestampMs < cutoffMs ? 1 : 2,
        timestampMs,
        id: task.id,
        bucket: 'dismissedAndMerged'
      });
    } else {
      const timestampMs = toTimestampMs(task.dismissedAt, task.lastSyncedAt);
      candidates.push({
        tier: 4,
        timestampMs,
        id: task.id,
        bucket: 'dismissedAndMerged'
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
    return a.id.localeCompare(b.id);
  });

  const droppedIds = new Set<string>();
  let truncatedOldestCount = 0;

  let currentDismissedAndMerged = dismissedAndMergedTasks;
  let currentRecentDone = recentDoneTasks;

  let measured = measureContextIndexDto({
    generatedAt,
    tokenBudget,
    truncatedOldestCount,
    openAndSnoozedTasks,
    activeReferenceFacts,
    dismissedAndMergedTasks: currentDismissedAndMerged,
    recentDoneTasks: currentRecentDone
  });

  let candidateIndex = 0;
  while (measured.estimatedTokens > tokenBudget && candidateIndex < candidates.length) {
    const toDrop = candidates[candidateIndex]!;
    candidateIndex += 1;
    droppedIds.add(toDrop.id);
    truncatedOldestCount += 1;

    if (toDrop.bucket === 'dismissedAndMerged') {
      currentDismissedAndMerged = dismissedAndMergedTasks.filter((t) => !droppedIds.has(t.id));
    } else {
      currentRecentDone = recentDoneTasks.filter((t) => !droppedIds.has(t.id));
    }

    measured = measureContextIndexDto({
      generatedAt,
      tokenBudget,
      truncatedOldestCount,
      openAndSnoozedTasks,
      activeReferenceFacts,
      dismissedAndMergedTasks: currentDismissedAndMerged,
      recentDoneTasks: currentRecentDone
    });
  }

  if (measured.estimatedTokens > tokenBudget) {
    throw new DomainInvariantError(
      `Compacted context index (${measured.estimatedTokens} tokens) still exceeds tokenBudget (${tokenBudget}).`
    );
  }

  return measured;
}
