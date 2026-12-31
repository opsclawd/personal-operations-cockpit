import { describe, expect, it } from 'vitest';
import {
  computeSyncRunPruningCutoff,
  DomainValidationError,
  SYNC_RUN_RETENTION_DAYS,
  SYNC_RUN_STALE_TIMEOUT_MINUTES,
  SYNC_RUN_STATUSES
} from '../src/index.js';

describe('SyncRun domain constants & pruning cutoff', () => {
  it('exposes the 4 normative SyncRun lifecycle statuses and retention defaults', () => {
    expect(SYNC_RUN_STATUSES).toEqual([
      'running',
      'succeeded',
      'failed_auth',
      'failed_extraction'
    ]);
    expect(SYNC_RUN_RETENTION_DAYS).toBe(90);
    expect(SYNC_RUN_STALE_TIMEOUT_MINUTES).toBe(30);
  });

  it('computes exact 90-day cutoff ISO timestamp', () => {
    const cutoff = computeSyncRunPruningCutoff('2026-04-01T12:00:00Z');
    expect(cutoff).toBe('2026-01-01T12:00:00.000Z');

    const customCutoff = computeSyncRunPruningCutoff('2026-01-10T00:00:00Z', 5);
    expect(customCutoff).toBe('2026-01-05T00:00:00.000Z');
  });

  it('rejects invalid timestamps and non-positive retention days', () => {
    expect(() => computeSyncRunPruningCutoff('not-a-timestamp')).toThrow(
      DomainValidationError
    );
    expect(() => computeSyncRunPruningCutoff('2026-04-01T12:00:00Z', 0)).toThrow(
      DomainValidationError
    );
    expect(() => computeSyncRunPruningCutoff('2026-04-01T12:00:00Z', -10)).toThrow(
      DomainValidationError
    );
    expect(() => computeSyncRunPruningCutoff('2026-04-01T12:00:00Z', 1.5)).toThrow(
      DomainValidationError
    );
  });
});
