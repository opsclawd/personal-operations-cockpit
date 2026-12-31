import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  IKnowledgeSourcePort,
  KnowledgeNotebookDescriptor,
  KnowledgeNotebookSnapshot,
  KnowledgeSourceAuthStatus
} from '@cockpit/application';
import {
  NotebookPillarMappingSchema,
  type NlmCliCapabilitiesDto
} from '@cockpit/contracts';
import {
  parseIsoDateTime,
  resolveNotebookPillar,
  type IsoDateTimeString,
  type NotebookPillarMapping
} from '@cockpit/domain';
import {
  runReadOnlyNlmProcess,
  type NlmCommandExecutionResult
} from './nlm-cli-contract.js';

export const DEFAULT_NLM_READ_ONLY_QUERY_PROMPT =
  'Summarize all active commitments, tasks, deadlines, reference facts, and current status without modifying this notebook.';

export class NlmCliAdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'NlmCliAdapterError';
    this.code = code;
  }
}

export interface NlmCliAdapterOptions {
  readonly binary?: string;
  readonly chromeProfileDir?: string;
  readonly authCheckCommand?: 'auth refresh' | 'login --check';
  readonly capabilities?: NlmCliCapabilitiesDto;
  readonly fallbackPillarMap?: NotebookPillarMapping;
  readonly queryPrompt?: string;
  readonly timeoutMs?: number;
  readonly now?: () => IsoDateTimeString;
  readonly remediationCommands?: readonly string[];
}

export function parseNotebookPillarMappingFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): NotebookPillarMapping | undefined {
  const inlineJson = env.NLM_NOTEBOOK_PILLAR_MAP?.trim();
  if (inlineJson) {
    return NotebookPillarMappingSchema.parse(JSON.parse(inlineJson));
  }

  const filePath = env.NLM_NOTEBOOK_PILLAR_MAP_FILE?.trim();
  if (filePath) {
    const raw = readFileSync(filePath, 'utf8');
    return NotebookPillarMappingSchema.parse(JSON.parse(raw));
  }

  return undefined;
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function tryParseIsoDateTime(value: unknown): IsoDateTimeString | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return undefined;
  }
  return parseIsoDateTime(value, 'updatedAt');
}

export class NlmCliAdapter implements IKnowledgeSourcePort {
  private readonly binary: string;
  private readonly chromeProfileDir?: string;
  private readonly authCheckCommand: 'auth refresh' | 'login --check';
  private readonly capabilities?: NlmCliCapabilitiesDto;
  private readonly fallbackPillarMap?: NotebookPillarMapping;
  private readonly queryPrompt: string;
  private readonly timeoutMs: number;
  private readonly now: () => IsoDateTimeString;
  private readonly remediationCommands: readonly string[];

  private serialQueue: Promise<unknown> = Promise.resolve();

  constructor(options: NlmCliAdapterOptions = {}) {
    this.binary = options.binary ?? process.env.NLM_CLI_BINARY ?? 'nlm';
    this.chromeProfileDir =
      options.chromeProfileDir ?? process.env.NLM_CHROME_PROFILE_DIR;
    this.capabilities = options.capabilities;
    this.authCheckCommand =
      options.authCheckCommand ?? options.capabilities?.authCheckCommand ?? 'auth refresh';
    this.fallbackPillarMap = options.fallbackPillarMap;
    this.queryPrompt = options.queryPrompt ?? DEFAULT_NLM_READ_ONLY_QUERY_PROMPT;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.now = options.now ?? (() => new Date().toISOString());
    this.remediationCommands =
      options.remediationCommands && options.remediationCommands.length > 0
        ? [...options.remediationCommands]
        : ['nlm auth refresh', 'nlm login'];
  }

  private enqueueSerial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.serialQueue.then(operation, operation);
    this.serialQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private execReadOnlyNlm(args: readonly string[]): Promise<NlmCommandExecutionResult> {
    const env: Record<string, string | undefined> = this.chromeProfileDir
      ? { NLM_CHROME_PROFILE_DIR: this.chromeProfileDir }
      : {};
    return runReadOnlyNlmProcess(this.binary, args, {
      env,
      timeoutMs: this.timeoutMs
    });
  }

  async checkAuth(): Promise<KnowledgeSourceAuthStatus> {
    const args =
      this.authCheckCommand === 'login --check'
        ? ['login', '--check']
        : ['auth', 'refresh'];
    const command = `nlm ${args.join(' ')}`;
    const result = await this.execReadOnlyNlm(args);

    if (result.exitCode === 0) {
      return {
        authenticated: true,
        exitCode: 0,
        command,
        message: result.stdout.trim() || undefined
      };
    }

    const detail = result.stderr.trim() || result.stdout.trim();
    return {
      authenticated: false,
      exitCode: result.exitCode,
      command,
      message: detail || `Pre-flight auth check "${command}" exited with ${result.exitCode}.`,
      remediationCommands: [...this.remediationCommands],
      remediationCommand: this.remediationCommands[0]
    };
  }

  async listNotebooks(): Promise<readonly KnowledgeNotebookDescriptor[]> {
    const result = await this.execReadOnlyNlm(['notebook', 'list', '--json']);
    if (result.exitCode !== 0) {
      throw new NlmCliAdapterError(
        'NLM_LIST_FAILED',
        `nlm notebook list exited with ${result.exitCode}: ${result.stderr.trim() || result.stdout.trim()}`
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout);
    } catch (error) {
      throw new NlmCliAdapterError(
        'NLM_LIST_INVALID_JSON',
        `Failed to parse nlm notebook list JSON: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    const rawItems = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { notebooks?: unknown }).notebooks)
        ? (parsed as { notebooks: unknown[] }).notebooks
        : null;

    if (!rawItems) {
      throw new NlmCliAdapterError(
        'NLM_LIST_INVALID_SHAPE',
        'nlm notebook list JSON must be an array or { notebooks: [...] }.'
      );
    }

    return rawItems.map((raw) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new NlmCliAdapterError(
          'NLM_LIST_INVALID_ITEM',
          'Each notebook entry must be an object.'
        );
      }
      const item = raw as Record<string, unknown>;
      const notebookId = String(item.notebookId ?? item.id ?? '').trim();
      const notebookName = String(
        item.notebookName ?? item.name ?? item.title ?? notebookId
      ).trim();
      const tags = Array.isArray(item.tags)
        ? item.tags.map((tag) => String(tag))
        : [];
      const pillar = resolveNotebookPillar({
        notebookId,
        tags,
        fallbackMap: this.fallbackPillarMap
      });
      const updatedAt = tryParseIsoDateTime(item.updatedAt ?? item.updated_at);
      const rawSha = item.contentSha256 ?? item.content_sha256;
      const contentSha256 = typeof rawSha === 'string' && rawSha.trim() ? rawSha.trim() : undefined;

      return {
        notebookId,
        notebookName,
        tags,
        pillar,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(contentSha256 !== undefined ? { contentSha256 } : {})
      };
    });
  }

  async fetchNotebookSnapshot(notebookId: string): Promise<KnowledgeNotebookSnapshot> {
    if (typeof notebookId !== 'string' || notebookId.trim().length === 0) {
      throw new NlmCliAdapterError(
        'NLM_INVALID_NOTEBOOK_ID',
        'notebookId must be a non-empty string.'
      );
    }
    const cleanNotebookId = notebookId.trim();

    if (this.capabilities && !this.capabilities.supportsNewConversation) {
      throw new NlmCliAdapterError(
        'NLM_NEW_CONVERSATION_UNSUPPORTED',
        'Verified nlm CLI capabilities do not support --new-conversation.'
      );
    }

    return this.enqueueSerial(async () => {
      const result = await this.execReadOnlyNlm([
        'notebook',
        'query',
        cleanNotebookId,
        this.queryPrompt,
        '--new-conversation',
        '--json'
      ]);

      if (result.exitCode !== 0) {
        throw new NlmCliAdapterError(
          'NLM_QUERY_FAILED',
          `nlm notebook query for "${cleanNotebookId}" exited with ${result.exitCode}: ${result.stderr.trim() || result.stdout.trim()}`
        );
      }

      const fetchedAt = this.now();
      let notebookName = cleanNotebookId;
      let tags: string[] = [];
      let cliUpdatedAt: IsoDateTimeString | undefined;
      let content = result.stdout;

      let parsed: unknown;
      let isJson = false;
      try {
        parsed = JSON.parse(result.stdout);
        isJson = true;
      } catch {
        // Plain-text stdout fallback: keep raw stdout as content.
      }

      if (isJson && typeof parsed === 'object' && parsed !== null) {
        const record = parsed as Record<string, unknown>;
        notebookName = String(
          record.notebookName ?? record.name ?? record.title ?? cleanNotebookId
        ).trim();
        tags = Array.isArray(record.tags)
          ? record.tags.map((tag) => String(tag))
          : [];
        cliUpdatedAt = tryParseIsoDateTime(record.updatedAt ?? record.updated_at);
        if (typeof record.content === 'string') {
          content = record.content;
        } else if (typeof record.answer === 'string') {
          content = record.answer;
        } else if (typeof record.response === 'string') {
          content = record.response;
        }
      }

      const pillar = resolveNotebookPillar({
        notebookId: cleanNotebookId,
        tags,
        fallbackMap: this.fallbackPillarMap
      });

      return {
        notebookId: cleanNotebookId,
        notebookName,
        tags,
        ...(cliUpdatedAt !== undefined ? { updatedAt: cliUpdatedAt } : {}),
        fetchedAt,
        updatedAtSource: cliUpdatedAt !== undefined ? 'cli_metadata' : 'local_fetch_fallback',
        pillar,
        content,
        contentSha256: sha256Hex(content)
      };
    });
  }
}
