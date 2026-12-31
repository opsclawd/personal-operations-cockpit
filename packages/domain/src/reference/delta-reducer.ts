import {
  deduplicateSourceNotebooks,
  DomainInvariantError,
  parseIsoDateTime,
  parsePillar,
  type IsoDateTimeString,
  type Pillar,
  type SourceNotebook
} from '../shared/index.js';
import {
  createReferenceFact,
  parseReferenceFactCategory,
  parseReferenceFactId,
  supersedeReferenceFact
} from './reference-fact.js';
import type {
  LockableReferenceFactField,
  ReferenceFact,
  ReferenceFactCategory,
  ReferenceFactId
} from './types.js';

export interface ReferenceFactAddDelta {
  readonly action: 'ADD';
  readonly category: ReferenceFactCategory;
  readonly label: string;
  readonly value: string;
  readonly subtopic?: string;
  readonly primaryPillar: Pillar;
  readonly sourceNotebooks: readonly SourceNotebook[];
}

export interface ReferenceFactUpdateDelta {
  readonly action: 'UPDATE';
  readonly matchedFactId: ReferenceFactId;
  readonly category?: ReferenceFactCategory;
  readonly label?: string;
  readonly value?: string;
  readonly subtopic?: string;
  readonly primaryPillar?: Pillar;
  readonly sourceNotebooks?: readonly SourceNotebook[];
}

export interface ReferenceFactSupersedeDelta {
  readonly action: 'SUPERSEDE';
  readonly matchedFactId: ReferenceFactId;
  readonly category: ReferenceFactCategory;
  readonly label: string;
  readonly value: string;
  readonly subtopic?: string;
  readonly primaryPillar: Pillar;
  readonly sourceNotebooks: readonly SourceNotebook[];
}

export interface ReferenceFactNoChangeDelta {
  readonly action: 'NO_CHANGE';
  readonly matchedFactId: ReferenceFactId;
}

export type ReferenceFactSyncDelta =
  | ReferenceFactAddDelta
  | ReferenceFactUpdateDelta
  | ReferenceFactSupersedeDelta
  | ReferenceFactNoChangeDelta;

export interface ReduceReferenceFactDeltaOptions {
  readonly syncedAt: IsoDateTimeString;
  readonly allocateFactId: () => ReferenceFactId;
}

export interface ReduceReferenceFactDeltaResult {
  readonly fact: ReferenceFact | null;
  readonly supersededTarget?: ReferenceFact;
  readonly outcome:
    | 'added'
    | 'updated'
    | 'superseded'
    | 'ignored_inactive'
    | 'no_change';
  readonly strippedLockedFields: readonly LockableReferenceFactField[];
}

function isInactiveFact(fact: ReferenceFact): boolean {
  return fact.status === 'archived' || fact.status === 'superseded';
}

export function reduceReferenceFactSyncDelta(
  factsById: ReadonlyMap<ReferenceFactId, ReferenceFact>,
  delta: ReferenceFactSyncDelta,
  options: ReduceReferenceFactDeltaOptions
): ReduceReferenceFactDeltaResult {
  const syncedAt = parseIsoDateTime(options.syncedAt, 'syncedAt');

  switch (delta.action) {
    case 'ADD': {
      const fact = createReferenceFact({
        id: options.allocateFactId(),
        category: delta.category,
        label: delta.label,
        value: delta.value,
        subtopic: delta.subtopic,
        primaryPillar: delta.primaryPillar,
        pinned: false,
        lockedFields: [],
        status: 'active',
        sourceNotebooks: delta.sourceNotebooks,
        lastSyncedAt: syncedAt
      });

      return Object.freeze({
        fact,
        outcome: 'added',
        strippedLockedFields: Object.freeze([])
      });
    }

    case 'UPDATE': {
      const targetId = parseReferenceFactId(delta.matchedFactId, 'matchedFactId');
      const target = factsById.get(targetId);
      if (target === undefined) {
        throw new DomainInvariantError(`ReferenceFact "${targetId}" was not found.`);
      }

      if (isInactiveFact(target)) {
        return Object.freeze({
          fact: null,
          outcome: 'ignored_inactive',
          strippedLockedFields: Object.freeze([])
        });
      }

      const locked = new Set<LockableReferenceFactField>(target.lockedFields);
      const stripped: LockableReferenceFactField[] = [];

      let category = target.category;
      if (delta.category !== undefined) {
        if (locked.has('category')) {
          stripped.push('category');
        } else {
          category = parseReferenceFactCategory(delta.category);
        }
      }

      let label = target.label;
      if (delta.label !== undefined) {
        if (locked.has('label')) {
          stripped.push('label');
        } else if (delta.label.trim().length > 0) {
          label = delta.label.trim();
        }
      }

      let value = target.value;
      if (delta.value !== undefined) {
        if (locked.has('value')) {
          stripped.push('value');
        } else if (delta.value.trim().length > 0) {
          value = delta.value.trim();
        }
      }

      let subtopic = target.subtopic;
      if (delta.subtopic !== undefined) {
        if (locked.has('subtopic')) {
          stripped.push('subtopic');
        } else {
          const trimmed = delta.subtopic.trim();
          subtopic = trimmed.length > 0 ? trimmed : undefined;
        }
      }

      let primaryPillar = target.primaryPillar;
      if (delta.primaryPillar !== undefined) {
        if (locked.has('primaryPillar')) {
          stripped.push('primaryPillar');
        } else {
          primaryPillar = parsePillar(delta.primaryPillar, 'primaryPillar');
        }
      }

      const sourceNotebooks =
        delta.sourceNotebooks && delta.sourceNotebooks.length > 0
          ? deduplicateSourceNotebooks([...target.sourceNotebooks, ...delta.sourceNotebooks])
          : target.sourceNotebooks;

      const updated = Object.freeze({
        ...target,
        category,
        label,
        value,
        subtopic,
        primaryPillar,
        sourceNotebooks,
        lastSyncedAt: syncedAt
      });

      return Object.freeze({
        fact: updated,
        outcome: 'updated',
        strippedLockedFields: Object.freeze(stripped)
      });
    }

    case 'SUPERSEDE': {
      const targetId = parseReferenceFactId(delta.matchedFactId, 'matchedFactId');
      const target = factsById.get(targetId);
      if (target === undefined) {
        throw new DomainInvariantError(`ReferenceFact "${targetId}" was not found.`);
      }

      if (isInactiveFact(target)) {
        return Object.freeze({
          fact: null,
          outcome: 'ignored_inactive',
          strippedLockedFields: Object.freeze([])
        });
      }

      const replacement = createReferenceFact({
        id: options.allocateFactId(),
        category: delta.category,
        label: delta.label,
        value: delta.value,
        subtopic: delta.subtopic,
        primaryPillar: delta.primaryPillar,
        pinned: false,
        lockedFields: [],
        status: 'active',
        supersedesFactId: target.id,
        sourceNotebooks: delta.sourceNotebooks,
        lastSyncedAt: syncedAt
      });

      const supersededTarget = supersedeReferenceFact(target, replacement.id, syncedAt);

      return Object.freeze({
        fact: replacement,
        supersededTarget,
        outcome: 'superseded',
        strippedLockedFields: Object.freeze([])
      });
    }

    case 'NO_CHANGE': {
      const targetId = parseReferenceFactId(delta.matchedFactId, 'matchedFactId');
      if (!factsById.has(targetId)) {
        throw new DomainInvariantError(`ReferenceFact "${targetId}" was not found.`);
      }
      return Object.freeze({
        fact: null,
        outcome: 'no_change',
        strippedLockedFields: Object.freeze([])
      });
    }
  }
}
