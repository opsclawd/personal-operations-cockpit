import {
  DomainValidationError,
  parseIsoDateTime,
  parsePillar,
  parseSha256Hex,
  type IsoDateTimeString,
  type Pillar,
  type Sha256Hex
} from '../shared/index.js';

export interface NotebookSyncState {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly pillar: Pillar;
  readonly updatedAt: IsoDateTimeString;
  readonly contentSha256: Sha256Hex;
}

export function createNotebookSyncState(input: NotebookSyncState): NotebookSyncState {
  if (typeof input.notebookId !== 'string' || input.notebookId.trim().length === 0) {
    throw new DomainValidationError('NotebookSyncState.notebookId must be a non-empty string.');
  }
  if (typeof input.notebookName !== 'string' || input.notebookName.trim().length === 0) {
    throw new DomainValidationError(
      'NotebookSyncState.notebookName must be a non-empty string.'
    );
  }

  return Object.freeze({
    notebookId: input.notebookId.trim(),
    notebookName: input.notebookName.trim(),
    pillar: parsePillar(input.pillar, 'pillar'),
    updatedAt: parseIsoDateTime(input.updatedAt, 'updatedAt'),
    contentSha256: parseSha256Hex(input.contentSha256, 'contentSha256')
  });
}

export function hasNotebookContentChanged(
  previous: NotebookSyncState | null | undefined,
  current: NotebookSyncState
): boolean {
  if (!previous) {
    return true;
  }
  return (
    previous.contentSha256 !== current.contentSha256 ||
    previous.updatedAt !== current.updatedAt
  );
}

export function shouldSkipUnchangedNotebook(
  previous: NotebookSyncState | null | undefined,
  current: NotebookSyncState
): boolean {
  return !hasNotebookContentChanged(previous, current);
}
