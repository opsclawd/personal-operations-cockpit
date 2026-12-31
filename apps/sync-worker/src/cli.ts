import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { OrchestrateDeltaSyncResult } from '@cockpit/application';
import { createWorkerCompositionRoot, type WorkerCompositionRoot } from '@cockpit/composition';
import {
  DomainValidationError,
  parsePillar,
  redactSecrets,
  type IsoDateTimeString,
  type Pillar
} from '@cockpit/domain';

export interface ParsedSyncWorkerCliArgs {
  readonly help: boolean;
  readonly targetPillar?: Pillar;
  readonly runId?: string;
  readonly staleTimeoutMinutes?: number;
}

export interface SyncWorkerCliDependencies {
  readonly createWorker?: () => WorkerCompositionRoot;
  readonly now?: () => IsoDateTimeString;
  readonly generateRunId?: () => string;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

function readFlagValue(argv: readonly string[], index: number, flagName: string): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new DomainValidationError(`Missing value for CLI flag "${flagName}".`);
  }
  return next;
}

export function parseSyncWorkerCliArgs(argv: readonly string[]): ParsedSyncWorkerCliArgs {
  let help = false;
  let targetPillar: Pillar | undefined;
  let runId: string | undefined;
  let staleTimeoutMinutes: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;

    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }

    if (arg === '--pillar') {
      if (targetPillar !== undefined) {
        throw new DomainValidationError('Duplicate --pillar flag.');
      }
      const value = readFlagValue(argv, i, '--pillar');
      targetPillar = parsePillar(value, 'pillar');
      i += 1;
      continue;
    }

    if (arg.startsWith('--pillar=')) {
      if (targetPillar !== undefined) {
        throw new DomainValidationError('Duplicate --pillar flag.');
      }
      const value = arg.slice('--pillar='.length);
      targetPillar = parsePillar(value, 'pillar');
      continue;
    }

    if (arg === '--run-id') {
      if (runId !== undefined) {
        throw new DomainValidationError('Duplicate --run-id flag.');
      }
      const value = readFlagValue(argv, i, '--run-id').trim();
      if (value.length === 0) {
        throw new DomainValidationError('--run-id must be a non-empty string.');
      }
      runId = value;
      i += 1;
      continue;
    }

    if (arg.startsWith('--run-id=')) {
      if (runId !== undefined) {
        throw new DomainValidationError('Duplicate --run-id flag.');
      }
      const value = arg.slice('--run-id='.length).trim();
      if (value.length === 0) {
        throw new DomainValidationError('--run-id must be a non-empty string.');
      }
      runId = value;
      continue;
    }

    if (arg === '--stale-timeout-minutes') {
      const raw = readFlagValue(argv, i, '--stale-timeout-minutes');
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new DomainValidationError(
          `Invalid --stale-timeout-minutes value "${raw}". Expected a positive integer.`
        );
      }
      staleTimeoutMinutes = parsed;
      i += 1;
      continue;
    }

    if (arg.startsWith('--stale-timeout-minutes=')) {
      const raw = arg.slice('--stale-timeout-minutes='.length);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new DomainValidationError(
          `Invalid --stale-timeout-minutes value "${raw}". Expected a positive integer.`
        );
      }
      staleTimeoutMinutes = parsed;
      continue;
    }

    throw new DomainValidationError(`Unknown CLI flag: "${arg}".`);
  }

  return Object.freeze({
    help,
    targetPillar,
    runId,
    staleTimeoutMinutes
  });
}

function summarizeResultForLog(result: OrchestrateDeltaSyncResult): string {
  return JSON.stringify({
    runId: result.runId,
    status: result.status,
    leaseAcquired: result.leaseAcquired,
    expiredStaleRunIds: result.expiredStaleRunIds,
    targetPillar: result.targetPillar,
    pillarsChecked: result.pillarsChecked,
    tasksAdded: result.tasksAdded,
    tasksUpdated: result.tasksUpdated,
    tasksCompleted: result.tasksCompleted,
    factsAdded: result.factsAdded,
    factsUpdated: result.factsUpdated,
    factsCompleted: result.factsCompleted,
    redactionCount: result.redactionCount,
    pillarErrors: result.pillarErrors.map((e) => ({
      pillar: e.pillar,
      errorCode: e.errorCode,
      message: redactSecrets(e.message).redactedText
    }))
  });
}

export async function runSyncWorkerCli(
  argv: readonly string[],
  deps: SyncWorkerCliDependencies = {}
): Promise<number> {
  const stdout = deps.stdout ?? ((line: string) => console.log(line));
  const stderr = deps.stderr ?? ((line: string) => console.error(line));

  let parsed: ParsedSyncWorkerCliArgs;
  try {
    parsed = parseSyncWorkerCliArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(redactSecrets(message).redactedText);
    return 2;
  }

  if (parsed.help) {
    stdout(
      'Usage: cockpit-sync [--pillar <pillar>] [--run-id <id>] [--stale-timeout-minutes <minutes>]'
    );
    return 0;
  }

  const now = deps.now ?? (() => new Date().toISOString());
  const generateRunId = deps.generateRunId ?? (() => `sync-${randomUUID()}`);
  const worker = (deps.createWorker ?? (() => createWorkerCompositionRoot()))();

  try {
    const result = await worker.runSyncPipeline({
      runId: parsed.runId ?? generateRunId(),
      startedAt: now(),
      targetPillar: parsed.targetPillar,
      staleTimeoutMinutes: parsed.staleTimeoutMinutes
    });

    stdout(summarizeResultForLog(result));

    if (result.status === 'succeeded' || result.status === 'skipped_locked') {
      return 0;
    }
    return 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(redactSecrets(message).redactedText);
    return 1;
  } finally {
    await worker.close();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runSyncWorkerCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(redactSecrets(message).redactedText);
      process.exitCode = 1;
    });
}
