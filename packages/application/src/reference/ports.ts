import type { ReferenceFactQueryFilterDto } from '@cockpit/contracts';
import type {
  Pillar,
  PillarStatusBrief,
  ReferenceFact,
  ReferenceFactId
} from '@cockpit/domain';

export interface IReferenceRepository {
  nextFactId(): Promise<ReferenceFactId>;
  findFactById(id: ReferenceFactId): Promise<ReferenceFact | null>;
  findFacts(filter?: ReferenceFactQueryFilterDto): Promise<readonly ReferenceFact[]>;
  saveFact(fact: ReferenceFact): Promise<void>;
  saveFacts(facts: readonly ReferenceFact[]): Promise<void>;
  findBriefByPillar(pillar: Pillar): Promise<PillarStatusBrief | null>;
  findAllBriefs(): Promise<readonly PillarStatusBrief[]>;
  saveBrief(brief: PillarStatusBrief): Promise<void>;
}
