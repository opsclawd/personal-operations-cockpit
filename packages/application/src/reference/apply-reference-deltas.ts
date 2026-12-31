import {
  reduceReferenceFactSyncDelta,
  type IsoDateTimeString,
  type LockableReferenceFactField,
  type ReduceReferenceFactDeltaResult,
  type ReferenceFact,
  type ReferenceFactId,
  type ReferenceFactSyncDelta
} from '@cockpit/domain';
import type { IReferenceRepository } from './ports.js';

export interface ApplyReferenceSyncDeltasInput {
  readonly deltas: readonly ReferenceFactSyncDelta[];
  readonly syncedAt: IsoDateTimeString;
}

export interface ApplyReferenceSyncDeltasResult {
  readonly savedFacts: readonly ReferenceFact[];
  readonly outcomes: readonly ReduceReferenceFactDeltaResult['outcome'][];
  readonly strippedLockedFieldsByFactId: Readonly<
    Record<ReferenceFactId, readonly LockableReferenceFactField[]>
  >;
}

export class ApplyReferenceSyncDeltasUseCase {
  constructor(private readonly referenceRepository: IReferenceRepository) {}

  async execute(
    input: ApplyReferenceSyncDeltasInput
  ): Promise<ApplyReferenceSyncDeltasResult> {
    const existingFacts = await this.referenceRepository.findFacts();
    const factsById = new Map<ReferenceFactId, ReferenceFact>(
      existingFacts.map((f) => [f.id, f])
    );
    const modifiedIds = new Set<ReferenceFactId>();
    const outcomes: ReduceReferenceFactDeltaResult['outcome'][] = [];
    const strippedMap: Record<ReferenceFactId, readonly LockableReferenceFactField[]> = {};

    for (const delta of input.deltas) {
      let preallocatedId: ReferenceFactId | undefined;
      if (delta.action === 'ADD' || delta.action === 'SUPERSEDE') {
        preallocatedId = await this.referenceRepository.nextFactId();
      }

      const result = reduceReferenceFactSyncDelta(factsById, delta, {
        syncedAt: input.syncedAt,
        allocateFactId: () => {
          if (preallocatedId === undefined) {
            throw new Error('Unexpected reference fact ID allocation request.');
          }
          return preallocatedId;
        }
      });

      outcomes.push(result.outcome);
      if (result.supersededTarget !== undefined) {
        factsById.set(result.supersededTarget.id, result.supersededTarget);
        modifiedIds.add(result.supersededTarget.id);
      }
      if (result.fact !== null) {
        factsById.set(result.fact.id, result.fact);
        modifiedIds.add(result.fact.id);
        if (result.strippedLockedFields.length > 0) {
          const existing = strippedMap[result.fact.id] ?? [];
          const merged = Array.from(
            new Set([...existing, ...result.strippedLockedFields])
          );
          strippedMap[result.fact.id] = Object.freeze(merged);
        }
      }
    }

    const savedFacts = Array.from(modifiedIds).map(
      (id) => factsById.get(id) as ReferenceFact
    );
    if (savedFacts.length > 0) {
      await this.referenceRepository.saveFacts(savedFacts);
    }

    return Object.freeze({
      savedFacts: Object.freeze(savedFacts),
      outcomes: Object.freeze(outcomes),
      strippedLockedFieldsByFactId: Object.freeze(strippedMap)
    });
  }
}
