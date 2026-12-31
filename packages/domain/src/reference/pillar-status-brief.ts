import {
  deduplicateSourceNotebooks,
  DomainValidationError,
  parseIsoDateTime,
  parsePillar
} from '../shared/index.js';
import type { CreatePillarStatusBriefInput, PillarStatusBrief } from './types.js';

export function createPillarStatusBrief(
  input: CreatePillarStatusBriefInput
): PillarStatusBrief {
  const pillar = parsePillar(input.pillar, 'pillar');
  if (typeof input.summary !== 'string' || input.summary.trim().length === 0) {
    throw new DomainValidationError('PillarStatusBrief.summary must be a non-empty string.');
  }

  return Object.freeze({
    pillar,
    summary: input.summary.trim(),
    sourceNotebooks: deduplicateSourceNotebooks(input.sourceNotebooks),
    lastSyncedAt: parseIsoDateTime(input.lastSyncedAt, 'lastSyncedAt')
  });
}
