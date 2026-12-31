import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NlmCliCapabilitiesDtoSchema,
  type NlmCliCapabilitiesDto
} from '@cockpit/contracts';
import type { IsoDateTimeString } from '@cockpit/domain';

export const DEFAULT_NLM_CLI_PINNED_VERSION = '0.3.1';

const MUTATION_VERBS = new Set([
  'create',
  'delete',
  'add',
  'update',
  'remove',
  'rename',
  'share',
  'upload',
  'note',
  'write',
  'edit',
  'mutate',
  'set'
]);

export class ReadOnlyKnowledgeSourceViolationError extends Error {
  readonly args: readonly string[];

  constructor(message: string, args: readonly string[]) {
    super(message);
    this.name = 'ReadOnlyKnowledgeSourceViolationError';
    this.args = [...args];
  }
}

export function assertReadOnlyNlmCommand(args: readonly string[]): void {
  if (args.length === 0) {
    throw new ReadOnlyKnowledgeSourceViolationError(
      'Empty nlm CLI command is not permitted.',
      args
    );
  }

  for (const token of args) {
    const normalized = token.trim().toLowerCase();
    if (!normalized.startsWith('-') && MUTATION_VERBS.has(normalized)) {
      throw new ReadOnlyKnowledgeSourceViolationError(
        `Read-only knowledge source policy forbids mutating nlm subcommand "${token}".`,
        args
      );
    }
  }

  const [first, second] = args;
  if (first === '--version' || first === '--help' || args.includes('--help')) {
    return;
  }

  if (first === 'auth' && second === 'refresh') {
    return;
  }

  if (first === 'login' && args.includes('--check')) {
    return;
  }

  if ((first === 'notebook' && second === 'list') || first === 'list') {
    return;
  }

  if ((first === 'notebook' && second === 'query') || first === 'query') {
    if (!args.includes('--new-conversation')) {
      throw new ReadOnlyKnowledgeSourceViolationError(
        'nlm query commands must include --new-conversation for thread isolation.',
        args
      );
    }
    return;
  }

  throw new ReadOnlyKnowledgeSourceViolationError(
    `Command "${args.join(' ')}" is outside the read-only nlm CLI allowlist.`,
    args
  );
}

export interface NlmCommandExecutionResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export async function runReadOnlyNlmProcess(
  binary: string,
  args: readonly string[],
  options: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly timeoutMs?: number;
  } = {}
): Promise<NlmCommandExecutionResult> {
  assertReadOnlyNlmCommand(args);

  const timeoutMs = options.timeoutMs ?? 15_000;
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [...args], {
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill('SIGTERM');
      reject(
        new Error(
          `Read-only nlm command "${binary} ${args.join(' ')}" timed out after ${timeoutMs}ms.`
        )
      );
    }, timeoutMs);
    timer.unref();

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8')
      });
    });
  });
}

function parseVersionOutput(stdout: string): string {
  const trimmed = stdout.trim();
  const semverMatch = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(trimmed);
  if (semverMatch?.[1]) {
    return semverMatch[1];
  }
  return trimmed.length > 0 ? trimmed : 'unknown';
}

function detectUpdatedAtInListOutput(stdout: string): boolean {
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { notebooks?: unknown }).notebooks)
        ? (parsed as { notebooks: unknown[] }).notebooks
        : [];
    return items.some(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        ('updatedAt' in item || 'updated_at' in item)
    );
  } catch {
    return false;
  }
}

function detectTagsInListOutput(stdout: string): boolean {
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { notebooks?: unknown }).notebooks)
        ? (parsed as { notebooks: unknown[] }).notebooks
        : [];
    return items.some(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        Array.isArray((item as { tags?: unknown }).tags) &&
        (item as { tags: unknown[] }).tags.length > 0
    );
  } catch {
    return false;
  }
}

export interface VerifyNlmCliContractOptions {
  readonly binary?: string;
  readonly pinnedVersion?: string;
  readonly chromeProfileDir?: string;
  readonly invalidAuthProfileDir?: string;
  readonly probeInvalidAuth?: boolean;
  readonly timeoutMs?: number;
  readonly now?: () => IsoDateTimeString;
}

export async function verifyNlmCliContract(
  options: VerifyNlmCliContractOptions = {}
): Promise<NlmCliCapabilitiesDto> {
  const binary = options.binary ?? process.env.NLM_CLI_BINARY ?? 'nlm';
  const pinnedVersion =
    options.pinnedVersion ??
    process.env.NLM_CLI_PINNED_VERSION ??
    DEFAULT_NLM_CLI_PINNED_VERSION;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const checkedAt = options.now ? options.now() : new Date().toISOString();

  const baseEnv: Record<string, string | undefined> = options.chromeProfileDir
    ? { NLM_CHROME_PROFILE_DIR: options.chromeProfileDir }
    : {};

  const versionResult = await runReadOnlyNlmProcess(binary, ['--version'], {
    env: baseEnv,
    timeoutMs
  });
  const installedVersion = parseVersionOutput(
    versionResult.stdout || versionResult.stderr
  );

  const authRefreshResult = await runReadOnlyNlmProcess(binary, ['auth', 'refresh'], {
    env: baseEnv,
    timeoutMs
  });
  const loginCheckResult = await runReadOnlyNlmProcess(binary, ['login', '--check'], {
    env: baseEnv,
    timeoutMs
  });

  const helpResult = await runReadOnlyNlmProcess(binary, ['--help'], {
    env: baseEnv,
    timeoutMs
  });
  const queryHelpResult = await runReadOnlyNlmProcess(
    binary,
    ['notebook', 'query', '--help'],
    { env: baseEnv, timeoutMs }
  );
  const listResult = await runReadOnlyNlmProcess(binary, ['notebook', 'list', '--json'], {
    env: baseEnv,
    timeoutMs
  });

  let invalidAuthExitCodes: { authRefresh: number; loginCheck: number } | undefined;
  let tempInvalidDir: string | undefined;
  const invalidProfileDir =
    options.invalidAuthProfileDir ??
    (options.probeInvalidAuth
      ? (tempInvalidDir = mkdtempSync(join(tmpdir(), 'nlm-invalid-auth-')))
      : undefined);

  if (invalidProfileDir) {
    try {
      const invalidEnv = { NLM_CHROME_PROFILE_DIR: invalidProfileDir };
      const invalidRefresh = await runReadOnlyNlmProcess(binary, ['auth', 'refresh'], {
        env: invalidEnv,
        timeoutMs
      });
      const invalidLogin = await runReadOnlyNlmProcess(binary, ['login', '--check'], {
        env: invalidEnv,
        timeoutMs
      });
      if (invalidRefresh.exitCode > 0 && invalidLogin.exitCode > 0) {
        invalidAuthExitCodes = {
          authRefresh: invalidRefresh.exitCode,
          loginCheck: invalidLogin.exitCode
        };
      }
    } finally {
      if (tempInvalidDir) {
        rmSync(tempInvalidDir, { recursive: true, force: true });
      }
    }
  }

  const combinedHelp = `${helpResult.stdout}\n${helpResult.stderr}\n${queryHelpResult.stdout}\n${queryHelpResult.stderr}`;
  const supportsTags =
    combinedHelp.includes('--tags') ||
    (listResult.exitCode === 0 && detectTagsInListOutput(listResult.stdout));
  const supportsNewConversation = combinedHelp.includes('--new-conversation');
  const supportsUpdatedAtTimestamps =
    (listResult.exitCode === 0 && detectUpdatedAtInListOutput(listResult.stdout)) ||
    combinedHelp.includes('--updated-at') ||
    combinedHelp.includes('updatedAt');

  const authCheckCommand: 'auth refresh' | 'login --check' =
    authRefreshResult.exitCode === 0 || loginCheckResult.exitCode !== 0
      ? 'auth refresh'
      : 'login --check';

  return NlmCliCapabilitiesDtoSchema.parse({
    checkedAt,
    binary,
    installedVersion,
    pinnedVersion,
    versionMatches: installedVersion === pinnedVersion,
    authCheckCommand,
    authRefreshExitCode: authRefreshResult.exitCode,
    loginCheckExitCode: loginCheckResult.exitCode,
    ...(invalidAuthExitCodes ? { invalidAuthExitCodes } : {}),
    supportsTags,
    supportsNewConversation,
    supportsUpdatedAtTimestamps,
    fallbackRequired: {
      localPillarMapping: !supportsTags,
      localSha256Hashing: !supportsUpdatedAtTimestamps
    }
  });
}
