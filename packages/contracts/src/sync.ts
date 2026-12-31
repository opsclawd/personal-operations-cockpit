import { z } from 'zod';
import { SYNC_DELTA_ACTIONS, SYNC_RUN_STATUSES, TASK_TITLE_MAX_LENGTH } from '@cockpit/domain';
import {
  ReferenceFactCategorySchema,
  ReferenceFactDtoSchema,
  ReferenceFactIdSchema
} from './reference.js';
import {
  CalendarDateSchema,
  IsoDateTimeSchema,
  NotebookSyncStateSchema,
  PillarSchema,
  Sha256HexSchema,
  SourceNotebookSchema
} from './shared.js';
import {
  TaskDtoSchema,
  TaskIdSchema,
  TaskOwnerSchema,
  TaskPrioritySchema
} from './tasks.js';

export const SYNC_CONTEXT_MAX_TOKENS = 25_000;

export const SyncRunStatusSchema = z.enum(SYNC_RUN_STATUSES);
export const SyncDeltaActionSchema = z.enum(SYNC_DELTA_ACTIONS);

export const GlobalContextIndexDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    tokenBudget: z.number().int().positive().max(SYNC_CONTEXT_MAX_TOKENS),
    estimatedTokens: z.number().int().nonnegative().max(SYNC_CONTEXT_MAX_TOKENS),
    truncatedOldestCount: z.number().int().nonnegative(),
    openAndSnoozedTasks: z.array(TaskDtoSchema),
    activeReferenceFacts: z.array(ReferenceFactDtoSchema),
    dismissedAndMergedTasks: z.array(TaskDtoSchema),
    recentDoneTasks: z.array(TaskDtoSchema)
  })
  .strict();

export const SyncExtractionRequestDtoSchema = z
  .object({
    notebook: SourceNotebookSchema,
    pillar: PillarSchema,
    updatedAt: IsoDateTimeSchema,
    contentSha256: Sha256HexSchema,
    notebookContent: z.string().min(1),
    contextIndex: GlobalContextIndexDtoSchema
  })
  .strict();

export const TaskDeltaAddItemSchema = z
  .object({
    action: z.literal('ADD'),
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    details: z.string().trim().min(1).optional(),
    subtopic: z.string().trim().min(1).optional(),
    priority: TaskPrioritySchema,
    primaryPillar: PillarSchema,
    owner: TaskOwnerSchema,
    dueDate: CalendarDateSchema.optional(),
    sourceNotebooks: z.array(SourceNotebookSchema).min(1),
    deduplicationKey: z.string().trim().min(1).optional()
  })
  .strict();

export const TaskDeltaUpdateItemSchema = z
  .object({
    action: z.literal('UPDATE'),
    matchedTaskId: TaskIdSchema,
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH).optional(),
    details: z.string().trim().min(1).optional(),
    subtopic: z.string().trim().min(1).optional(),
    priority: TaskPrioritySchema.optional(),
    primaryPillar: PillarSchema.optional(),
    owner: TaskOwnerSchema.optional(),
    dueDate: CalendarDateSchema.optional(),
    sourceNotebooks: z.array(SourceNotebookSchema).optional()
  })
  .strict();

export const TaskDeltaMarkDoneItemSchema = z
  .object({
    action: z.literal('MARK_DONE'),
    matchedTaskId: TaskIdSchema,
    reason: z.string().trim().min(1).optional()
  })
  .strict();

export const TaskDeltaNoChangeItemSchema = z
  .object({
    action: z.literal('NO_CHANGE'),
    matchedTaskId: TaskIdSchema
  })
  .strict();

export const TaskDeltaItemSchema = z.discriminatedUnion('action', [
  TaskDeltaAddItemSchema,
  TaskDeltaUpdateItemSchema,
  TaskDeltaMarkDoneItemSchema,
  TaskDeltaNoChangeItemSchema
]);

export const ReferenceFactDeltaAddItemSchema = z
  .object({
    action: z.literal('ADD'),
    category: ReferenceFactCategorySchema,
    label: z.string().trim().min(1),
    value: z.string().trim().min(1),
    subtopic: z.string().trim().min(1).optional(),
    primaryPillar: PillarSchema,
    sourceNotebooks: z.array(SourceNotebookSchema).min(1)
  })
  .strict();

export const ReferenceFactDeltaUpdateItemSchema = z
  .object({
    action: z.literal('UPDATE'),
    matchedFactId: ReferenceFactIdSchema,
    category: ReferenceFactCategorySchema.optional(),
    label: z.string().trim().min(1).optional(),
    value: z.string().trim().min(1).optional(),
    subtopic: z.string().trim().min(1).optional(),
    primaryPillar: PillarSchema.optional(),
    sourceNotebooks: z.array(SourceNotebookSchema).optional()
  })
  .strict();

export const ReferenceFactDeltaSupersedeItemSchema = z
  .object({
    action: z.literal('SUPERSEDE'),
    matchedFactId: ReferenceFactIdSchema,
    category: ReferenceFactCategorySchema,
    label: z.string().trim().min(1),
    value: z.string().trim().min(1),
    subtopic: z.string().trim().min(1).optional(),
    primaryPillar: PillarSchema,
    sourceNotebooks: z.array(SourceNotebookSchema).min(1)
  })
  .strict();

export const ReferenceFactDeltaNoChangeItemSchema = z
  .object({
    action: z.literal('NO_CHANGE'),
    matchedFactId: ReferenceFactIdSchema
  })
  .strict();

export const ReferenceFactDeltaItemSchema = z.discriminatedUnion('action', [
  ReferenceFactDeltaAddItemSchema,
  ReferenceFactDeltaUpdateItemSchema,
  ReferenceFactDeltaSupersedeItemSchema,
  ReferenceFactDeltaNoChangeItemSchema
]);

export const PillarBriefDeltaSchema = z
  .object({
    pillar: PillarSchema,
    summary: z.string().trim().min(1),
    sourceNotebooks: z.array(SourceNotebookSchema).min(1)
  })
  .strict();

export const SyncDeltaEnvelopeSchema = z
  .object({
    notebookId: z.string().trim().min(1),
    pillar: PillarSchema,
    extractedAt: IsoDateTimeSchema,
    taskDeltas: z.array(TaskDeltaItemSchema),
    factDeltas: z.array(ReferenceFactDeltaItemSchema),
    pillarBrief: PillarBriefDeltaSchema.optional()
  })
  .strict();

export const PillarSyncErrorDtoSchema = z
  .object({
    pillar: PillarSchema,
    notebookId: z.string().trim().min(1).optional(),
    errorCode: z.string().trim().min(1).optional(),
    message: z.string().trim().min(1)
  })
  .strict();

export const SyncRunRecordDtoSchema = z
  .object({
    runId: z.string().trim().min(1),
    startedAt: IsoDateTimeSchema,
    finishedAt: IsoDateTimeSchema.optional(),
    status: SyncRunStatusSchema,
    pillarsChecked: z.number().int().min(0).max(6),
    tasksAdded: z.number().int().nonnegative(),
    tasksUpdated: z.number().int().nonnegative(),
    tasksCompleted: z.number().int().nonnegative(),
    factsAdded: z.number().int().nonnegative(),
    factsUpdated: z.number().int().nonnegative(),
    factsCompleted: z.number().int().nonnegative(),
    redactionCount: z.number().int().nonnegative(),
    errorCode: z.string().trim().min(1).optional(),
    errorMessage: z.string().trim().min(1).optional(),
    errorSummary: z.string().trim().min(1).optional(),
    pillarErrors: z.array(PillarSyncErrorDtoSchema).optional(),
    remediationHint: z.string().trim().min(1).optional(),
    notebookStates: z.array(NotebookSyncStateSchema)
  })
  .strict()
  .superRefine((run, ctx) => {
    if (run.status === 'running') {
      if (run.finishedAt !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['finishedAt'],
          message: 'Running SyncRun must not specify finishedAt'
        });
      }
    } else {
      if (run.finishedAt === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['finishedAt'],
          message: `Completed SyncRun with status "${run.status}" must specify finishedAt`
        });
      } else if (Date.parse(run.finishedAt) < Date.parse(run.startedAt)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['finishedAt'],
          message: 'SyncRun finishedAt must be >= startedAt'
        });
      }
    }

    if (run.status === 'failed_auth' || run.status === 'failed_extraction') {
      if (!run.errorSummary) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['errorSummary'],
          message: `Failed SyncRun with status "${run.status}" must specify errorSummary`
        });
      }
      if (!run.remediationHint) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['remediationHint'],
          message: `Failed SyncRun with status "${run.status}" must specify remediationHint`
        });
      }
    }
  });

export const SyncFailureAlertDtoSchema = z
  .object({
    runId: z.string().trim().min(1),
    occurredAt: IsoDateTimeSchema,
    errorCode: z.string().trim().min(1),
    message: z.string().trim().min(1),
    remediationCommands: z.array(z.string().trim().min(1))
  })
  .strict();

export const SecurityAlertDtoSchema = z
  .object({
    runId: z.string().trim().min(1),
    occurredAt: IsoDateTimeSchema,
    findingsCount: z.number().int().positive(),
    affectedNotebooks: z.array(SourceNotebookSchema).min(1)
  })
  .strict();

export const NlmCliCapabilitiesDtoSchema = z
  .object({
    checkedAt: IsoDateTimeSchema,
    binary: z.string().trim().min(1),
    installedVersion: z.string().trim().min(1),
    pinnedVersion: z.string().trim().min(1),
    versionMatches: z.boolean(),
    authCheckCommand: z.enum(['auth refresh', 'login --check']),
    authRefreshExitCode: z.number().int().nonnegative(),
    loginCheckExitCode: z.number().int().nonnegative(),
    invalidAuthExitCodes: z
      .object({
        authRefresh: z.number().int().positive(),
        loginCheck: z.number().int().positive()
      })
      .strict()
      .optional(),
    supportsTags: z.boolean(),
    supportsNewConversation: z.boolean(),
    supportsUpdatedAtTimestamps: z.boolean(),
    fallbackRequired: z
      .object({
        localPillarMapping: z.boolean(),
        localSha256Hashing: z.boolean()
      })
      .strict()
  })
  .strict()
  .superRefine((caps, ctx) => {
    if (caps.fallbackRequired.localPillarMapping !== !caps.supportsTags) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fallbackRequired', 'localPillarMapping'],
        message: 'fallbackRequired.localPillarMapping must equal !supportsTags'
      });
    }
    if (caps.fallbackRequired.localSha256Hashing !== !caps.supportsUpdatedAtTimestamps) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fallbackRequired', 'localSha256Hashing'],
        message: 'fallbackRequired.localSha256Hashing must equal !supportsUpdatedAtTimestamps'
      });
    }
    if (caps.versionMatches !== (caps.installedVersion === caps.pinnedVersion)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['versionMatches'],
        message: 'versionMatches must equal (installedVersion === pinnedVersion)'
      });
    }
  });

export const WorkstationScheduleConfigDtoSchema = z
  .object({
    timeZone: z.string().trim().min(1),
    times: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM 24-hour time'))
      .min(1),
    workerCommand: z.string().trim().min(1),
    workingDirectory: z.string().trim().min(1)
  })
  .strict();

export const DashboardBannerSyncFailureAlertDtoSchema = z
  .object({
    id: z.string().trim().min(1),
    alertType: z.literal('sync_failure'),
    runId: z.string().trim().min(1),
    occurredAt: IsoDateTimeSchema,
    errorCode: z.string().trim().min(1),
    message: z.string().trim().min(1),
    remediationCommands: z.array(z.string().trim().min(1))
  })
  .strict();

export const DashboardBannerSecurityAlertDtoSchema = z
  .object({
    id: z.string().trim().min(1),
    alertType: z.literal('security_findings'),
    runId: z.string().trim().min(1),
    occurredAt: IsoDateTimeSchema,
    findingsCount: z.number().int().positive(),
    affectedNotebooks: z.array(SourceNotebookSchema).min(1)
  })
  .strict();

export const DashboardBannerAlertDtoSchema = z.discriminatedUnion('alertType', [
  DashboardBannerSyncFailureAlertDtoSchema,
  DashboardBannerSecurityAlertDtoSchema
]);

export type GlobalContextIndexDto = z.infer<typeof GlobalContextIndexDtoSchema>;
export type SyncExtractionRequestDto = z.infer<typeof SyncExtractionRequestDtoSchema>;
export type TaskDeltaItemDto = z.infer<typeof TaskDeltaItemSchema>;
export type ReferenceFactDeltaItemDto = z.infer<typeof ReferenceFactDeltaItemSchema>;
export type PillarBriefDeltaDto = z.infer<typeof PillarBriefDeltaSchema>;
export type SyncDeltaEnvelopeDto = z.infer<typeof SyncDeltaEnvelopeSchema>;
export type PillarSyncErrorDto = z.infer<typeof PillarSyncErrorDtoSchema>;
export type SyncRunRecordDto = z.infer<typeof SyncRunRecordDtoSchema>;
export type SyncFailureAlertDto = z.infer<typeof SyncFailureAlertDtoSchema>;
export type SecurityAlertDto = z.infer<typeof SecurityAlertDtoSchema>;
export type NlmCliCapabilitiesDto = z.infer<typeof NlmCliCapabilitiesDtoSchema>;
export type WorkstationScheduleConfigDto = z.infer<typeof WorkstationScheduleConfigDtoSchema>;
export type DashboardBannerAlertDto = z.infer<typeof DashboardBannerAlertDtoSchema>;
