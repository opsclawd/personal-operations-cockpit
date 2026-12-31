import { z } from 'zod';
import { COCKPIT_PILLARS, TASK_TITLE_MAX_LENGTH } from '@cockpit/domain';
import {
  LockableReferenceFactFieldSchema,
  PillarStatusBriefDtoSchema,
  ReferenceFactCategorySchema,
  ReferenceFactDtoSchema,
  ReferenceFactIdSchema
} from './reference.js';
import {
  PillarSyncErrorDtoSchema
} from './sync.js';
import { CalendarDateSchema, IsoDateTimeSchema, PillarSchema } from './shared.js';
import { LockableTaskFieldSchema, TaskDtoSchema, TaskIdSchema, TaskOwnerSchema, TaskPrioritySchema } from './tasks.js';

export const SyncDeltaSummaryDtoSchema = z
  .object({
    pillarsChecked: z.number().int().min(0).max(6),
    tasksAdded: z.number().int().nonnegative(),
    tasksUpdated: z.number().int().nonnegative(),
    tasksCompleted: z.number().int().nonnegative(),
    factsAdded: z.number().int().nonnegative(),
    factsUpdated: z.number().int().nonnegative(),
    factsCompleted: z.number().int().nonnegative()
  })
  .strict();

export const SyncFailureKindSchema = z.enum(['failed_auth', 'failed_extraction']);

export const SyncHealthBannerDtoSchema = z
  .object({
    state: z.enum(['healthy', 'failed', 'stale', 'never_synced']),
    failureKind: SyncFailureKindSchema.optional(),
    lastSyncedAt: IsoDateTimeSchema.optional(),
    lastSuccessfulSyncAt: IsoDateTimeSchema.optional(),
    stalenessMinutes: z.number().int().nonnegative().optional(),
    summaryText: z.string().trim().min(1),
    deltaSummary: SyncDeltaSummaryDtoSchema.optional(),
    pillarErrors: z.array(PillarSyncErrorDtoSchema).optional(),
    remediationCommands: z.array(z.string().trim().min(1))
  })
  .strict()
  .superRefine((banner, ctx) => {
    if (banner.state === 'failed') {
      if (banner.failureKind === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['failureKind'],
          message: 'SyncHealthBannerDto with state "failed" must specify failureKind.'
        });
      }
      if (banner.failureKind === 'failed_extraction' && banner.remediationCommands.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['remediationCommands'],
          message: 'SyncHealthBannerDto with failureKind "failed_extraction" must not include remediationCommands.'
        });
      }
      if (banner.failureKind === 'failed_auth' && banner.remediationCommands.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['remediationCommands'],
          message: 'SyncHealthBannerDto with failureKind "failed_auth" must include remediationCommands.'
        });
      }
    } else {
      if (banner.failureKind !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['failureKind'],
          message: `SyncHealthBannerDto with state "${banner.state}" must not specify failureKind.`
        });
      }
      if (banner.pillarErrors !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pillarErrors'],
          message: `SyncHealthBannerDto with state "${banner.state}" must not specify pillarErrors.`
        });
      }
    }

    if (banner.state === 'healthy') {
      if (banner.lastSyncedAt === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastSyncedAt'],
          message: 'SyncHealthBannerDto with state "healthy" must specify lastSyncedAt.'
        });
      }
      if (banner.lastSuccessfulSyncAt === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastSuccessfulSyncAt'],
          message: 'SyncHealthBannerDto with state "healthy" must specify lastSuccessfulSyncAt.'
        });
      }
      if (banner.stalenessMinutes === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['stalenessMinutes'],
          message: 'SyncHealthBannerDto with state "healthy" must specify stalenessMinutes.'
        });
      }
      if (banner.deltaSummary === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['deltaSummary'],
          message: 'SyncHealthBannerDto with state "healthy" must specify deltaSummary.'
        });
      }
      if (banner.remediationCommands.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['remediationCommands'],
          message: 'SyncHealthBannerDto with state "healthy" must not include remediationCommands.'
        });
      }
    }

    if (banner.state === 'never_synced') {
      if (banner.lastSyncedAt !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastSyncedAt'],
          message: 'SyncHealthBannerDto with state "never_synced" must not specify lastSyncedAt.'
        });
      }
      if (banner.lastSuccessfulSyncAt !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastSuccessfulSyncAt'],
          message: 'SyncHealthBannerDto with state "never_synced" must not specify lastSuccessfulSyncAt.'
        });
      }
      if (banner.stalenessMinutes !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['stalenessMinutes'],
          message: 'SyncHealthBannerDto with state "never_synced" must not specify stalenessMinutes.'
        });
      }
      if (banner.deltaSummary !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['deltaSummary'],
          message: 'SyncHealthBannerDto with state "never_synced" must not specify deltaSummary.'
        });
      }
      if (banner.remediationCommands.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['remediationCommands'],
          message: 'SyncHealthBannerDto with state "never_synced" must not include remediationCommands.'
        });
      }
    }
  });

export const PillarActivityTileDtoSchema = z
  .object({
    pillar: PillarSchema,
    statusLine: z.string().trim().min(1),
    isNeglected: z.boolean(),
    suggestedNextTaskId: TaskIdSchema.optional(),
    suggestedNextTaskTitle: z.string().trim().min(1).optional()
  })
  .strict();

export const MorningViewDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    needsReviewCount: z.number().int().nonnegative(),
    nowTasks: z.array(TaskDtoSchema).max(3),
    chaseTodayTasks: z.array(TaskDtoSchema),
    upcomingChaseSummary: z.array(
      z
        .object({
          taskId: TaskIdSchema,
          delegateName: z.string().trim().min(1),
          nextChaseDate: CalendarDateSchema
        })
        .strict()
    ),
    comingUpTasks: z.array(TaskDtoSchema),
    pillarActivityGrid: z.array(PillarActivityTileDtoSchema).length(COCKPIT_PILLARS.length),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const AllTasksViewDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    needsReviewCount: z.number().int().nonnegative(),
    doTheseFirst: z.array(TaskDtoSchema).max(5),
    dueWithin14Days: z.array(TaskDtoSchema),
    openTasks: z.array(TaskDtoSchema),
    mergeCandidates: z.array(TaskDtoSchema),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const ReferenceViewDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    needsReviewCount: z.number().int().nonnegative(),
    briefs: z.array(PillarStatusBriefDtoSchema),
    facts: z.array(ReferenceFactDtoSchema),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const HandledViewDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    needsReviewCount: z.number().int().nonnegative(),
    snoozed: z.array(TaskDtoSchema),
    done: z.array(TaskDtoSchema),
    dismissed: z.array(TaskDtoSchema),
    merged: z.array(TaskDtoSchema),
    mergedParentTitles: z.record(TaskIdSchema, z.string().trim().min(1)).optional(),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const SnoozePresetSchema = z.enum(['tomorrow', 'next_week', 'morning_not_now']);

export const CockpitTriageCommandDtoSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('COMPLETE_TASK'), taskId: TaskIdSchema }).strict(),
    z
      .object({
        type: z.literal('SNOOZE_TASK'),
        taskId: TaskIdSchema,
        snoozedUntil: IsoDateTimeSchema.optional(),
        preset: SnoozePresetSchema.optional(),
        wakeDate: CalendarDateSchema.optional()
      })
      .strict(),
    z.object({ type: z.literal('DISMISS_TASK'), taskId: TaskIdSchema }).strict(),
    z.object({ type: z.literal('REOPEN_TASK'), taskId: TaskIdSchema }).strict(),
    z.object({ type: z.literal('CHASED_TASK_FOLLOWUP'), taskId: TaskIdSchema }).strict(),
    z
      .object({
        type: z.literal('UNDO_TASK_TRIAGE'),
        token: z.string().trim().min(1)
      })
      .strict(),
    z
      .object({
        type: z.literal('UPDATE_TASK_FIELDS'),
        taskId: TaskIdSchema,
        title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH).optional(),
        details: z.string().trim().min(1).nullable().optional(),
        subtopic: z.string().trim().min(1).nullable().optional(),
        priority: TaskPrioritySchema.optional(),
        primaryPillar: PillarSchema.optional(),
        dueDate: CalendarDateSchema.nullable().optional(),
        owner: TaskOwnerSchema.optional(),
        nextChaseDate: CalendarDateSchema.nullable().optional()
      })
      .strict(),
    z
      .object({
        type: z.literal('UNLOCK_TASK_FIELDS'),
        taskId: TaskIdSchema,
        fields: z.array(LockableTaskFieldSchema).optional()
      })
      .strict(),
    z
      .object({
        type: z.literal('MERGE_TASK'),
        sourceTaskId: TaskIdSchema,
        targetTaskId: TaskIdSchema
      })
      .strict(),
    z.object({ type: z.literal('UNMERGE_TASK'), taskId: TaskIdSchema }).strict(),
    z
      .object({
        type: z.literal('ACKNOWLEDGE_NEEDS_REVIEW'),
        taskIds: z.array(TaskIdSchema).min(1)
      })
      .strict(),
    z
      .object({
        type: z.literal('TOGGLE_REFERENCE_FACT_PIN'),
        factId: ReferenceFactIdSchema,
        pinned: z.boolean()
      })
      .strict(),
    z
      .object({
        type: z.literal('UPDATE_REFERENCE_FACT'),
        factId: ReferenceFactIdSchema,
        category: ReferenceFactCategorySchema.optional(),
        label: z.string().trim().min(1).optional(),
        value: z.string().trim().min(1).optional(),
        subtopic: z.string().trim().min(1).nullable().optional(),
        primaryPillar: PillarSchema.optional(),
        pinned: z.boolean().optional()
      })
      .strict(),
    z
      .object({
        type: z.literal('UNLOCK_REFERENCE_FACT_FIELDS'),
        factId: ReferenceFactIdSchema,
        fields: z.array(LockableReferenceFactFieldSchema).optional()
      })
      .strict(),
    z.object({ type: z.literal('ARCHIVE_REFERENCE_FACT'), factId: ReferenceFactIdSchema }).strict(),
    z.object({ type: z.literal('RESTORE_REFERENCE_FACT'), factId: ReferenceFactIdSchema }).strict()
  ])
  .superRefine((cmd, ctx) => {
    if (cmd.type === 'SNOOZE_TASK') {
      const targetCount =
        Number(cmd.snoozedUntil !== undefined) +
        Number(cmd.preset !== undefined) +
        Number(cmd.wakeDate !== undefined);

      if (targetCount !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'SNOOZE_TASK must specify exactly one of snoozedUntil, preset, or wakeDate.'
        });
      }
    }
  });

export type SnoozePresetDto = z.infer<typeof SnoozePresetSchema>;

export type SyncDeltaSummaryDto = z.infer<typeof SyncDeltaSummaryDtoSchema>;
export type SyncFailureKindDto = z.infer<typeof SyncFailureKindSchema>;
export type SyncHealthBannerDto = z.infer<typeof SyncHealthBannerDtoSchema>;
export type PillarActivityTileDto = z.infer<typeof PillarActivityTileDtoSchema>;
export type MorningViewDto = z.infer<typeof MorningViewDtoSchema>;
export type AllTasksViewDto = z.infer<typeof AllTasksViewDtoSchema>;
export type ReferenceViewDto = z.infer<typeof ReferenceViewDtoSchema>;
export type HandledViewDto = z.infer<typeof HandledViewDtoSchema>;
export type CockpitTriageCommandDto = z.infer<typeof CockpitTriageCommandDtoSchema>;
