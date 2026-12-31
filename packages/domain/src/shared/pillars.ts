import { DomainValidationError } from './errors.js';

export const COCKPIT_PILLARS = [
  'manotick',
  'brockville',
  'auto',
  'relocation',
  'prop-mgmt',
  'personal'
] as const;

export type Pillar = (typeof COCKPIT_PILLARS)[number];
export type CockpitPillar = Pillar;

export type NotebookPillarMapping = Readonly<Record<string, Pillar>>;

export interface ResolveNotebookPillarInput {
  readonly notebookId: string;
  readonly tags?: readonly string[];
  readonly fallbackMap?: NotebookPillarMapping;
}

const PILLAR_SET = new Set<string>(COCKPIT_PILLARS);

export function isPillar(value: unknown): value is Pillar {
  return typeof value === 'string' && PILLAR_SET.has(value);
}

export function parsePillar(value: unknown, fieldName = 'pillar'): Pillar {
  if (!isPillar(value)) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: "${String(value)}". Expected one of: ${COCKPIT_PILLARS.join(', ')}.`
    );
  }
  return value;
}

function normalizeTagToPillar(rawTag: string): Pillar | null {
  const normalized = rawTag.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  const candidate = normalized.startsWith('pillar:')
    ? normalized.slice('pillar:'.length).trim()
    : normalized;

  return isPillar(candidate) ? candidate : null;
}

export function resolveNotebookPillar(input: ResolveNotebookPillarInput): Pillar {
  const notebookId = input.notebookId.trim();
  if (notebookId.length === 0) {
    throw new DomainValidationError('notebookId must be a non-empty string.');
  }

  if (input.tags && input.tags.length > 0) {
    const matched = new Set<Pillar>();
    for (const tag of input.tags) {
      const pillar = normalizeTagToPillar(tag);
      if (pillar !== null) {
        matched.add(pillar);
      }
    }

    if (matched.size > 1) {
      throw new DomainValidationError(
        `Notebook "${notebookId}" has conflicting pillar tags: ${Array.from(matched).join(', ')}.`
      );
    }

    const [resolved] = matched;
    if (resolved !== undefined) {
      return resolved;
    }
  }

  const fallback = input.fallbackMap?.[notebookId];
  if (fallback !== undefined) {
    return parsePillar(fallback, `fallbackMap["${notebookId}"]`);
  }

  throw new DomainValidationError(
    `Unable to resolve canonical pillar for notebook "${notebookId}" from tags or fallbackMap.`
  );
}
