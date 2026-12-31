import {
  deduplicateSourceNotebooks,
  DomainInvariantError,
  DomainValidationError,
  parseIsoDateTime,
  parsePillar
} from '../shared/index.js';
import {
  LOCKABLE_REFERENCE_FACT_FIELDS,
  REFERENCE_FACT_CATEGORIES,
  REFERENCE_FACT_STATUSES,
  type CreateReferenceFactInput,
  type LockableReferenceFactField,
  type ReferenceFact,
  type ReferenceFactCategory,
  type ReferenceFactId,
  type ReferenceFactStatus
} from './types.js';

const REFERENCE_FACT_ID_REGEX = /^REF-\d{3,}$/;
const CATEGORY_SET = new Set<string>(REFERENCE_FACT_CATEGORIES);
const STATUS_SET = new Set<string>(REFERENCE_FACT_STATUSES);
const LOCKABLE_FIELD_SET = new Set<string>(LOCKABLE_REFERENCE_FACT_FIELDS);

export function parseReferenceFactId(
  value: unknown,
  fieldName = 'referenceFactId'
): ReferenceFactId {
  if (typeof value !== 'string' || !REFERENCE_FACT_ID_REGEX.test(value.trim())) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: "${String(value)}". Expected format REF-NNN (at least 3 digits).`
    );
  }
  return value.trim();
}

export function parseReferenceFactCategory(value: unknown): ReferenceFactCategory {
  if (typeof value !== 'string' || !CATEGORY_SET.has(value)) {
    throw new DomainValidationError(
      `Invalid reference fact category: "${String(value)}". Expected one of: ${REFERENCE_FACT_CATEGORIES.join(', ')}.`
    );
  }
  return value as ReferenceFactCategory;
}

export function parseReferenceFactStatus(value: unknown): ReferenceFactStatus {
  if (typeof value !== 'string' || !STATUS_SET.has(value)) {
    throw new DomainValidationError(
      `Invalid reference fact status: "${String(value)}". Expected one of: ${REFERENCE_FACT_STATUSES.join(', ')}.`
    );
  }
  return value as ReferenceFactStatus;
}

function parseRequiredText(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainValidationError(`ReferenceFact.${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

function normalizeLockedFields(
  fields: readonly LockableReferenceFactField[] | undefined
): readonly LockableReferenceFactField[] {
  if (!fields) {
    return Object.freeze([]);
  }
  const seen = new Set<LockableReferenceFactField>();
  for (const field of fields) {
    if (!LOCKABLE_FIELD_SET.has(field)) {
      throw new DomainValidationError(
        `Invalid lockable reference fact field: "${String(field)}".`
      );
    }
    seen.add(field);
  }
  return Object.freeze(Array.from(seen));
}

export function createReferenceFact(input: CreateReferenceFactInput): ReferenceFact {
  const id = parseReferenceFactId(input.id, 'id');
  const category = parseReferenceFactCategory(input.category);
  const label = parseRequiredText(input.label, 'label');
  const value = parseRequiredText(input.value, 'value');
  const subtopic =
    input.subtopic !== undefined && input.subtopic.trim().length > 0
      ? input.subtopic.trim()
      : undefined;
  const primaryPillar = parsePillar(input.primaryPillar, 'primaryPillar');
  const pinned = input.pinned ?? false;
  const status =
    input.status === undefined ? 'active' : parseReferenceFactStatus(input.status);
  const lastSyncedAt = parseIsoDateTime(input.lastSyncedAt, 'lastSyncedAt');
  const sourceNotebooks = deduplicateSourceNotebooks(input.sourceNotebooks);

  const supersededByFactId =
    input.supersededByFactId === undefined
      ? undefined
      : parseReferenceFactId(input.supersededByFactId, 'supersededByFactId');
  const supersedesFactId =
    input.supersedesFactId === undefined
      ? undefined
      : parseReferenceFactId(input.supersedesFactId, 'supersedesFactId');

  if (supersededByFactId === id) {
    throw new DomainInvariantError(`ReferenceFact "${id}" cannot supersede itself.`);
  }
  if (supersedesFactId === id) {
    throw new DomainInvariantError(`ReferenceFact "${id}" cannot supersede itself.`);
  }

  if (status === 'superseded' && supersededByFactId === undefined) {
    throw new DomainInvariantError(
      'Superseded ReferenceFact must specify supersededByFactId.'
    );
  }
  if (status !== 'superseded' && supersededByFactId !== undefined) {
    throw new DomainInvariantError(
      'supersededByFactId may only be set when ReferenceFact status is "superseded".'
    );
  }

  return Object.freeze({
    id,
    category,
    label,
    value,
    subtopic,
    primaryPillar,
    pinned,
    lockedFields: normalizeLockedFields(input.lockedFields),
    status,
    supersededByFactId,
    supersedesFactId,
    sourceNotebooks,
    lastSyncedAt
  });
}

export function supersedeReferenceFact(
  fact: ReferenceFact,
  supersededByFactId: string,
  lastSyncedAt?: string
): ReferenceFact {
  if (fact.status === 'archived') {
    throw new DomainInvariantError(
      `Archived ReferenceFact "${fact.id}" cannot be superseded.`
    );
  }
  const targetId = parseReferenceFactId(supersededByFactId, 'supersededByFactId');
  if (targetId === fact.id) {
    throw new DomainInvariantError(`ReferenceFact "${fact.id}" cannot supersede itself.`);
  }

  return Object.freeze({
    ...fact,
    status: 'superseded',
    supersededByFactId: targetId,
    lastSyncedAt:
      lastSyncedAt === undefined
        ? fact.lastSyncedAt
        : parseIsoDateTime(lastSyncedAt, 'lastSyncedAt')
  });
}

export function archiveReferenceFact(
  fact: ReferenceFact,
  lastSyncedAt?: string
): ReferenceFact {
  return Object.freeze({
    ...fact,
    status: 'archived',
    supersededByFactId: undefined,
    lastSyncedAt:
      lastSyncedAt === undefined
        ? fact.lastSyncedAt
        : parseIsoDateTime(lastSyncedAt, 'lastSyncedAt')
  });
}

const REFERENCE_FACT_STATUS_ORDER: Record<ReferenceFactStatus, number> = {
  active: 0,
  superseded: 1,
  archived: 2
};

/**
 * Deterministic canonical comparator for ReferenceFacts:
 * active before superseded before archived, pinned before unpinned, then id ascending.
 */
export function compareReferenceFacts(a: ReferenceFact, b: ReferenceFact): number {
  const statusDiff =
    REFERENCE_FACT_STATUS_ORDER[a.status] - REFERENCE_FACT_STATUS_ORDER[b.status];
  if (statusDiff !== 0) {
    return statusDiff;
  }

  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1;
  }

  return a.id.localeCompare(b.id);
}
