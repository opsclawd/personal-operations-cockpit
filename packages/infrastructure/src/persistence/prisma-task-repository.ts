import type { Prisma } from '@prisma/client';
import type { ITaskRepository } from '@cockpit/application';
import { TaskQueryFilterDtoSchema, type TaskQueryFilterDto } from '@cockpit/contracts';
import {
  DomainValidationError,
  parseTaskId,
  type Task,
  type TaskId
} from '@cockpit/domain';
import { toDomainTask, toPrismaTaskData } from './mappers.js';
import { isPrismaClient, type PrismaExecutor } from './prisma-client.js';

export class PrismaTaskRepository implements ITaskRepository {
  constructor(private readonly prisma: PrismaExecutor) {}

  async nextId(): Promise<TaskId> {
    const rows = await this.prisma.$queryRaw<Array<{ seq: string }>>`
      SELECT nextval('task_id_seq')::text AS seq
    `;
    const seq = rows[0]?.seq;
    if (!seq) {
      throw new Error('Failed to generate next task_id_seq value.');
    }
    return `TSK-${seq.padStart(3, '0')}`;
  }

  async findById(id: TaskId): Promise<Task | null> {
    const validId = parseTaskId(id, 'id');
    const record = await this.prisma.taskRecord.findUnique({
      where: { id: validId }
    });
    return record ? toDomainTask(record) : null;
  }

  async findAll(filter?: TaskQueryFilterDto): Promise<readonly Task[]> {
    const parsedFilter =
      filter !== undefined ? TaskQueryFilterDtoSchema.parse(filter) : undefined;

    const where: Prisma.TaskRecordWhereInput = {};
    if (parsedFilter?.pillar !== undefined) {
      where.primaryPillar = parsedFilter.pillar;
    }
    if (parsedFilter?.statuses !== undefined) {
      where.status = { in: parsedFilter.statuses };
    }
    if (parsedFilter?.ownerFilter === 'me') {
      where.owner = 'me';
    } else if (parsedFilter?.ownerFilter === 'waiting_on') {
      where.owner = { startsWith: 'waiting_on:' };
    }
    if (parsedFilter?.needsReview !== undefined) {
      where.needsReview = parsedFilter.needsReview;
    }
    if (parsedFilter?.completedSince !== undefined) {
      where.completedAt = { gte: new Date(parsedFilter.completedSince) };
    }

    const records = await this.prisma.taskRecord.findMany({
      where,
      orderBy: { id: 'asc' }
    });
    return records.map(toDomainTask);
  }

  async findByDeduplicationKey(deduplicationKey: string): Promise<Task | null> {
    if (typeof deduplicationKey !== 'string' || deduplicationKey.trim().length === 0) {
      throw new DomainValidationError('deduplicationKey must be a non-empty string.');
    }
    const record = await this.prisma.taskRecord.findUnique({
      where: { deduplicationKey: deduplicationKey.trim() }
    });
    return record ? toDomainTask(record) : null;
  }

  async save(task: Task): Promise<void> {
    const data = toPrismaTaskData(task);
    await this.prisma.taskRecord.upsert({
      where: { id: data.id },
      create: data,
      update: data
    });
  }

  async saveMany(tasks: readonly Task[]): Promise<void> {
    if (tasks.length === 0) {
      return;
    }
    const payloads = tasks.map(toPrismaTaskData);
    if (isPrismaClient(this.prisma)) {
      await this.prisma.$transaction(
        payloads.map((data) =>
          this.prisma.taskRecord.upsert({
            where: { id: data.id },
            create: data,
            update: data
          })
        )
      );
      return;
    }

    for (const data of payloads) {
      await this.prisma.taskRecord.upsert({
        where: { id: data.id },
        create: data,
        update: data
      });
    }
  }
}
