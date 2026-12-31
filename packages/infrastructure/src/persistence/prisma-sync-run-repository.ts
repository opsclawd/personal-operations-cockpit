import type { ISyncRunRepository, SyncLeaseAcquisitionResult } from '@cockpit/application';
import { SyncRunRecordDtoSchema, type SyncRunRecordDto } from '@cockpit/contracts';
import {
  DomainInvariantError,
  DomainValidationError,
  parseIsoDateTime,
  SYNC_RUN_STALE_TIMEOUT_MINUTES,
  type IsoDateTimeString,
  type NotebookSyncState
} from '@cockpit/domain';
import {
  toContractSyncRunRecord,
  toDomainNotebookSyncState,
  toPrismaNotebookSyncStateData,
  toPrismaSyncRunData
} from './mappers.js';
import { isPrismaClient, type PrismaExecutor } from './prisma-client.js';

const GLOBAL_SYNC_LEASE_KEY = 'global-sync-lease';
const SYNC_LEASE_ADVISORY_LOCK_ID = 72839104;

function requireNonEmptyId(value: string, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainValidationError(`${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

export class PrismaSyncRunRepository implements ISyncRunRepository {
  constructor(private readonly prisma: PrismaExecutor) {}

  async findNotebookSyncState(notebookId: string): Promise<NotebookSyncState | null> {
    const validId = requireNonEmptyId(notebookId, 'notebookId');
    const record = await this.prisma.notebookSyncStateRecord.findUnique({
      where: { notebookId: validId }
    });
    return record ? toDomainNotebookSyncState(record) : null;
  }

  async findAllNotebookSyncStates(): Promise<readonly NotebookSyncState[]> {
    const records = await this.prisma.notebookSyncStateRecord.findMany({
      orderBy: { notebookId: 'asc' }
    });
    return records.map(toDomainNotebookSyncState);
  }

  async saveNotebookSyncState(state: NotebookSyncState): Promise<void> {
    const data = toPrismaNotebookSyncStateData(state);
    await this.prisma.notebookSyncStateRecord.upsert({
      where: { notebookId: data.notebookId },
      create: data,
      update: data
    });
  }

  async recordSyncRun(run: SyncRunRecordDto): Promise<void> {
    const validRun = SyncRunRecordDtoSchema.parse(run);
    const data = toPrismaSyncRunData(validRun);

    const runInScope = async (tx: PrismaExecutor): Promise<void> => {
      const existing = await tx.syncRunRecord.findUnique({
        where: { runId: validRun.runId }
      });

      if (!existing) {
        await tx.syncRunRecord.create({ data });
        return;
      }

      if (existing.status === 'running' && validRun.status !== 'running') {
        await tx.syncRunRecord.update({
          where: { runId: validRun.runId },
          data: {
            finishedAt: data.finishedAt,
            finishedAtIso: data.finishedAtIso,
            status: data.status,
            pillarsChecked: data.pillarsChecked,
            tasksAdded: data.tasksAdded,
            tasksUpdated: data.tasksUpdated,
            tasksCompleted: data.tasksCompleted,
            factsAdded: data.factsAdded,
            factsUpdated: data.factsUpdated,
            factsCompleted: data.factsCompleted,
            redactionCount: data.redactionCount,
            errorCode: data.errorCode,
            errorMessage: data.errorMessage,
            errorSummary: data.errorSummary,
            pillarErrorsJson: data.pillarErrorsJson,
            remediationHint: data.remediationHint,
            notebookStatesJson: data.notebookStatesJson
          }
        });
        return;
      }

      throw new DomainInvariantError(
        `SyncRun "${validRun.runId}" is already recorded with status "${existing.status}" and cannot be modified in the append-only audit store.`
      );
    };

    if (isPrismaClient(this.prisma)) {
      await this.prisma.$transaction(runInScope);
    } else {
      await runInScope(this.prisma);
    }
  }

  async findSyncRunById(runId: string): Promise<SyncRunRecordDto | null> {
    const validId = requireNonEmptyId(runId, 'runId');
    const record = await this.prisma.syncRunRecord.findUnique({
      where: { runId: validId }
    });
    return record ? toContractSyncRunRecord(record) : null;
  }

  async listSyncRuns(limit = 50): Promise<readonly SyncRunRecordDto[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new DomainValidationError(
        `limit must be a positive integer, received: ${String(limit)}.`
      );
    }
    const records = await this.prisma.syncRunRecord.findMany({
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit
    });
    return records.map(toContractSyncRunRecord);
  }

  async findLatestSyncRun(): Promise<SyncRunRecordDto | null> {
    const record = await this.prisma.syncRunRecord.findFirst({
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }]
    });
    return record ? toContractSyncRunRecord(record) : null;
  }

  async findLatestSuccessfulSyncRun(): Promise<SyncRunRecordDto | null> {
    const record = await this.prisma.syncRunRecord.findFirst({
      where: { status: 'succeeded' },
      orderBy: [{ finishedAt: { sort: 'desc', nulls: 'last' } }, { startedAt: 'desc' }]
    });
    return record ? toContractSyncRunRecord(record) : null;
  }

  async pruneSyncRunsOlderThan(cutoff: IsoDateTimeString): Promise<number> {
    const validCutoff = parseIsoDateTime(cutoff, 'cutoff');
    const result = await this.prisma.syncRunRecord.deleteMany({
      where: {
        startedAt: {
          lt: new Date(validCutoff)
        }
      }
    });
    return result.count;
  }

  async acquireSyncLease(
    runId: string,
    now: IsoDateTimeString,
    staleTimeoutMinutes = SYNC_RUN_STALE_TIMEOUT_MINUTES
  ): Promise<SyncLeaseAcquisitionResult> {
    const validRunId = requireNonEmptyId(runId, 'runId');
    const validNow = parseIsoDateTime(now, 'now');
    if (!Number.isInteger(staleTimeoutMinutes) || staleTimeoutMinutes <= 0) {
      throw new DomainValidationError(
        `staleTimeoutMinutes must be a positive integer, received: ${String(staleTimeoutMinutes)}.`
      );
    }

    const nowDate = new Date(validNow);
    const staleBefore = new Date(nowDate.getTime() - staleTimeoutMinutes * 60_000);
    const leaseExpiresAt = new Date(nowDate.getTime() + staleTimeoutMinutes * 60_000);

    const runInScope = async (tx: PrismaExecutor): Promise<SyncLeaseAcquisitionResult> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SYNC_LEASE_ADVISORY_LOCK_ID})`;

      const staleRuns = await tx.syncRunRecord.findMany({
        where: {
          status: 'running',
          startedAt: { lt: staleBefore }
        },
        select: { runId: true }
      });

      const expiredStaleRunIds = staleRuns.map((r) => r.runId);
      if (expiredStaleRunIds.length > 0) {
        await tx.syncRunRecord.updateMany({
          where: {
            runId: { in: expiredStaleRunIds },
            status: 'running'
          },
          data: {
            status: 'failed_extraction',
            finishedAt: nowDate,
            finishedAtIso: validNow,
            errorSummary: `Sync run abandoned after exceeding ${staleTimeoutMinutes}-minute stale lease timeout.`,
            remediationHint: 'Inspect sync worker logs and re-run sync.'
          }
        });
      }

      const activeLease = await tx.syncLeaseRecord.findUnique({
        where: { leaseKey: GLOBAL_SYNC_LEASE_KEY }
      });

      if (
        activeLease &&
        activeLease.runId !== validRunId &&
        activeLease.expiresAt.getTime() > nowDate.getTime()
      ) {
        return Object.freeze({
          acquired: false,
          expiredStaleRunIds: Object.freeze(expiredStaleRunIds)
        });
      }

      await tx.syncLeaseRecord.upsert({
        where: { leaseKey: GLOBAL_SYNC_LEASE_KEY },
        create: {
          leaseKey: GLOBAL_SYNC_LEASE_KEY,
          runId: validRunId,
          acquiredAt: nowDate,
          expiresAt: leaseExpiresAt
        },
        update: {
          runId: validRunId,
          acquiredAt: nowDate,
          expiresAt: leaseExpiresAt
        }
      });

      return Object.freeze({
        acquired: true,
        expiredStaleRunIds: Object.freeze(expiredStaleRunIds)
      });
    };

    return isPrismaClient(this.prisma)
      ? this.prisma.$transaction(runInScope)
      : runInScope(this.prisma);
  }

  async releaseSyncLease(runId: string): Promise<void> {
    const validRunId = requireNonEmptyId(runId, 'runId');
    await this.prisma.syncLeaseRecord.deleteMany({
      where: {
        leaseKey: GLOBAL_SYNC_LEASE_KEY,
        runId: validRunId
      }
    });
  }
}
