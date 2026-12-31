import { Prisma, PrismaClient } from '@prisma/client';
import type { ICoreRepository } from '@cockpit/application';

export type PrismaExecutor = PrismaClient | Prisma.TransactionClient;

export function isPrismaClient(executor: PrismaExecutor): executor is PrismaClient {
  return '$transaction' in executor && typeof executor.$transaction === 'function';
}

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  if (databaseUrl !== undefined && databaseUrl.trim().length > 0) {
    return new PrismaClient({
      datasources: {
        db: {
          url: databaseUrl
        }
      }
    });
  }
  return new PrismaClient();
}

export class PrismaCoreRepository implements ICoreRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async ping(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
