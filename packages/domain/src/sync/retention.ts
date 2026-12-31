import {
  DomainValidationError,
  parseIsoDateTime,
  type IsoDateTimeString
} from '../shared/index.js';
import { SYNC_RUN_RETENTION_DAYS } from './types.js';

const MILLIS_PER_DAY = 86_400_000;

export function computeSyncRunPruningCutoff(
  now: IsoDateTimeString,
  retentionDays = SYNC_RUN_RETENTION_DAYS
): IsoDateTimeString {
  const validNow = parseIsoDateTime(now, 'now');
  if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
    throw new DomainValidationError(
      `retentionDays must be a positive integer, received: ${String(retentionDays)}.`
    );
  }

  const cutoffMillis = Date.parse(validNow) - retentionDays * MILLIS_PER_DAY;
  return new Date(cutoffMillis).toISOString();
}
