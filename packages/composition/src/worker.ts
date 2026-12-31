import {
  PruneSyncRunsUseCase,
  type ICoreRepository,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ITaskRepository,
  type PruneSyncRunsResult
} from '@cockpit/application';
import type { IsoDateTimeString } from '@cockpit/domain';
import {
  createPrismaClient,
  PrismaCoreRepository,
  PrismaReferenceRepository,
  PrismaSyncRunRepository,
  PrismaTaskRepository,
  runPgDumpBackup,
  type PgDumpBackupOptions,
  type PgDumpBackupResult
} from '@cockpit/infrastructure';

export interface WorkerCompositionRootOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly databaseUrl?: string;
}

export interface WorkerCompositionRoot {
  readonly repositories: {
    readonly coreRepository: ICoreRepository;
    readonly taskRepository: ITaskRepository;
    readonly referenceRepository: IReferenceRepository;
    readonly syncRunRepository: ISyncRunRepository;
  };
  pruneExpiredSyncRuns(
    now: IsoDateTimeString,
    retentionDays?: number
  ): Promise<PruneSyncRunsResult>;
  runDatabaseBackup(
    options: Omit<PgDumpBackupOptions, 'databaseUrl'> & { readonly databaseUrl?: string }
  ): Promise<PgDumpBackupResult>;
  close(): Promise<void>;
}

export function createWorkerCompositionRoot(
  options: WorkerCompositionRootOptions = {}
): WorkerCompositionRoot {
  const env = options.env ?? process.env;
  const databaseUrl = options.databaseUrl ?? env.DATABASE_URL;
  const prisma = createPrismaClient(databaseUrl);

  const coreRepository: ICoreRepository = new PrismaCoreRepository(prisma);
  const taskRepository: ITaskRepository = new PrismaTaskRepository(prisma);
  const referenceRepository: IReferenceRepository = new PrismaReferenceRepository(prisma);
  const syncRunRepository: ISyncRunRepository = new PrismaSyncRunRepository(prisma);
  const pruneSyncRunsUseCase = new PruneSyncRunsUseCase(syncRunRepository);

  return {
    repositories: {
      coreRepository,
      taskRepository,
      referenceRepository,
      syncRunRepository
    },
    pruneExpiredSyncRuns(
      now: IsoDateTimeString,
      retentionDays?: number
    ): Promise<PruneSyncRunsResult> {
      return pruneSyncRunsUseCase.execute(now, retentionDays);
    },
    runDatabaseBackup(
      backupOptions: Omit<PgDumpBackupOptions, 'databaseUrl'> & {
        readonly databaseUrl?: string;
      }
    ): Promise<PgDumpBackupResult> {
      return runPgDumpBackup({
        ...backupOptions,
        databaseUrl: backupOptions.databaseUrl ?? databaseUrl ?? ''
      });
    },
    async close(): Promise<void> {
      await prisma.$disconnect();
    }
  };
}
