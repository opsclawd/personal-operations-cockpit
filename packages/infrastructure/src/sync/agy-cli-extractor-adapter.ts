import { spawn } from 'node:child_process';
import type { ITaskExtractorPort } from '@cockpit/application';
import {
  SyncDeltaEnvelopeSchema,
  SyncExtractionRequestDtoSchema,
  type SyncDeltaEnvelopeDto,
  type SyncExtractionRequestDto
} from '@cockpit/contracts';

export const DEFAULT_AGY_EXTRACTION_TIMEOUT_MS = 240_000;
export const AGY_MAX_MALFORMED_JSON_RETRIES = 1;

export class AgyExtractorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyExtractorConfigError';
  }
}

export type AgyExtractorErrorCode =
  | 'EXTRACTOR_TIMEOUT'
  | 'EXTRACTOR_MALFORMED_JSON'
  | 'EXTRACTOR_SCHEMA_VALIDATION_FAILED'
  | 'EXTRACTOR_PROCESS_FAILED'
  | 'EXTRACTOR_SPAWN_FAILED';

export class AgyExtractorError extends Error {
  readonly code: AgyExtractorErrorCode;
  readonly attempts: number;
  readonly retryCount: number;
  readonly exitCode?: number;

  constructor(
    code: AgyExtractorErrorCode,
    message: string,
    details: {
      readonly attempts: number;
      readonly retryCount: number;
      readonly exitCode?: number;
    }
  ) {
    super(message);
    this.name = 'AgyExtractorError';
    this.code = code;
    this.attempts = details.attempts;
    this.retryCount = details.retryCount;
    this.exitCode = details.exitCode;
  }
}

export function parseAgyExtractionTimeoutMs(
  env: Readonly<Record<string, string | undefined>> = process.env
): number {
  const raw = env.AGY_EXTRACTION_TIMEOUT_MS;
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_AGY_EXTRACTION_TIMEOUT_MS;
  }

  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AgyExtractorConfigError(
      `Invalid AGY_EXTRACTION_TIMEOUT_MS "${raw}": must be a positive integer in milliseconds.`
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new AgyExtractorConfigError(
      `Invalid AGY_EXTRACTION_TIMEOUT_MS "${raw}": must be a positive integer in milliseconds.`
    );
  }

  return parsed;
}

export interface AgyCliExtractorAdapterOptions {
  readonly binary?: string;
  readonly args?: readonly string[];
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface ExtractorProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export class AgyCliExtractorAdapter implements ITaskExtractorPort {
  private readonly binary: string;
  private readonly args: readonly string[];
  private readonly timeoutMs: number;
  private readonly baseEnv: Readonly<Record<string, string | undefined>>;

  constructor(options: AgyCliExtractorAdapterOptions = {}) {
    const env = options.env ?? process.env;
    this.binary = options.binary ?? env.AGY_CLI_BINARY ?? 'agy';
    this.args = options.args ?? [];
    this.timeoutMs = options.timeoutMs ?? parseAgyExtractionTimeoutMs(env);
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new AgyExtractorConfigError(
        `Invalid AgyCliExtractorAdapter timeoutMs: ${String(this.timeoutMs)}`
      );
    }
    this.baseEnv = env;
  }

  private invokeCliOnce(
    serializedInput: string,
    remainingMs: number,
    attempt: number
  ): Promise<ExtractorProcessResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.binary, [...this.args], {
        env: {
          ...process.env,
          ...this.baseEnv,
          AGY_EXTRACTION_ATTEMPT: String(attempt),
          AGY_EXTRACTION_RETRY: attempt > 1 ? '1' : '0'
        },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let settled = false;
      let killEscalationTimer: ReturnType<typeof setTimeout> | undefined;

      const timeoutTimer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        child.kill('SIGTERM');
        killEscalationTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
          }
        }, 250);
        killEscalationTimer.unref();
        reject(
          new AgyExtractorError(
            'EXTRACTOR_TIMEOUT',
            `agy extraction exceeded ${this.timeoutMs}ms per-pillar timeout.`,
            {
              attempts: attempt,
              retryCount: attempt - 1
            }
          )
        );
      }, remainingMs);
      timeoutTimer.unref();

      const cleanupTimers = (): void => {
        clearTimeout(timeoutTimer);
        if (killEscalationTimer) {
          clearTimeout(killEscalationTimer);
        }
      };

      child.once('exit', () => {
        if (killEscalationTimer) {
          clearTimeout(killEscalationTimer);
        }
      });

      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

      child.on('error', (error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupTimers();
        reject(
          new AgyExtractorError(
            'EXTRACTOR_SPAWN_FAILED',
            `Failed to spawn agy extractor binary "${this.binary}": ${error.message}`,
            {
              attempts: attempt,
              retryCount: attempt - 1
            }
          )
        );
      });

      child.on('close', (code) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupTimers();
        resolve({
          exitCode: code ?? 1,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8')
        });
      });

      child.stdin.on('error', () => {
        // Ignore EPIPE if child exits before reading stdin.
      });
      child.stdin.end(serializedInput);
    });
  }

  async extractDelta(request: SyncExtractionRequestDto): Promise<SyncDeltaEnvelopeDto> {
    const validatedRequest = SyncExtractionRequestDtoSchema.parse(request);
    const serializedInput = JSON.stringify(validatedRequest);
    const deadlineMs = Date.now() + this.timeoutMs;

    let attempt = 1;
    while (true) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        throw new AgyExtractorError(
          'EXTRACTOR_TIMEOUT',
          `agy extraction exceeded ${this.timeoutMs}ms per-pillar timeout.`,
          {
            attempts: attempt - 1,
            retryCount: Math.max(0, attempt - 2)
          }
        );
      }

      const result = await this.invokeCliOnce(serializedInput, remainingMs, attempt);
      if (result.exitCode !== 0) {
        throw new AgyExtractorError(
          'EXTRACTOR_PROCESS_FAILED',
          `agy extractor exited with code ${result.exitCode}: ${result.stderr.trim() || result.stdout.trim()}`,
          {
            attempts: attempt,
            retryCount: attempt - 1,
            exitCode: result.exitCode
          }
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(result.stdout);
      } catch (error) {
        if (attempt <= AGY_MAX_MALFORMED_JSON_RETRIES) {
          attempt += 1;
          continue;
        }
        throw new AgyExtractorError(
          'EXTRACTOR_MALFORMED_JSON',
          `agy extractor returned malformed JSON after ${attempt} attempts: ${error instanceof Error ? error.message : String(error)}`,
          {
            attempts: attempt,
            retryCount: attempt - 1
          }
        );
      }

      const validation = SyncDeltaEnvelopeSchema.safeParse(parsedJson);
      if (!validation.success) {
        throw new AgyExtractorError(
          'EXTRACTOR_SCHEMA_VALIDATION_FAILED',
          `agy extractor output failed strict Zod schema validation: ${validation.error.message}`,
          {
            attempts: attempt,
            retryCount: attempt - 1
          }
        );
      }

      if (
        validation.data.notebookId !== validatedRequest.notebook.notebookId ||
        validation.data.pillar !== validatedRequest.pillar
      ) {
        throw new AgyExtractorError(
          'EXTRACTOR_SCHEMA_VALIDATION_FAILED',
          `agy extractor output notebookId/pillar ("${validation.data.notebookId}"/"${validation.data.pillar}") does not match request ("${validatedRequest.notebook.notebookId}"/"${validatedRequest.pillar}").`,
          {
            attempts: attempt,
            retryCount: attempt - 1
          }
        );
      }

      return validation.data;
    }
  }
}
