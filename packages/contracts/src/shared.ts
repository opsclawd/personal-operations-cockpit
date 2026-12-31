import { z } from 'zod';
import {
  COCKPIT_PILLARS,
  parseCalendarDate,
  parseIsoDateTime,
  parseSha256Hex
} from '@cockpit/domain';

export const PillarSchema = z.enum(COCKPIT_PILLARS);

export const CalendarDateSchema = z
  .string()
  .refine((val) => {
    try {
      parseCalendarDate(val);
      return true;
    } catch {
      return false;
    }
  }, 'Expected valid YYYY-MM-DD calendar date');

export const IsoDateTimeSchema = z
  .string()
  .refine((val) => {
    try {
      parseIsoDateTime(val);
      return true;
    } catch {
      return false;
    }
  }, 'Expected valid ISO-8601 timestamp with timezone offset');

export const Sha256HexSchema = z
  .string()
  .refine((val) => {
    try {
      parseSha256Hex(val);
      return true;
    } catch {
      return false;
    }
  }, 'Expected 64-character lowercase SHA-256 hex digest');

export const SourceNotebookSchema = z
  .object({
    notebookId: z.string().trim().min(1),
    notebookName: z.string().trim().min(1)
  })
  .strict();

export const NotebookSyncStateSchema = z
  .object({
    notebookId: z.string().trim().min(1),
    notebookName: z.string().trim().min(1),
    pillar: PillarSchema,
    updatedAt: IsoDateTimeSchema,
    contentSha256: Sha256HexSchema
  })
  .strict();

export const NotebookPillarMappingSchema = z.record(
  z.string().trim().min(1),
  PillarSchema
);

export type PillarDto = z.infer<typeof PillarSchema>;
export type SourceNotebookDto = z.infer<typeof SourceNotebookSchema>;
export type NotebookSyncStateDto = z.infer<typeof NotebookSyncStateSchema>;
