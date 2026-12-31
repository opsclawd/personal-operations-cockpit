import { z } from 'zod';
import {
  LOCKABLE_TASK_FIELDS,
  parseTaskOwner,
  TASK_COMPLETION_SOURCES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH
} from '@cockpit/domain';
import {
  CalendarDateSchema,
  IsoDateTimeSchema,
  PillarSchema,
  SourceNotebookSchema
} from './shared.js';

export const TaskIdSchema = z.string().trim().regex(/^TSK-\d{3,}$/);
export const TaskPrioritySchema = z.enum(TASK_PRIORITIES);
export const TaskStatusSchema = z.enum(TASK_STATUSES);
export const TaskCompletionSourceSchema = z.enum(TASK_COMPLETION_SOURCES);
export const LockableTaskFieldSchema = z.enum(LOCKABLE_TASK_FIELDS);

export const TaskOwnerSchema = z
  .string()
  .transform((val, ctx) => {
    try {
      return parseTaskOwner(val);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Expected "me" or "waiting_on:<non-empty name>"'
      });
      return z.NEVER;
    }
  });

export const TaskDtoSchema = z
  .object({
    id: TaskIdSchema,
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    details: z.string().trim().min(1).optional(),
    subtopic: z.string().trim().min(1).optional(),
    priority: TaskPrioritySchema,
    primaryPillar: PillarSchema,
    owner: TaskOwnerSchema,
    status: TaskStatusSchema,
    dueDate: CalendarDateSchema.optional(),
    snoozedUntil: IsoDateTimeSchema.optional(),
    completedAt: IsoDateTimeSchema.optional(),
    completionSource: TaskCompletionSourceSchema.optional(),
    dismissedAt: IsoDateTimeSchema.optional(),
    mergedIntoTaskId: TaskIdSchema.optional(),
    aliases: z.array(z.string().trim().min(1)),
    lockedFields: z.array(LockableTaskFieldSchema),
    sourceNotebooks: z.array(SourceNotebookSchema),
    needsReview: z.boolean(),
    lastSyncedAt: IsoDateTimeSchema,
    nextChaseDate: CalendarDateSchema.optional(),
    lastChasedAt: IsoDateTimeSchema.optional(),
    deduplicationKey: z.string().trim().min(1).optional()
  })
  .strict()
  .superRefine((task, ctx) => {
    if (task.status === 'snoozed' && task.snoozedUntil === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['snoozedUntil'],
        message: 'Snoozed tasks must specify snoozedUntil'
      });
    }
    if (task.status === 'merged') {
      if (task.mergedIntoTaskId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['mergedIntoTaskId'],
          message: 'Merged tasks must specify mergedIntoTaskId'
        });
      } else if (task.mergedIntoTaskId === task.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['mergedIntoTaskId'],
          message: 'Task cannot be merged into itself'
        });
      }
    } else if (task.mergedIntoTaskId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mergedIntoTaskId'],
        message: 'mergedIntoTaskId is only valid when status is "merged"'
      });
    }
  });

export const TaskQueryFilterDtoSchema = z
  .object({
    pillar: PillarSchema.optional(),
    statuses: z.array(TaskStatusSchema).optional(),
    ownerFilter: z.enum(['all', 'me', 'waiting_on']).optional(),
    needsReview: z.boolean().optional(),
    completedSince: IsoDateTimeSchema.optional()
  })
  .strict();

export type TaskDto = z.infer<typeof TaskDtoSchema>;
export type TaskQueryFilterDto = z.infer<typeof TaskQueryFilterDtoSchema>;
