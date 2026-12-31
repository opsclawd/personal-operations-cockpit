import { DomainValidationError } from './errors.js';

export interface SourceNotebook {
  readonly notebookId: string;
  readonly notebookName: string;
}

export type Sha256Hex = string;
export type IsoDateTimeString = string;

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;
const ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function createSourceNotebook(input: SourceNotebook): SourceNotebook {
  if (typeof input.notebookId !== 'string' || input.notebookId.trim().length === 0) {
    throw new DomainValidationError('SourceNotebook.notebookId must be a non-empty string.');
  }
  if (typeof input.notebookName !== 'string' || input.notebookName.trim().length === 0) {
    throw new DomainValidationError('SourceNotebook.notebookName must be a non-empty string.');
  }

  return Object.freeze({
    notebookId: input.notebookId.trim(),
    notebookName: input.notebookName.trim()
  });
}

export function deduplicateSourceNotebooks(
  notebooks: readonly SourceNotebook[]
): readonly SourceNotebook[] {
  const byId = new Map<string, SourceNotebook>();
  for (const raw of notebooks) {
    const normalized = createSourceNotebook(raw);
    if (!byId.has(normalized.notebookId)) {
      byId.set(normalized.notebookId, normalized);
    }
  }
  return Object.freeze(Array.from(byId.values()));
}

export function parseSha256Hex(value: unknown, fieldName = 'contentSha256'): Sha256Hex {
  if (typeof value !== 'string' || !SHA256_HEX_REGEX.test(value)) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: expected a 64-character lowercase SHA-256 hex digest.`
    );
  }
  return value;
}

export function parseIsoDateTime(value: unknown, fieldName = 'timestamp'): IsoDateTimeString {
  if (
    typeof value !== 'string' ||
    !ISO_DATETIME_REGEX.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: expected an ISO-8601 timestamp with timezone offset.`
    );
  }
  return value;
}
