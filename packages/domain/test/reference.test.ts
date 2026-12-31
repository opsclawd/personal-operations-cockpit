import { describe, expect, it } from 'vitest';
import {
  archiveReferenceFact,
  compareReferenceFacts,
  createPillarStatusBrief,
  createReferenceFact,
  DomainInvariantError,
  DomainValidationError,
  REFERENCE_FACT_CATEGORIES,
  supersedeReferenceFact
} from '../src/index.js';

const BASE_NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];
const SYNC_TS = '2026-01-08T15:00:00Z';

describe('ReferenceFact and PillarStatusBrief invariants', () => {
  it('accepts all 6 canonical ReferenceFact categories and preserves supersede lineage', () => {
    for (const category of REFERENCE_FACT_CATEGORIES) {
      const fact = createReferenceFact({
        id: 'REF-009',
        category,
        label: 'Closing Date',
        value: '2026-02-15',
        primaryPillar: 'manotick',
        pinned: true,
        lockedFields: ['value'],
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      });
      expect(fact.category).toBe(category);
      expect(fact.pinned).toBe(true);
      expect(fact.status).toBe('active');
    }

    const original = createReferenceFact({
      id: 'REF-010',
      category: 'Amount',
      label: 'Wire Deposit',
      value: '$50,000',
      primaryPillar: 'manotick',
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });

    const superseded = supersedeReferenceFact(original, 'REF-011', '2026-01-09T10:00:00Z');
    expect(superseded.status).toBe('superseded');
    expect(superseded.supersededByFactId).toBe('REF-011');

    const archived = archiveReferenceFact(original, '2026-01-10T10:00:00Z');
    expect(archived.status).toBe('archived');
    expect(() => supersedeReferenceFact(archived, 'REF-012')).toThrow(DomainInvariantError);
  });

  it('rejects unknown ReferenceFact categories, invalid IDs, and self-supersede', () => {
    expect(() =>
      createReferenceFact({
        id: 'REF-009',
        category: 'Unknown' as 'Date',
        label: 'Test',
        value: '123',
        primaryPillar: 'manotick',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainValidationError);

    expect(() =>
      createReferenceFact({
        id: 'REF-009',
        category: 'Date',
        label: 'Test',
        value: '123',
        primaryPillar: 'manotick',
        status: 'superseded',
        supersededByFactId: 'REF-009',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainInvariantError);
  });

  it('validates PillarStatusBrief against the canonical six-pillar taxonomy', () => {
    const brief = createPillarStatusBrief({
      pillar: 'relocation',
      summary: 'Movers booked for Feb 14; awaiting final inventory confirmation.',
      sourceNotebooks: [{ notebookId: 'nb-reloc', notebookName: 'Relocation' }],
      lastSyncedAt: SYNC_TS
    });

    expect(brief.pillar).toBe('relocation');

    expect(() =>
      createPillarStatusBrief({
        pillar: 'unknown' as 'relocation',
        summary: 'Invalid pillar',
        sourceNotebooks: BASE_NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow(DomainValidationError);
  });

  it('orders ReferenceFacts deterministically: active before superseded before archived, pinned first, then id ascending', () => {
    const archivedPinned = createReferenceFact({
      id: 'REF-001',
      category: 'Date',
      label: 'Archived',
      value: '2026-01-01',
      primaryPillar: 'manotick',
      pinned: true,
      status: 'archived',
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const superseded = createReferenceFact({
      id: 'REF-002',
      category: 'Date',
      label: 'Superseded',
      value: '2026-01-02',
      primaryPillar: 'manotick',
      status: 'superseded',
      supersededByFactId: 'REF-004',
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const activeUnpinned = createReferenceFact({
      id: 'REF-003',
      category: 'Date',
      label: 'Active unpinned',
      value: '2026-01-03',
      primaryPillar: 'manotick',
      pinned: false,
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const activePinnedB = createReferenceFact({
      id: 'REF-005',
      category: 'Date',
      label: 'Active pinned B',
      value: '2026-01-05',
      primaryPillar: 'manotick',
      pinned: true,
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const activePinnedA = createReferenceFact({
      id: 'REF-004',
      category: 'Date',
      label: 'Active pinned A',
      value: '2026-01-04',
      primaryPillar: 'manotick',
      pinned: true,
      sourceNotebooks: BASE_NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });

    const sorted = [
      archivedPinned,
      activeUnpinned,
      superseded,
      activePinnedB,
      activePinnedA
    ].sort(compareReferenceFacts);

    expect(sorted.map((f) => f.id)).toEqual([
      'REF-004',
      'REF-005',
      'REF-003',
      'REF-002',
      'REF-001'
    ]);
  });
});
