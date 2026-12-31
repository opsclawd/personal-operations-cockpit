import { z } from 'zod';
import { COCKPIT_PILLARS } from '@cockpit/domain';
import { PillarStatusBriefDtoSchema, ReferenceFactCategorySchema, ReferenceFactDtoSchema, ReferenceFactIdSchema } from './reference.js';
import { CalendarDateSchema, IsoDateTimeSchema, PillarSchema } from './shared.js';
import { LockableTaskFieldSchema, TaskDtoSchema, TaskIdSchema, TaskOwnerSchema, TaskPrioritySchema } from './tasks.js';

export const SyncHealthBannerDtoSchema = z
  .object({
    state: z.enum(['healthy', 'failed', 'stale', 'never_synced']),
    lastSyncedAt: IsoDateTimeSchema.optional(),
    stalenessMinutes: z.number().int().nonnegative().optional(),
    summaryText: z.string().trim().min(1),
    remediationCommands: z.array(z.string().trim().min(1))
  })
  .strict();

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
    briefs: z.array(PillarStatusBriefDtoSchema),
    facts: z.array(ReferenceFactDtoSchema),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const HandledViewDtoSchema = z
  .object({
    generatedAt: IsoDateTimeSchema,
    snoozed: z.array(TaskDtoSchema),
    done: z.array(TaskDtoSchema),
    dismissed: z.array(TaskDtoSchema),
    merged: z.array(TaskDtoSchema),
    syncBanner: SyncHealthBannerDtoSchema
  })
  .strict();

export const CockpitTriageCommandDtoSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('COMPLETE_TASK'), taskId: TaskIdSchema }).strict(),
  z
    .object({
      type: z.literal('SNOOZE_TASK'),
      taskId: TaskIdSchema,
      snoozedUntil: IsoDateTimeSchema
    })
    .strict(),
  z.object({ type: z.literal('DISMISS_TASK'), taskId: TaskIdSchema }).strict(),
  z.object({ type: z.literal('REOPEN_TASK'), taskId: TaskIdSchema }).strict(),
  z.object({ type: z.literal('CHASED_TASK_FOLLOWUP'), taskId: TaskIdSchema }).strict(),
  z
    .object({
      type: z.literal('UPDATE_TASK_FIELDS'),
      taskId: TaskIdSchema,
      priority: TaskPrioritySchema.optional(),
      primaryPillar: PillarSchema.optional(),
      dueDate: CalendarDateSchema.nullable().optional(),
      owner: TaskOwnerSchema.optional(),
      nextChaseDate: CalendarDateSchema.optional()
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
  z.object({ type: z.literal('ACKNOWLEDGE_NEEDS_REVIEW'), taskIds: z.array(TaskIdSchema).min(1) }).strict(),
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
      value: z.string().trim().min(1).optional(),
      primaryPillar: PillarSchema.optional()
    })
    .strict(),
  z.object({ type: z.literal('ARCHIVE_REFERENCE_FACT'), factId: ReferenceFactIdSchema }).strict()
]);

export type SyncHealthBannerDto = z.infer<typeof SyncHealthBannerDtoSchema>;
export type PillarActivityTileDto = z.infer<typeof PillarActivityTileDtoSchema>;
export type MorningViewDto = z.infer<typeof MorningViewDtoSchema>;
export type AllTasksViewDto = z.infer<typeof AllTasksViewDtoSchema>;
export type ReferenceViewDto = z.infer<typeof ReferenceViewDtoSchema>;
export type HandledViewDto = z.infer<typeof HandledViewDtoSchema>;
export type CockpitTriageCommandDto = z.infer<typeof CockpitTriageCommandDtoSchema>;
