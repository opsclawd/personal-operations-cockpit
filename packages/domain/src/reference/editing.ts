import {
  DomainInvariantError,
  DomainValidationError,
  parsePillar,
  type Pillar
} from '../shared/index.js';
import { parseReferenceFactCategory } from './reference-fact.js';
import {
  LOCKABLE_REFERENCE_FACT_FIELDS,
  type LockableReferenceFactField,
  type ReferenceFact,
  type ReferenceFactCategory
} from './types.js';

export interface EditReferenceFactPatch {
  readonly category?: ReferenceFactCategory;
  readonly label?: string;
  readonly value?: string;
  readonly subtopic?: string | null;
  readonly primaryPillar?: Pillar;
  readonly pinned?: boolean;
}

const LOCKABLE_FACT_FIELD_SET = new Set<string>(LOCKABLE_REFERENCE_FACT_FIELDS);

function addLockedFactFields(
  existing: readonly LockableReferenceFactField[],
  added: readonly LockableReferenceFactField[]
): readonly LockableReferenceFactField[] {
  const seen = new Set<LockableReferenceFactField>(existing);
  for (const field of added) {
    seen.add(field);
  }
  return Object.freeze(Array.from(seen));
}

function parseNonEmptyField(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainValidationError(`ReferenceFact.${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

export function editReferenceFactFields(
  fact: ReferenceFact,
  patch: EditReferenceFactPatch
): ReferenceFact {
  if (fact.status !== 'active') {
    throw new DomainInvariantError(
      `Cannot edit ReferenceFact "${fact.id}" with status "${fact.status}".`
    );
  }

  const hasAnyField =
    patch.category !== undefined ||
    patch.label !== undefined ||
    patch.value !== undefined ||
    patch.subtopic !== undefined ||
    patch.primaryPillar !== undefined ||
    patch.pinned !== undefined;

  if (!hasAnyField) {
    throw new DomainValidationError(
      'editReferenceFactFields requires at least one field to update.'
    );
  }

  const newlyLocked: LockableReferenceFactField[] = [];
  let category = fact.category;
  let label = fact.label;
  let value = fact.value;
  let subtopic = fact.subtopic;
  let primaryPillar = fact.primaryPillar;
  let pinned = fact.pinned;

  if (patch.category !== undefined) {
    category = parseReferenceFactCategory(patch.category);
    newlyLocked.push('category');
  }

  if (patch.label !== undefined) {
    label = parseNonEmptyField(patch.label, 'label');
    newlyLocked.push('label');
  }

  if (patch.value !== undefined) {
    value = parseNonEmptyField(patch.value, 'value');
    newlyLocked.push('value');
  }

  if (patch.subtopic !== undefined) {
    subtopic =
      patch.subtopic === null || patch.subtopic.trim().length === 0
        ? undefined
        : patch.subtopic.trim();
    newlyLocked.push('subtopic');
  }

  if (patch.primaryPillar !== undefined) {
    primaryPillar = parsePillar(patch.primaryPillar, 'primaryPillar');
    newlyLocked.push('primaryPillar');
  }

  if (patch.pinned !== undefined) {
    if (typeof patch.pinned !== 'boolean') {
      throw new DomainValidationError('ReferenceFact.pinned must be a boolean.');
    }
    pinned = patch.pinned;
    newlyLocked.push('pinned');
  }

  return Object.freeze({
    ...fact,
    category,
    label,
    value,
    subtopic,
    primaryPillar,
    pinned,
    lockedFields: addLockedFactFields(fact.lockedFields, newlyLocked)
  });
}

export function unlockReferenceFactFields(
  fact: ReferenceFact,
  fields?: readonly LockableReferenceFactField[]
): ReferenceFact {
  if (fact.status !== 'active') {
    throw new DomainInvariantError(
      `Cannot unlock fields on ReferenceFact "${fact.id}" with status "${fact.status}".`
    );
  }

  if (fields === undefined) {
    return Object.freeze({
      ...fact,
      lockedFields: Object.freeze([])
    });
  }

  const toUnlock = new Set<LockableReferenceFactField>();
  for (const field of fields) {
    if (!LOCKABLE_FACT_FIELD_SET.has(field)) {
      throw new DomainValidationError(
        `Invalid lockable reference fact field: "${String(field)}".`
      );
    }
    toUnlock.add(field);
  }

  return Object.freeze({
    ...fact,
    lockedFields: Object.freeze(
      fact.lockedFields.filter((existing) => !toUnlock.has(existing))
    )
  });
}

export function restoreReferenceFact(fact: ReferenceFact): ReferenceFact {
  if (fact.status === 'active') {
    throw new DomainInvariantError(`ReferenceFact "${fact.id}" is already active.`);
  }

  return Object.freeze({
    ...fact,
    status: 'active',
    supersededByFactId: undefined
  });
}
