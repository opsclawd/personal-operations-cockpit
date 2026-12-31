import type { SyncFailureAlertDto, SyncRunRecordDto } from '@cockpit/contracts';
import {
  DomainValidationError,
  parseIsoDateTime,
  redactSecrets,
  type IsoDateTimeString
} from '@cockpit/domain';
import type {
  IAlertChannelPort,
  IKnowledgeSourcePort,
  ISyncRunRepository,
  KnowledgeSourceAuthStatus
} from './ports.js';

export const DEFAULT_NLM_AUTH_REMEDIATION_COMMANDS = [
  'nlm auth refresh',
  'nlm login'
] as const;

export interface RunSyncPreflightAuthDependencies {
  readonly knowledgeSource: IKnowledgeSourcePort;
  readonly syncRunRepository: ISyncRunRepository;
  readonly alertChannel: IAlertChannelPort;
  readonly now?: () => IsoDateTimeString;
  readonly remediationCommands?: readonly string[];
}

export interface RunSyncPreflightAuthInput {
  readonly runId: string;
  readonly startedAt: IsoDateTimeString;
  readonly finishedAt?: IsoDateTimeString;
}

export type RunSyncPreflightAuthResult =
  | {
      readonly passed: true;
      readonly runId: string;
      readonly checkedAt: IsoDateTimeString;
      readonly authStatus: KnowledgeSourceAuthStatus;
    }
  | {
      readonly passed: false;
      readonly runId: string;
      readonly authStatus: KnowledgeSourceAuthStatus;
      readonly syncRun: SyncRunRecordDto;
      readonly alert: SyncFailureAlertDto;
    };

function resolveNonDecreasingFinishedAt(
  startedAt: IsoDateTimeString,
  candidate: IsoDateTimeString
): IsoDateTimeString {
  const validCandidate = parseIsoDateTime(candidate, 'finishedAt');
  return Date.parse(validCandidate) >= Date.parse(startedAt) ? validCandidate : startedAt;
}

function buildRemediationCommands(
  authStatus: KnowledgeSourceAuthStatus,
  fallbackCommands: readonly string[]
): readonly string[] {
  if (authStatus.remediationCommands && authStatus.remediationCommands.length > 0) {
    return [...authStatus.remediationCommands];
  }
  if (authStatus.remediationCommand && authStatus.remediationCommand.trim().length > 0) {
    return [authStatus.remediationCommand.trim()];
  }
  return [...fallbackCommands];
}

function formatRemediationHint(commands: readonly string[]): string {
  if (commands.length === 0) {
    return 'Run "nlm auth refresh" or "nlm login" to re-authenticate.';
  }
  if (commands.length === 1) {
    return `Run "${commands[0]}" to re-authenticate.`;
  }
  const quoted = commands.map((cmd) => `"${cmd}"`).join(' or ');
  return `Run ${quoted} to re-authenticate.`;
}

export class RunSyncPreflightAuthUseCase {
  private readonly knowledgeSource: IKnowledgeSourcePort;
  private readonly syncRunRepository: ISyncRunRepository;
  private readonly alertChannel: IAlertChannelPort;
  private readonly now: () => IsoDateTimeString;
  private readonly remediationCommands: readonly string[];

  constructor(deps: RunSyncPreflightAuthDependencies) {
    this.knowledgeSource = deps.knowledgeSource;
    this.syncRunRepository = deps.syncRunRepository;
    this.alertChannel = deps.alertChannel;
    this.now = deps.now ?? (() => new Date().toISOString());
    this.remediationCommands =
      deps.remediationCommands && deps.remediationCommands.length > 0
        ? [...deps.remediationCommands]
        : [...DEFAULT_NLM_AUTH_REMEDIATION_COMMANDS];
  }

  async execute(input: RunSyncPreflightAuthInput): Promise<RunSyncPreflightAuthResult> {
    if (typeof input.runId !== 'string' || input.runId.trim().length === 0) {
      throw new DomainValidationError('runId must be a non-empty string.');
    }
    const runId = input.runId.trim();
    const startedAt = parseIsoDateTime(input.startedAt, 'startedAt');

    const authStatus = await this.knowledgeSource.checkAuth();
    if (authStatus.authenticated) {
      return {
        passed: true,
        runId,
        checkedAt: startedAt,
        authStatus
      };
    }

    const finishedAt = resolveNonDecreasingFinishedAt(
      startedAt,
      input.finishedAt ?? this.now()
    );
    const remediationCommands = buildRemediationCommands(
      authStatus,
      this.remediationCommands
    );
    const remediationHint = formatRemediationHint(remediationCommands);
    const exitDetail =
      authStatus.exitCode !== undefined ? ` (exit code ${authStatus.exitCode})` : '';
    const rawMessage =
      authStatus.message && authStatus.message.trim().length > 0
        ? authStatus.message.trim()
        : `NotebookLM pre-flight authentication check failed${exitDetail}.`;
    const message = redactSecrets(rawMessage).redactedText;

    const syncRun: SyncRunRecordDto = {
      runId,
      startedAt,
      finishedAt,
      status: 'failed_auth',
      pillarsChecked: 0,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorCode: 'NLM_AUTH_FAILED',
      errorMessage: `${message}${exitDetail && !message.includes('exit code') ? exitDetail : ''}`,
      errorSummary: 'NotebookLM authentication pre-flight check failed.',
      remediationHint,
      notebookStates: []
    };

    const alert: SyncFailureAlertDto = {
      runId,
      occurredAt: finishedAt,
      errorCode: 'NLM_AUTH_FAILED',
      message,
      remediationCommands: [...remediationCommands]
    };

    await this.syncRunRepository.recordSyncRun(syncRun);
    await this.alertChannel.notifySyncFailure(alert);

    return {
      passed: false,
      runId,
      authStatus,
      syncRun,
      alert
    };
  }
}
