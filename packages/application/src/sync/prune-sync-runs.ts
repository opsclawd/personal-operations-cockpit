import {
  computeSyncRunPruningCutoff,
  SYNC_RUN_RETENTION_DAYS,
  type IsoDateTimeString
} from '@cockpit/domain';
import type { ISyncRunRepository } from './ports.js';

export interface PruneSyncRunsResult {
  readonly cutoff: IsoDateTimeString;
  readonly deletedCount: number;
}

export class PruneSyncRunsUseCase {
  constructor(private readonly syncRunRepository: ISyncRunRepository) {}

  async execute(
    now: IsoDateTimeString,
    retentionDays = SYNC_RUN_RETENTION_DAYS
  ): Promise<PruneSyncRunsResult> {
    const cutoff = computeSyncRunPruningCutoff(now, retentionDays);
    const deletedCount = await this.syncRunRepository.pruneSyncRunsOlderThan(cutoff);
    return Object.freeze({ cutoff, deletedCount });
  }
}
