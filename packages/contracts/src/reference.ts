import { z } from 'zod';
import {
  LOCKABLE_REFERENCE_FACT_FIELDS,
  REFERENCE_FACT_CATEGORIES,
  REFERENCE_FACT_STATUSES
} from '@cockpit/domain';
import { IsoDateTimeSchema, PillarSchema, SourceNotebookSchema } from './shared.js';

export const ReferenceFactIdSchema = z.string().trim().regex(/^REF-\d{3,}$/);
export const ReferenceFactCategorySchema = z.enum(REFERENCE_FACT_CATEGORIES);
export const ReferenceFactStatusSchema = z.enum(REFERENCE_FACT_STATUSES);
export const LockableReferenceFactFieldSchema = z.enum(LOCKABLE_REFERENCE_FACT_FIELDS);

export const ReferenceFactDtoSchema = z
  .object({
    id: ReferenceFactIdSchema,
    category: ReferenceFactCategorySchema,
    label: z.string().trim().min(1),
    value: z.string().trim().min(1),
    subtopic: z.string().trim().min(1).optional(),
    primaryPillar: PillarSchema,
    pinned: z.boolean(),
    lockedFields: z.array(LockableReferenceFactFieldSchema),
    status: ReferenceFactStatusSchema,
    supersededByFactId: ReferenceFactIdSchema.optional(),
    supersedesFactId: ReferenceFactIdSchema.optional(),
    sourceNotebooks: z.array(SourceNotebookSchema),
    lastSyncedAt: IsoDateTimeSchema
  })
  .strict()
  .superRefine((fact, ctx) => {
    if (fact.supersededByFactId === fact.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supersededByFactId'],
        message: 'ReferenceFact cannot supersede itself'
      });
    }
    if (fact.supersedesFactId === fact.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supersedesFactId'],
        message: 'ReferenceFact cannot supersede itself'
      });
    }
    if (fact.status === 'superseded' && fact.supersededByFactId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supersededByFactId'],
        message: 'Superseded ReferenceFact must specify supersededByFactId'
      });
    }
    if (fact.status !== 'superseded' && fact.supersededByFactId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supersededByFactId'],
        message: 'supersededByFactId is only valid when status is "superseded"'
      });
    }
  });

export const ReferenceFactQueryFilterDtoSchema = z
  .object({
    pillar: PillarSchema.optional(),
    statuses: z.array(ReferenceFactStatusSchema).optional(),
    category: ReferenceFactCategorySchema.optional(),
    pinnedOnly: z.boolean().optional()
  })
  .strict();

export const PillarStatusBriefDtoSchema = z
  .object({
    pillar: PillarSchema,
    summary: z.string().trim().min(1),
    sourceNotebooks: z.array(SourceNotebookSchema),
    lastSyncedAt: IsoDateTimeSchema
  })
  .strict();

export type ReferenceFactDto = z.infer<typeof ReferenceFactDtoSchema>;
export type ReferenceFactQueryFilterDto = z.infer<typeof ReferenceFactQueryFilterDtoSchema>;
export type PillarStatusBriefDto = z.infer<typeof PillarStatusBriefDtoSchema>;
