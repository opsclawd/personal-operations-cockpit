import {
  archiveReferenceFact,
  DomainInvariantError,
  editReferenceFactFields,
  parseReferenceFactId,
  restoreReferenceFact,
  unlockReferenceFactFields,
  type EditReferenceFactPatch,
  type IsoDateTimeString,
  type LockableReferenceFactField,
  type ReferenceFact,
  type ReferenceFactId
} from '@cockpit/domain';
import type { IReferenceRepository } from './ports.js';

export class ReferenceFactCommandHandler {
  constructor(private readonly referenceRepository: IReferenceRepository) {}

  private async requireFact(factId: ReferenceFactId): Promise<ReferenceFact> {
    const validId = parseReferenceFactId(factId, 'factId');
    const fact = await this.referenceRepository.findFactById(validId);
    if (fact === null) {
      throw new DomainInvariantError(`ReferenceFact "${validId}" was not found.`);
    }
    return fact;
  }

  async editReferenceFactFields(input: {
    readonly factId: ReferenceFactId;
    readonly patch: EditReferenceFactPatch;
  }): Promise<ReferenceFact> {
    const existing = await this.requireFact(input.factId);
    const updated = editReferenceFactFields(existing, input.patch);
    await this.referenceRepository.saveFact(updated);
    return updated;
  }

  async toggleReferenceFactPin(input: {
    readonly factId: ReferenceFactId;
    readonly pinned: boolean;
  }): Promise<ReferenceFact> {
    return this.editReferenceFactFields({
      factId: input.factId,
      patch: { pinned: input.pinned }
    });
  }

  async unlockReferenceFactFields(input: {
    readonly factId: ReferenceFactId;
    readonly fields?: readonly LockableReferenceFactField[];
  }): Promise<ReferenceFact> {
    const existing = await this.requireFact(input.factId);
    const updated = unlockReferenceFactFields(existing, input.fields);
    await this.referenceRepository.saveFact(updated);
    return updated;
  }

  async archiveReferenceFact(input: {
    readonly factId: ReferenceFactId;
    readonly archivedAt?: IsoDateTimeString;
  }): Promise<ReferenceFact> {
    const existing = await this.requireFact(input.factId);
    const updated = archiveReferenceFact(existing, input.archivedAt);
    await this.referenceRepository.saveFact(updated);
    return updated;
  }

  async restoreReferenceFact(input: {
    readonly factId: ReferenceFactId;
  }): Promise<ReferenceFact> {
    const existing = await this.requireFact(input.factId);
    const updated = restoreReferenceFact(existing);
    await this.referenceRepository.saveFact(updated);
    return updated;
  }
}
