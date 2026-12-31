import { describe, expect, it } from 'vitest';
import {
  COCKPIT_PILLARS,
  createNotebookSyncState,
  createSourceNotebook,
  deduplicateSourceNotebooks,
  DomainValidationError,
  hasNotebookContentChanged,
  isPillar,
  parsePillar,
  resolveNotebookPillar,
  shouldSkipUnchangedNotebook
} from '../src/index.js';

const VALID_SHA256 = 'a'.repeat(64);
const OTHER_SHA256 = 'b'.repeat(64);

describe('six-pillar taxonomy and notebook provenance', () => {
  it('accepts all 6 canonical pillars and rejects unknown or 7th pillars', () => {
    for (const pillar of COCKPIT_PILLARS) {
      expect(isPillar(pillar)).toBe(true);
      expect(parsePillar(pillar)).toBe(pillar);
    }

    expect(isPillar('work')).toBe(false);
    expect(isPillar('seventh-pillar')).toBe(false);
    expect(() => parsePillar('seventh-pillar')).toThrow(DomainValidationError);
    expect(() => parsePillar(123)).toThrow(DomainValidationError);
  });

  it('resolves notebook 1:1 to a canonical pillar via nlm tags', () => {
    expect(
      resolveNotebookPillar({
        notebookId: 'nb-1',
        tags: ['manotick']
      })
    ).toBe('manotick');

    expect(
      resolveNotebookPillar({
        notebookId: 'nb-2',
        tags: ['notes', 'pillar:prop-mgmt']
      })
    ).toBe('prop-mgmt');
  });

  it('falls back to explicit local notebook-ID-to-pillar mapping when --tags is absent', () => {
    const fallbackMap = {
      'nb-auto': 'auto',
      'nb-reloc': 'relocation'
    } as const;

    expect(
      resolveNotebookPillar({
        notebookId: 'nb-auto',
        fallbackMap
      })
    ).toBe('auto');

    expect(
      resolveNotebookPillar({
        notebookId: 'nb-reloc',
        tags: [],
        fallbackMap
      })
    ).toBe('relocation');
  });

  it('rejects unmapped notebooks and conflicting multi-pillar tags', () => {
    expect(() =>
      resolveNotebookPillar({
        notebookId: 'nb-unknown',
        tags: []
      })
    ).toThrow(DomainValidationError);

    expect(() =>
      resolveNotebookPillar({
        notebookId: 'nb-conflict',
        tags: ['manotick', 'brockville']
      })
    ).toThrow(DomainValidationError);
  });

  it('deduplicates sourceNotebooks while preserving notebookId and notebookName', () => {
    const deduped = deduplicateSourceNotebooks([
      createSourceNotebook({ notebookId: 'nb-1', notebookName: 'Manotick Reno' }),
      createSourceNotebook({ notebookId: 'nb-1', notebookName: 'Manotick Reno' }),
      createSourceNotebook({ notebookId: 'nb-2', notebookName: 'Brockville Closing' })
    ]);

    expect(deduped).toEqual([
      { notebookId: 'nb-1', notebookName: 'Manotick Reno' },
      { notebookId: 'nb-2', notebookName: 'Brockville Closing' }
    ]);
  });

  it('validates SHA-256 fingerprints and skip-unchanged detection', () => {
    const prev = createNotebookSyncState({
      notebookId: 'nb-1',
      notebookName: 'Manotick',
      pillar: 'manotick',
      updatedAt: '2026-01-05T10:00:00Z',
      contentSha256: VALID_SHA256
    });

    const same = createNotebookSyncState({
      notebookId: 'nb-1',
      notebookName: 'Manotick',
      pillar: 'manotick',
      updatedAt: '2026-01-05T10:00:00Z',
      contentSha256: VALID_SHA256
    });

    const changed = createNotebookSyncState({
      notebookId: 'nb-1',
      notebookName: 'Manotick',
      pillar: 'manotick',
      updatedAt: '2026-01-05T11:00:00Z',
      contentSha256: OTHER_SHA256
    });

    expect(shouldSkipUnchangedNotebook(prev, same)).toBe(true);
    expect(hasNotebookContentChanged(prev, same)).toBe(false);
    expect(shouldSkipUnchangedNotebook(prev, changed)).toBe(false);
    expect(hasNotebookContentChanged(null, same)).toBe(true);

    expect(() =>
      createNotebookSyncState({
        notebookId: 'nb-1',
        notebookName: 'Manotick',
        pillar: 'manotick',
        updatedAt: '2026-01-05T10:00:00Z',
        contentSha256: 'not-a-sha256'
      })
    ).toThrow(DomainValidationError);
  });
});
