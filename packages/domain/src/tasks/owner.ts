import { DomainValidationError } from '../shared/index.js';
import type { TaskOwner } from './types.js';

const WAITING_ON_PREFIX = 'waiting_on:';

export function parseTaskOwner(value: unknown): TaskOwner {
  if (typeof value !== 'string') {
    throw new DomainValidationError('Task owner must be a string.');
  }

  const trimmed = value.trim();
  if (trimmed === 'me') {
    return 'me';
  }

  if (trimmed.startsWith(WAITING_ON_PREFIX)) {
    const delegateName = trimmed.slice(WAITING_ON_PREFIX.length).trim();
    if (delegateName.length === 0) {
      throw new DomainValidationError(
        'Delegated task owner must use "waiting_on:<name>" with a non-empty delegate name.'
      );
    }
    return `waiting_on:${delegateName}`;
  }

  throw new DomainValidationError(
    `Invalid task owner "${value}". Expected "me" or "waiting_on:<name>".`
  );
}

export function isDelegatedOwner(owner: TaskOwner): owner is `waiting_on:${string}` {
  return owner !== 'me';
}

export function extractDelegateName(owner: TaskOwner): string | null {
  if (!isDelegatedOwner(owner)) {
    return null;
  }
  return owner.slice(WAITING_ON_PREFIX.length);
}

export function formatTaskOwner(owner: TaskOwner): string {
  const delegateName = extractDelegateName(owner);
  return delegateName === null ? 'Me' : `Waiting on: ${delegateName}`;
}
