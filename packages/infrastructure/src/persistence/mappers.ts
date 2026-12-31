import type {
  NotebookSyncStateRecord,
  PillarStatusBriefRecord,
  Prisma,
  ReferenceFactRecord,
  SyncRunRecord,
  TaskRecord
} from '@prisma/client';
import {
  PillarSyncErrorDtoSchema,
  SyncRunRecordDtoSchema,
  type PillarSyncErrorDto,
  type SyncRunRecordDto
} from '@cockpit/contracts';
import {
  createNotebookSyncState,
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  type LockableReferenceFactField,
  type LockableTaskField,
  type NotebookSyncState,
  type Pillar,
  type PillarStatusBrief,
  type ReferenceFact,
  type SourceNotebook,
  type Task
} from '@cockpit/domain';

function asSourceNotebooks(json: Prisma.JsonValue): readonly SourceNotebook[] {
  return Array.isArray(json) ? (json as unknown as readonly SourceNotebook[]) : [];
}

function asStringArray(json: Prisma.JsonValue): readonly string[] {
  return Array.isArray(json) ? (json as unknown as readonly string[]) : [];
}

export function toDomainTask(record: TaskRecord): Task {
  return createTask({
    id: record.id,
    title: record.title,
    details: record.details ?? undefined,
    subtopic: record.subtopic ?? undefined,
    priority: record.priority,
    primaryPillar: record.primaryPillar as Pillar,
    owner: record.owner,
    status: record.status,
    dueDate: record.dueDate ?? undefined,
    snoozedUntil: record.snoozedUntilIso ?? undefined,
    completedAt: record.completedAtIso ?? undefined,
    completionSource: record.completionSource ?? undefined,
    dismissedAt: record.dismissedAtIso ?? undefined,
    mergedIntoTaskId: record.mergedIntoTaskId ?? undefined,
    aliases: asStringArray(record.aliasesJson),
    lockedFields: asStringArray(record.lockedFieldsJson) as readonly LockableTaskField[],
    sourceNotebooks: asSourceNotebooks(record.sourceNotebooksJson),
    needsReview: record.needsReview,
    lastSyncedAt: record.lastSyncedAtIso,
    nextChaseDate: record.nextChaseDate ?? undefined,
    lastChasedAt: record.lastChasedAtIso ?? undefined,
    deduplicationKey: record.deduplicationKey ?? undefined
  });
}

export function toPrismaTaskData(task: Task): Prisma.TaskRecordUncheckedCreateInput {
  const valid = createTask(task);
  return {
    id: valid.id,
    title: valid.title,
    details: valid.details ?? null,
    subtopic: valid.subtopic ?? null,
    priority: valid.priority,
    primaryPillar: valid.primaryPillar,
    owner: valid.owner,
    status: valid.status,
    dueDate: valid.dueDate ?? null,
    snoozedUntil: valid.snoozedUntil ? new Date(valid.snoozedUntil) : null,
    snoozedUntilIso: valid.snoozedUntil ?? null,
    completedAt: valid.completedAt ? new Date(valid.completedAt) : null,
    completedAtIso: valid.completedAt ?? null,
    completionSource: valid.completionSource ?? null,
    dismissedAt: valid.dismissedAt ? new Date(valid.dismissedAt) : null,
    dismissedAtIso: valid.dismissedAt ?? null,
    mergedIntoTaskId: valid.mergedIntoTaskId ?? null,
    aliasesJson: [...valid.aliases] as unknown as Prisma.InputJsonValue,
    lockedFieldsJson: [...valid.lockedFields] as unknown as Prisma.InputJsonValue,
    sourceNotebooksJson: valid.sourceNotebooks.map((nb) => ({
      notebookId: nb.notebookId,
      notebookName: nb.notebookName
    })) as unknown as Prisma.InputJsonValue,
    needsReview: valid.needsReview,
    lastSyncedAt: new Date(valid.lastSyncedAt),
    lastSyncedAtIso: valid.lastSyncedAt,
    nextChaseDate: valid.nextChaseDate ?? null,
    lastChasedAt: valid.lastChasedAt ? new Date(valid.lastChasedAt) : null,
    lastChasedAtIso: valid.lastChasedAt ?? null,
    deduplicationKey: valid.deduplicationKey ?? null
  };
}

export function toDomainReferenceFact(record: ReferenceFactRecord): ReferenceFact {
  return createReferenceFact({
    id: record.id,
    category: record.category,
    label: record.label,
    value: record.value,
    subtopic: record.subtopic ?? undefined,
    primaryPillar: record.primaryPillar as Pillar,
    pinned: record.pinned,
    lockedFields: asStringArray(
      record.lockedFieldsJson
    ) as readonly LockableReferenceFactField[],
    status: record.status,
    supersededByFactId: record.supersededByFactId ?? undefined,
    supersedesFactId: record.supersedesFactId ?? undefined,
    sourceNotebooks: asSourceNotebooks(record.sourceNotebooksJson),
    lastSyncedAt: record.lastSyncedAtIso
  });
}

export function toPrismaReferenceFactData(
  fact: ReferenceFact
): Prisma.ReferenceFactRecordUncheckedCreateInput {
  const valid = createReferenceFact(fact);
  return {
    id: valid.id,
    category: valid.category,
    label: valid.label,
    value: valid.value,
    subtopic: valid.subtopic ?? null,
    primaryPillar: valid.primaryPillar,
    pinned: valid.pinned,
    lockedFieldsJson: [...valid.lockedFields] as unknown as Prisma.InputJsonValue,
    status: valid.status,
    supersededByFactId: valid.supersededByFactId ?? null,
    supersedesFactId: valid.supersedesFactId ?? null,
    sourceNotebooksJson: valid.sourceNotebooks.map((nb) => ({
      notebookId: nb.notebookId,
      notebookName: nb.notebookName
    })) as unknown as Prisma.InputJsonValue,
    lastSyncedAt: new Date(valid.lastSyncedAt),
    lastSyncedAtIso: valid.lastSyncedAt
  };
}

export function toDomainPillarStatusBrief(
  record: PillarStatusBriefRecord
): PillarStatusBrief {
  return createPillarStatusBrief({
    pillar: record.pillar as Pillar,
    summary: record.summary,
    sourceNotebooks: asSourceNotebooks(record.sourceNotebooksJson),
    lastSyncedAt: record.lastSyncedAtIso
  });
}

export function toPrismaPillarStatusBriefData(
  brief: PillarStatusBrief
): Prisma.PillarStatusBriefRecordUncheckedCreateInput {
  const valid = createPillarStatusBrief(brief);
  return {
    pillar: valid.pillar,
    summary: valid.summary,
    sourceNotebooksJson: valid.sourceNotebooks.map((nb) => ({
      notebookId: nb.notebookId,
      notebookName: nb.notebookName
    })) as unknown as Prisma.InputJsonValue,
    lastSyncedAt: new Date(valid.lastSyncedAt),
    lastSyncedAtIso: valid.lastSyncedAt
  };
}

export function toDomainNotebookSyncState(
  record: NotebookSyncStateRecord
): NotebookSyncState {
  return createNotebookSyncState({
    notebookId: record.notebookId,
    notebookName: record.notebookName,
    pillar: record.pillar as Pillar,
    updatedAt: record.updatedAtIso,
    contentSha256: record.contentSha256
  });
}

export function toPrismaNotebookSyncStateData(
  state: NotebookSyncState
): Prisma.NotebookSyncStateRecordUncheckedCreateInput {
  const valid = createNotebookSyncState(state);
  return {
    notebookId: valid.notebookId,
    notebookName: valid.notebookName,
    pillar: valid.pillar,
    updatedAt: new Date(valid.updatedAt),
    updatedAtIso: valid.updatedAt,
    contentSha256: valid.contentSha256
  };
}

export function toContractSyncRunRecord(record: SyncRunRecord): SyncRunRecordDto {
  const pillarErrors: PillarSyncErrorDto[] | undefined =
    record.pillarErrorsJson === null
      ? undefined
      : (Array.isArray(record.pillarErrorsJson)
          ? record.pillarErrorsJson.map((item) => PillarSyncErrorDtoSchema.parse(item))
          : undefined);

  return SyncRunRecordDtoSchema.parse({
    runId: record.runId,
    startedAt: record.startedAtIso,
    ...(record.finishedAtIso ? { finishedAt: record.finishedAtIso } : {}),
    status: record.status,
    pillarsChecked: record.pillarsChecked,
    tasksAdded: record.tasksAdded,
    tasksUpdated: record.tasksUpdated,
    tasksCompleted: record.tasksCompleted,
    factsAdded: record.factsAdded,
    factsUpdated: record.factsUpdated,
    factsCompleted: record.factsCompleted,
    redactionCount: record.redactionCount,
    ...(record.errorCode ? { errorCode: record.errorCode } : {}),
    ...(record.errorMessage ? { errorMessage: record.errorMessage } : {}),
    ...(record.errorSummary ? { errorSummary: record.errorSummary } : {}),
    ...(pillarErrors ? { pillarErrors } : {}),
    ...(record.remediationHint ? { remediationHint: record.remediationHint } : {}),
    notebookStates: Array.isArray(record.notebookStatesJson)
      ? record.notebookStatesJson
      : []
  });
}

export function toPrismaSyncRunData(
  run: SyncRunRecordDto
): Prisma.SyncRunRecordUncheckedCreateInput {
  const valid = SyncRunRecordDtoSchema.parse(run);
  return {
    runId: valid.runId,
    startedAt: new Date(valid.startedAt),
    startedAtIso: valid.startedAt,
    finishedAt: valid.finishedAt ? new Date(valid.finishedAt) : null,
    finishedAtIso: valid.finishedAt ?? null,
    status: valid.status,
    pillarsChecked: valid.pillarsChecked,
    tasksAdded: valid.tasksAdded,
    tasksUpdated: valid.tasksUpdated,
    tasksCompleted: valid.tasksCompleted,
    factsAdded: valid.factsAdded,
    factsUpdated: valid.factsUpdated,
    factsCompleted: valid.factsCompleted,
    redactionCount: valid.redactionCount,
    errorCode: valid.errorCode ?? null,
    errorMessage: valid.errorMessage ?? null,
    errorSummary: valid.errorSummary ?? null,
    pillarErrorsJson: valid.pillarErrors
      ? (valid.pillarErrors as unknown as Prisma.InputJsonValue)
      : undefined,
    remediationHint: valid.remediationHint ?? null,
    notebookStatesJson: valid.notebookStates as unknown as Prisma.InputJsonValue
  };
}
