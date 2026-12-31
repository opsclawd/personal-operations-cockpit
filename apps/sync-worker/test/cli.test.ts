import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@cockpit/domain';
import type { WorkerCompositionRoot } from '@cockpit/composition';
import { parseSyncWorkerCliArgs, runSyncWorkerCli } from '../src/cli.js';

describe('sync-worker CLI', () => {
  it('parses --pillar brockville and --pillar=brockville', () => {
    expect(parseSyncWorkerCliArgs(['--pillar', 'brockville'])).toEqual({
      help: false,
      targetPillar: 'brockville',
      runId: undefined,
      staleTimeoutMinutes: undefined
    });

    expect(parseSyncWorkerCliArgs(['--pillar=brockville', '--run-id=r1'])).toEqual({
      help: false,
      targetPillar: 'brockville',
      runId: 'r1',
      staleTimeoutMinutes: undefined
    });
  });

  it('rejects invalid --pillar or unknown flags with DomainValidationError (NEG-1)', async () => {
    expect(() => parseSyncWorkerCliArgs(['--pillar', 'invalid-pillar'])).toThrow(
      DomainValidationError
    );
    expect(() => parseSyncWorkerCliArgs(['--unknown'])).toThrow(DomainValidationError);

    const stderrLines: string[] = [];
    const exitCode = await runSyncWorkerCli(['--pillar', 'invalid-pillar'], {
      stderr: (line) => stderrLines.push(line)
    });
    expect(exitCode).toBe(2);
    expect(stderrLines[0]).toContain('Invalid pillar');
  });

  it('invokes worker.runSyncPipeline with targetPillar, closes worker, and returns 0 on succeeded/skipped_locked and 1 on failure', async () => {
    let closed = false;
    let capturedPillar: string | undefined;

    const fakeWorker = (status: 'succeeded' | 'skipped_locked' | 'failed_extraction') =>
      ({
        runSyncPipeline: async (input) => {
          capturedPillar = input.targetPillar;
          return {
            runId: input.runId,
            status,
            leaseAcquired: status !== 'skipped_locked',
            expiredStaleRunIds: [],
            targetPillar: input.targetPillar,
            pillarsChecked: 1,
            tasksAdded: 0,
            tasksUpdated: 0,
            tasksCompleted: 0,
            factsAdded: 0,
            factsUpdated: 0,
            factsCompleted: 0,
            redactionCount: 0,
            pillarErrors: []
          };
        },
        close: async () => {
          closed = true;
        }
      }) as unknown as WorkerCompositionRoot;

    const stdoutLines: string[] = [];
    const okCode = await runSyncWorkerCli(['--pillar', 'brockville'], {
      createWorker: () => fakeWorker('succeeded'),
      now: () => '2026-04-01T12:00:00.000Z',
      generateRunId: () => 'run-cli-1',
      stdout: (line) => stdoutLines.push(line)
    });

    expect(okCode).toBe(0);
    expect(capturedPillar).toBe('brockville');
    expect(closed).toBe(true);
    expect(JSON.parse(stdoutLines[0]!)).toMatchObject({
      runId: 'run-cli-1',
      status: 'succeeded',
      targetPillar: 'brockville'
    });

    const lockedCode = await runSyncWorkerCli([], {
      createWorker: () => fakeWorker('skipped_locked'),
      stdout: () => undefined
    });
    expect(lockedCode).toBe(0);

    const failCode = await runSyncWorkerCli([], {
      createWorker: () => fakeWorker('failed_extraction'),
      stdout: () => undefined
    });
    expect(failCode).toBe(1);
  });
});
