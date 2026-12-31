import {
  CollectChangedNotebooksUseCase,
  OrchestrateDeltaSyncUseCase,
  PruneSyncRunsUseCase,
  RunSyncPreflightAuthUseCase,
  type CollectChangedNotebooksInput,
  type CollectChangedNotebooksResult,
  type IAlertChannelPort,
  type ICoreRepository,
  type IKnowledgeSourcePort,
  type IReferenceRepository,
  type ISyncLogger,
  type ISyncRunRepository,
  type ITaskExtractorPort,
  type ITaskRepository,
  type OrchestrateDeltaSyncInput,
  type OrchestrateDeltaSyncResult,
  type PruneSyncRunsResult,
  type RunSyncPreflightAuthInput,
  type RunSyncPreflightAuthResult
} from '@cockpit/application';
import type { IsoDateTimeString, NotebookPillarMapping } from '@cockpit/domain';
import {
  AgyCliExtractorAdapter,
  CompositeAlertChannelAdapter,
  createPrismaClient,
  DashboardBannerAlertAdapter,
  NlmCliAdapter,
  parseNotebookPillarMappingFromEnv,
  PrismaCoreRepository,
  PrismaDashboardAlertStore,
  PrismaReferenceRepository,
  PrismaSyncRunRepository,
  PrismaSyncTransactionManager,
  PrismaTaskRepository,
  runPgDumpBackup,
  WebhookAlertAdapter,
  type PgDumpBackupOptions,
  type PgDumpBackupResult
} from '@cockpit/infrastructure';

export interface WorkerCompositionRootOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly databaseUrl?: string;
  readonly knowledgeSource?: IKnowledgeSourcePort;
  readonly taskExtractor?: ITaskExtractorPort;
  readonly alertChannel?: IAlertChannelPort;
  readonly fallbackPillarMap?: NotebookPillarMapping;
  readonly now?: () => IsoDateTimeString;
  readonly timeZone?: string;
  readonly logger?: ISyncLogger;
}

export interface WorkerCompositionRoot {
  readonly repositories: {
    readonly coreRepository: ICoreRepository;
    readonly taskRepository: ITaskRepository;
    readonly referenceRepository: IReferenceRepository;
    readonly syncRunRepository: ISyncRunRepository;
  };
  readonly adapters: {
    readonly knowledgeSource: IKnowledgeSourcePort;
    readonly taskExtractor: ITaskExtractorPort;
    readonly alertChannel: IAlertChannelPort;
    readonly dashboardBannerAdapter: DashboardBannerAlertAdapter;
    readonly webhookAlertAdapter: WebhookAlertAdapter;
  };
  runPreflightAuth(input: RunSyncPreflightAuthInput): Promise<RunSyncPreflightAuthResult>;
  collectChangedNotebooks(
    input: CollectChangedNotebooksInput
  ): Promise<CollectChangedNotebooksResult>;
  runSyncPipeline(input: OrchestrateDeltaSyncInput): Promise<OrchestrateDeltaSyncResult>;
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

  const dashboardAlertStore = new PrismaDashboardAlertStore(prisma);
  const dashboardBannerAdapter = new DashboardBannerAlertAdapter(dashboardAlertStore);
  const webhookAlertAdapter = new WebhookAlertAdapter({ env });
  const alertChannel: IAlertChannelPort =
    options.alertChannel ??
    new CompositeAlertChannelAdapter([dashboardBannerAdapter, webhookAlertAdapter]);

  const fallbackPillarMap =
    options.fallbackPillarMap ?? parseNotebookPillarMappingFromEnv(env);

  const knowledgeSource: IKnowledgeSourcePort =
    options.knowledgeSource ??
    new NlmCliAdapter({
      binary: env.NLM_CLI_BINARY,
      chromeProfileDir: env.NLM_CHROME_PROFILE_DIR,
      fallbackPillarMap,
      now: options.now
    });

  const taskExtractor: ITaskExtractorPort =
    options.taskExtractor ?? new AgyCliExtractorAdapter({ env });

  const transactionManager = new PrismaSyncTransactionManager(prisma);
  const pruneSyncRunsUseCase = new PruneSyncRunsUseCase(syncRunRepository);
  const runSyncPreflightAuthUseCase = new RunSyncPreflightAuthUseCase({
    knowledgeSource,
    syncRunRepository,
    alertChannel,
    now: options.now
  });
  const collectChangedNotebooksUseCase = new CollectChangedNotebooksUseCase({
    knowledgeSource,
    now: options.now
  });
  const orchestrateDeltaSyncUseCase = new OrchestrateDeltaSyncUseCase({
    knowledgeSource,
    taskExtractor,
    taskRepository,
    referenceRepository,
    syncRunRepository,
    alertChannel,
    transactionManager,
    fallbackPillarMap,
    now: options.now,
    timeZone: options.timeZone,
    logger: options.logger
  });

  return {
    repositories: {
      coreRepository,
      taskRepository,
      referenceRepository,
      syncRunRepository
    },
    adapters: {
      knowledgeSource,
      taskExtractor,
      alertChannel,
      dashboardBannerAdapter,
      webhookAlertAdapter
    },
    runPreflightAuth(input: RunSyncPreflightAuthInput): Promise<RunSyncPreflightAuthResult> {
      return runSyncPreflightAuthUseCase.execute(input);
    },
    collectChangedNotebooks(
      input: CollectChangedNotebooksInput
    ): Promise<CollectChangedNotebooksResult> {
      return collectChangedNotebooksUseCase.execute(input);
    },
    runSyncPipeline(input: OrchestrateDeltaSyncInput): Promise<OrchestrateDeltaSyncResult> {
      return orchestrateDeltaSyncUseCase.execute(input);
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
