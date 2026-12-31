import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  ExecuteCockpitTriageCommandUseCase,
  GetAllTasksViewUseCase,
  GetCockpitHealthUseCase,
  GetHandledViewUseCase,
  GetMorningViewUseCase,
  GetReferenceViewUseCase,
  InMemoryTriageUndoStore,
  ReferenceFactCommandHandler,
  TaskLifecycleCommandHandler,
  TaskMergeHandler,
  type ICoreRepository,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ITaskRepository
} from '@cockpit/application';
import {
  assertValidIanaTimeZone,
  DEFAULT_OPERATOR_TIME_ZONE,
  type IsoDateTimeString
} from '@cockpit/domain';
import {
  createPrismaClient,
  enforceSingleOperatorHttpAccess,
  parseAccessBoundaryConfig,
  PrismaCoreRepository,
  PrismaReferenceRepository,
  PrismaSyncRunRepository,
  PrismaTaskRepository,
  type AccessBoundaryConfig
} from '@cockpit/infrastructure';
import { createCockpitDashboardRoutes } from '@cockpit/presentation';

const MAX_JSON_BODY_BYTES = 1_048_576;

class PayloadTooLargeError extends Error {
  constructor(message = 'Request body too large') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        const err = new PayloadTooLargeError('Request body too large');
        fail(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      fail(err);
    });
  });
}

function parseStaleThresholdMinutes(
  env: Readonly<Record<string, string | undefined>>
): number | undefined {
  const rawMinutes = env.COCKPIT_SYNC_STALE_THRESHOLD_MINUTES;
  if (rawMinutes !== undefined && rawMinutes.trim().length > 0) {
    const parsed = Number(rawMinutes);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  const rawHours = env.COCKPIT_SYNC_STALE_THRESHOLD_HOURS;
  if (rawHours !== undefined && rawHours.trim().length > 0) {
    const parsed = Number(rawHours);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 60);
    }
  }
  return undefined;
}

export interface WebCompositionRootOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly databaseUrl?: string;
  readonly now?: () => IsoDateTimeString;
}

export interface WebCompositionRoot {
  readonly accessConfig: AccessBoundaryConfig;
  readonly repositories: {
    readonly coreRepository: ICoreRepository;
    readonly taskRepository: ITaskRepository;
    readonly referenceRepository: IReferenceRepository;
    readonly syncRunRepository: ISyncRunRepository;
  };
  start(): Promise<AddressInfo>;
  stop(): Promise<void>;
  address(): AddressInfo | null;
}

export function createWebCompositionRoot(
  options: WebCompositionRootOptions = {}
): WebCompositionRoot {
  const env = options.env ?? process.env;
  const accessConfig = parseAccessBoundaryConfig(env);
  const prisma = createPrismaClient(options.databaseUrl ?? env.DATABASE_URL);

  const coreRepository: ICoreRepository = new PrismaCoreRepository(prisma);
  const taskRepository: ITaskRepository = new PrismaTaskRepository(prisma);
  const referenceRepository: IReferenceRepository = new PrismaReferenceRepository(prisma);
  const syncRunRepository: ISyncRunRepository = new PrismaSyncRunRepository(prisma);

  const timeZone = assertValidIanaTimeZone(
    env.COCKPIT_TIME_ZONE ?? DEFAULT_OPERATOR_TIME_ZONE
  );
  const staleThresholdMinutes = parseStaleThresholdMinutes(env);

  const undoStore = new InMemoryTriageUndoStore(5_000);
  const taskLifecycleHandler = new TaskLifecycleCommandHandler(taskRepository, undoStore);
  const taskMergeHandler = new TaskMergeHandler(taskRepository);
  const referenceFactHandler = new ReferenceFactCommandHandler(referenceRepository);

  const healthUseCase = new GetCockpitHealthUseCase(coreRepository);
  const morningViewUseCase = new GetMorningViewUseCase(taskRepository, syncRunRepository);
  const allTasksViewUseCase = new GetAllTasksViewUseCase(taskRepository, syncRunRepository);
  const referenceViewUseCase = new GetReferenceViewUseCase(
    referenceRepository,
    syncRunRepository,
    taskRepository
  );
  const handledViewUseCase = new GetHandledViewUseCase(taskRepository, syncRunRepository);
  const triageCommandUseCase = new ExecuteCockpitTriageCommandUseCase(
    taskLifecycleHandler,
    taskMergeHandler,
    referenceFactHandler
  );

  const dispatchRoute = createCockpitDashboardRoutes({
    healthUseCase,
    syncRunRepository,
    morningViewUseCase,
    allTasksViewUseCase,
    referenceViewUseCase,
    handledViewUseCase,
    triageCommandUseCase,
    timeZone,
    ...(staleThresholdMinutes !== undefined ? { staleThresholdMinutes } : {}),
    ...(options.now !== undefined ? { now: options.now } : {})
  });

  const server: Server = createServer(async (req, res) => {
    if (!enforceSingleOperatorHttpAccess(req, res, accessConfig)) {
      return;
    }

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      const body = method === 'POST' ? await readRequestBody(req) : undefined;
      const response = await dispatchRoute(method, url.pathname, {
        search: url.search,
        ...(body !== undefined ? { body } : {})
      });
      res.statusCode = response.statusCode;
      res.setHeader('Content-Type', response.contentType);
      res.end(response.body);
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        const statusCode = err instanceof PayloadTooLargeError ? 413 : 500;
        const message =
          err instanceof PayloadTooLargeError ? 'Payload Too Large' : 'Internal Server Error';
        res.statusCode = statusCode;
        if (statusCode === 413) {
          res.setHeader('Connection', 'close');
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: message }));
      }
    }
  });

  return {
    accessConfig,
    repositories: {
      coreRepository,
      taskRepository,
      referenceRepository,
      syncRunRepository
    },
    start(): Promise<AddressInfo> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(accessConfig.port, accessConfig.bindHost, () => {
          server.off('error', reject);
          const addr = server.address();
          if (!addr || typeof addr === 'string') {
            reject(new Error('Expected TCP AddressInfo from HTTP server.'));
            return;
          }
          resolve(addr);
        });
      });
    },
    async stop(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
      await prisma.$disconnect();
    },
    address(): AddressInfo | null {
      const addr = server.address();
      return addr && typeof addr !== 'string' ? addr : null;
    }
  };
}
