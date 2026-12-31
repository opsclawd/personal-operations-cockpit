import type { Prisma } from '@prisma/client';
import type { IReferenceRepository } from '@cockpit/application';
import {
  ReferenceFactQueryFilterDtoSchema,
  type ReferenceFactQueryFilterDto
} from '@cockpit/contracts';
import {
  parsePillar,
  parseReferenceFactId,
  type Pillar,
  type PillarStatusBrief,
  type ReferenceFact,
  type ReferenceFactId
} from '@cockpit/domain';
import {
  toDomainPillarStatusBrief,
  toDomainReferenceFact,
  toPrismaPillarStatusBriefData,
  toPrismaReferenceFactData
} from './mappers.js';
import { isPrismaClient, type PrismaExecutor } from './prisma-client.js';

export class PrismaReferenceRepository implements IReferenceRepository {
  constructor(private readonly prisma: PrismaExecutor) {}

  async nextFactId(): Promise<ReferenceFactId> {
    const rows = await this.prisma.$queryRaw<Array<{ seq: string }>>`
      SELECT nextval('reference_fact_id_seq')::text AS seq
    `;
    const seq = rows[0]?.seq;
    if (!seq) {
      throw new Error('Failed to generate next reference_fact_id_seq value.');
    }
    return `REF-${seq.padStart(3, '0')}`;
  }

  async findFactById(id: ReferenceFactId): Promise<ReferenceFact | null> {
    const validId = parseReferenceFactId(id, 'id');
    const record = await this.prisma.referenceFactRecord.findUnique({
      where: { id: validId }
    });
    return record ? toDomainReferenceFact(record) : null;
  }

  async findFacts(
    filter?: ReferenceFactQueryFilterDto
  ): Promise<readonly ReferenceFact[]> {
    const parsedFilter =
      filter !== undefined ? ReferenceFactQueryFilterDtoSchema.parse(filter) : undefined;

    const where: Prisma.ReferenceFactRecordWhereInput = {};
    if (parsedFilter?.pillar !== undefined) {
      where.primaryPillar = parsedFilter.pillar;
    }
    if (parsedFilter?.statuses !== undefined) {
      where.status = { in: parsedFilter.statuses };
    }
    if (parsedFilter?.category !== undefined) {
      where.category = parsedFilter.category;
    }
    if (parsedFilter?.pinnedOnly) {
      where.pinned = true;
    }

    const records = await this.prisma.referenceFactRecord.findMany({
      where,
      orderBy: { id: 'asc' }
    });
    return records.map(toDomainReferenceFact);
  }

  async saveFact(fact: ReferenceFact): Promise<void> {
    const data = toPrismaReferenceFactData(fact);
    await this.prisma.referenceFactRecord.upsert({
      where: { id: data.id },
      create: data,
      update: data
    });
  }

  async saveFacts(facts: readonly ReferenceFact[]): Promise<void> {
    if (facts.length === 0) {
      return;
    }
    const payloads = facts.map(toPrismaReferenceFactData);
    if (isPrismaClient(this.prisma)) {
      await this.prisma.$transaction(
        payloads.map((data) =>
          this.prisma.referenceFactRecord.upsert({
            where: { id: data.id },
            create: data,
            update: data
          })
        )
      );
      return;
    }

    for (const data of payloads) {
      await this.prisma.referenceFactRecord.upsert({
        where: { id: data.id },
        create: data,
        update: data
      });
    }
  }

  async findBriefByPillar(pillar: Pillar): Promise<PillarStatusBrief | null> {
    const validPillar = parsePillar(pillar, 'pillar');
    const record = await this.prisma.pillarStatusBriefRecord.findUnique({
      where: { pillar: validPillar }
    });
    return record ? toDomainPillarStatusBrief(record) : null;
  }

  async findAllBriefs(): Promise<readonly PillarStatusBrief[]> {
    const records = await this.prisma.pillarStatusBriefRecord.findMany({
      orderBy: { pillar: 'asc' }
    });
    return records.map(toDomainPillarStatusBrief);
  }

  async saveBrief(brief: PillarStatusBrief): Promise<void> {
    const data = toPrismaPillarStatusBriefData(brief);
    await this.prisma.pillarStatusBriefRecord.upsert({
      where: { pillar: data.pillar },
      create: data,
      update: data
    });
  }
}
