import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  GetCockpitHealthUseCase,
  type ICoreRepository,
  type IReferenceRepository,
  type ISyncRunRepository,
  type ITaskRepository
} from '@cockpit/application';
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

export interface WebCompositionRootOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly databaseUrl?: string;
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

  const healthUseCase = new GetCockpitHealthUseCase(coreRepository);
  const dispatchRoute = createCockpitDashboardRoutes({
    healthUseCase,
    syncRunRepository
  });

  const server: Server = createServer(async (req, res) => {
    if (!enforceSingleOperatorHttpAccess(req, res, accessConfig)) {
      return;
    }

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const response = await dispatchRoute(req.method ?? 'GET', url.pathname);
      res.statusCode = response.statusCode;
      res.setHeader('Content-Type', response.contentType);
      res.end(response.body);
    } catch {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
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
