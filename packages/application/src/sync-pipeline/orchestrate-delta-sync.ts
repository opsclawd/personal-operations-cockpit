import type {
  GlobalContextIndexDto,
  PillarBriefDeltaDto,
  PillarSyncErrorDto,
  SyncDeltaEnvelopeDto,
  SyncRunRecordDto,
  TaskDeltaItemDto,
  ReferenceFactDeltaItemDto
} from '@cockpit/contracts';
import {
  COCKPIT_PILLARS,
  createPillarStatusBrief,
  createSourceNotebook,
  DomainValidationError,
  parseIsoDateTime,
  parsePillar,
  redactSecrets,
  resolveNotebookPillar,
  SYNC_RUN_STALE_TIMEOUT_MINUTES,
  type IsoDateTimeString,
  type NotebookPillarMapping,
  type NotebookSyncState,
  type Pillar,
  type ReferenceFactSyncDelta,
  type SourceNotebook,
  type TaskSyncDelta
} from '@cockpit/domain';
import { ApplyReferenceSyncDeltasUseCase } from '../reference/apply-reference-deltas.js';
import type { IReferenceRepository } from '../reference/ports.js';
import { CollectChangedNotebooksUseCase } from '../sync/collect-changed-notebooks.js';
import type {
  IAlertChannelPort,
  IKnowledgeSourcePort,
  ISyncRunRepository,
  ITaskExtractorPort,
  KnowledgeNotebookDescriptor
} from '../sync/ports.js';
import { RunSyncPreflightAuthUseCase } from '../sync/preflight-auth.js';
import { ApplyTaskSyncDeltasUseCase } from '../tasks/apply-task-deltas.js';
import type { ITaskRepository } from '../tasks/ports.js';
import { compactGlobalContextIndex } from './context-compactor.js';
import { buildSecurityTaskDeltas, redactSyncDeltaEnvelope } from './envelope-redactor.js';
import type { ISyncLogger, ISyncTransactionManager } from './ports.js';

export interface OrchestrateDeltaSyncDependencies {
  readonly knowledgeSource: IKnowledgeSourcePort;
  readonly taskExtractor: ITaskExtractorPort;
  readonly taskRepository: ITaskRepository;
  readonly referenceRepository: IReferenceRepository;
  readonly syncRunRepository: ISyncRunRepository;
  readonly alertChannel: IAlertChannelPort;
  readonly transactionManager: ISyncTransactionManager;
  readonly fallbackPillarMap?: NotebookPillarMapping;
  readonly now?: () => IsoDateTimeString;
  readonly timeZone?: string;
  readonly logger?: ISyncLogger;
}

export interface OrchestrateDeltaSyncInput {
  readonly runId: string;
  readonly startedAt: IsoDateTimeString;
  readonly targetPillar?: Pillar;
  readonly staleTimeoutMinutes?: number;
  readonly tokenBudget?: number;
}

export interface OrchestrateDeltaSyncResult {
  readonly runId: string;
  readonly status: 'skipped_locked' | 'succeeded' | 'failed_auth' | 'failed_extraction';
  readonly leaseAcquired: boolean;
  readonly expiredStaleRunIds: readonly string[];
  readonly targetPillar?: Pillar;
  readonly pillarsChecked: number;
  readonly tasksAdded: number;
  readonly tasksUpdated: number;
  readonly tasksCompleted: number;
  readonly factsAdded: number;
  readonly factsUpdated: number;
  readonly factsCompleted: number;
  readonly redactionCount: number;
  readonly pillarErrors: readonly PillarSyncErrorDto[];
  readonly syncRun?: SyncRunRecordDto;
}

interface PillarDeltaStats {
  tasksAdded: number;
  tasksUpdated: number;
  tasksCompleted: number;
  factsAdded: number;
  factsUpdated: number;
  factsCompleted: number;
}

function toTaskSyncDelta(item: TaskDeltaItemDto): TaskSyncDelta {
  switch (item.action) {
    case 'ADD':
      return {
        action: 'ADD',
        title: item.title,
        details: item.details,
        subtopic: item.subtopic,
        priority: item.priority,
        primaryPillar: item.primaryPillar,
        owner: item.owner,
        dueDate: item.dueDate,
        sourceNotebooks: item.sourceNotebooks,
        deduplicationKey: item.deduplicationKey
      };
    case 'UPDATE':
      return {
        action: 'UPDATE',
        matchedTaskId: item.matchedTaskId,
        title: item.title,
        details: item.details,
        subtopic: item.subtopic,
        priority: item.priority,
        primaryPillar: item.primaryPillar,
        owner: item.owner,
        dueDate: item.dueDate,
        sourceNotebooks: item.sourceNotebooks
      };
    case 'MARK_DONE':
      return {
        action: 'MARK_DONE',
        matchedTaskId: item.matchedTaskId,
        reason: item.reason
      };
    case 'NO_CHANGE':
      return {
        action: 'NO_CHANGE',
        matchedTaskId: item.matchedTaskId
      };
  }
}

function toReferenceFactSyncDelta(item: ReferenceFactDeltaItemDto): ReferenceFactSyncDelta {
  switch (item.action) {
    case 'ADD':
      return {
        action: 'ADD',
        category: item.category,
        label: item.label,
        value: item.value,
        subtopic: item.subtopic,
        primaryPillar: item.primaryPillar,
        sourceNotebooks: item.sourceNotebooks
      };
    case 'UPDATE':
      return {
        action: 'UPDATE',
        matchedFactId: item.matchedFactId,
        category: item.category,
        label: item.label,
        value: item.value,
        subtopic: item.subtopic,
        primaryPillar: item.primaryPillar,
        sourceNotebooks: item.sourceNotebooks
      };
    case 'SUPERSEDE':
      return {
        action: 'SUPERSEDE',
        matchedFactId: item.matchedFactId,
        category: item.category,
        label: item.label,
        value: item.value,
        subtopic: item.subtopic,
        primaryPillar: item.primaryPillar,
        sourceNotebooks: item.sourceNotebooks
      };
    case 'NO_CHANGE':
      return {
        action: 'NO_CHANGE',
        matchedFactId: item.matchedFactId
      };
  }
}

function countTaskOutcomes(outcomes: readonly string[], stats: PillarDeltaStats): void {
  for (const outcome of outcomes) {
    if (outcome === 'added') stats.tasksAdded += 1;
    else if (outcome === 'updated') stats.tasksUpdated += 1;
    else if (outcome === 'marked_done') stats.tasksCompleted += 1;
  }
}

function countFactOutcomes(outcomes: readonly string[], stats: PillarDeltaStats): void {
  for (const outcome of outcomes) {
    if (outcome === 'added') stats.factsAdded += 1;
    else if (outcome === 'updated') stats.factsUpdated += 1;
    else if (outcome === 'superseded') stats.factsCompleted += 1;
  }
}

function resolveDescriptorPillar(
  descriptor: KnowledgeNotebookDescriptor,
  fallbackMap?: NotebookPillarMapping
): Pillar {
  if (descriptor.pillar !== undefined) {
    return descriptor.pillar;
  }
  return resolveNotebookPillar({
    notebookId: descriptor.notebookId,
    tags: descriptor.tags,
    fallbackMap
  });
}

function formatRedactedError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = redactSecrets(raw).redactedText.trim();
  return redacted.length > 0 ? redacted : 'Unknown sync error.';
}

function resolveFinishedAt(startedAt: IsoDateTimeString, candidate: IsoDateTimeString): IsoDateTimeString {
  return Date.parse(candidate) >= Date.parse(startedAt) ? candidate : startedAt;
}

export class OrchestrateDeltaSyncUseCase {
  private readonly now: () => IsoDateTimeString;

  constructor(private readonly deps: OrchestrateDeltaSyncDependencies) {
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  private async loadContextIndex(
    generatedAt: IsoDateTimeString,
    tokenBudget?: number
  ): Promise<GlobalContextIndexDto> {
    const [tasks, referenceFacts] = await Promise.all([
      this.deps.taskRepository.findAll(),
      this.deps.referenceRepository.findFacts({ statuses: ['active'] })
    ]);
    return compactGlobalContextIndex({
      tasks,
      referenceFacts,
      generatedAt,
      tokenBudget
    });
  }

  async execute(input: OrchestrateDeltaSyncInput): Promise<OrchestrateDeltaSyncResult> {
    if (typeof input.runId !== 'string' || input.runId.trim().length === 0) {
      throw new DomainValidationError('runId must be a non-empty string.');
    }
    const runId = input.runId.trim();
    const startedAt = parseIsoDateTime(input.startedAt, 'startedAt');
    const targetPillar =
      input.targetPillar !== undefined
        ? parsePillar(input.targetPillar, 'targetPillar')
        : undefined;
    const staleTimeoutMinutes =
      input.staleTimeoutMinutes ?? SYNC_RUN_STALE_TIMEOUT_MINUTES;
    if (!Number.isInteger(staleTimeoutMinutes) || staleTimeoutMinutes <= 0) {
      throw new DomainValidationError(
        `staleTimeoutMinutes must be a positive integer, received: ${String(staleTimeoutMinutes)}.`
      );
    }

    // Validate tokenBudget upfront before acquiring lease (NEG-1)
    if (input.tokenBudget !== undefined) {
      compactGlobalContextIndex({
        tasks: [],
        referenceFacts: [],
        generatedAt: startedAt,
        tokenBudget: input.tokenBudget
      });
    }

    const lease = await this.deps.syncRunRepository.acquireSyncLease(
      runId,
      startedAt,
      staleTimeoutMinutes
    );

    if (!lease.acquired) {
      this.deps.logger?.info('Sync skipped because active lease is held.', {
        runId,
        targetPillar
      });
      return Object.freeze({
        runId,
        status: 'skipped_locked',
        leaseAcquired: false,
        expiredStaleRunIds: lease.expiredStaleRunIds,
        targetPillar,
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        pillarErrors: Object.freeze([])
      });
    }

    try {
      const runningRecord: SyncRunRecordDto = {
        runId,
        startedAt,
        status: 'running',
        pillarsChecked: 0,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStates: []
      };

      await this.deps.syncRunRepository.recordSyncRun(runningRecord);

      const totals: PillarDeltaStats = {
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0
      };
      let pillarsChecked = 0;
      let redactionCount = 0;
      const pillarErrors: PillarSyncErrorDto[] = [];
      const committedNotebookStates = new Map<string, NotebookSyncState>();
      const affectedSecurityNotebooks = new Map<string, SourceNotebook>();
      let totalSecurityFindings = 0;

      try {
      const preflightUseCase = new RunSyncPreflightAuthUseCase({
        knowledgeSource: this.deps.knowledgeSource,
        syncRunRepository: this.deps.syncRunRepository,
        alertChannel: this.deps.alertChannel,
        now: this.now
      });
      const preflight = await preflightUseCase.execute({ runId, startedAt });
      if (!preflight.passed) {
        return Object.freeze({
          runId,
          status: 'failed_auth',
          leaseAcquired: true,
          expiredStaleRunIds: lease.expiredStaleRunIds,
          targetPillar,
          pillarsChecked: 0,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksCompleted: 0,
          factsAdded: 0,
          factsUpdated: 0,
          factsCompleted: 0,
          redactionCount: 0,
          pillarErrors: Object.freeze([]),
          syncRun: preflight.syncRun
        });
      }

      const persistedStates =
        await this.deps.syncRunRepository.findAllNotebookSyncStates();
      for (const state of persistedStates) {
        committedNotebookStates.set(state.notebookId, state);
      }

      // Build global six-pillar compacted context index BEFORE querying notebooks.
      let contextIndex = await this.loadContextIndex(startedAt, input.tokenBudget);

      const allDescriptors = await this.deps.knowledgeSource.listNotebooks();
      const descriptorsByPillar = new Map<Pillar, KnowledgeNotebookDescriptor[]>();

      for (const descriptor of allDescriptors) {
        const pillar = resolveDescriptorPillar(descriptor, this.deps.fallbackPillarMap);
        if (targetPillar !== undefined && pillar !== targetPillar) {
          continue;
        }
        const bucket = descriptorsByPillar.get(pillar) ?? [];
        bucket.push(descriptor);
        descriptorsByPillar.set(pillar, bucket);
      }

      const scheduledPillars = COCKPIT_PILLARS.filter((pillar) =>
        descriptorsByPillar.has(pillar)
      );

      const collector = new CollectChangedNotebooksUseCase({
        knowledgeSource: this.deps.knowledgeSource,
        now: this.now
      });

      for (const pillar of scheduledPillars) {
        const pillarDescriptors = descriptorsByPillar.get(pillar) ?? [];
        const preExtractionSecurityDeltas: TaskSyncDelta[] = [];

        try {
          const collection = await collector.execute({
            persistedStates: Array.from(committedNotebookStates.values()),
            fallbackPillarMap: this.deps.fallbackPillarMap,
            descriptors: pillarDescriptors,
            targetPillar
          });

          const extractedNotebooks: Array<{
            readonly envelope: SyncDeltaEnvelopeDto;
            readonly securityDeltas: readonly TaskSyncDelta[];
            readonly nextState: NotebookSyncState;
          }> = [];

          for (const item of collection.changed) {
            const notebook = createSourceNotebook({
              notebookId: item.snapshot.notebookId,
              notebookName: item.snapshot.notebookName
            });

            // Stage 1: Pre-extraction secret redaction
            const preRedaction = redactSecrets(item.snapshot.content);
            redactionCount += preRedaction.redactionCount;
            const preSecurityDeltas = buildSecurityTaskDeltas(preRedaction.findings, {
              notebook,
              pillar,
              stage: 'pre_extraction'
            });
            if (preRedaction.findings.length > 0) {
              totalSecurityFindings += preRedaction.findings.length;
              affectedSecurityNotebooks.set(notebook.notebookId, notebook);
              preExtractionSecurityDeltas.push(...preSecurityDeltas);
            }

            const rawEnvelope = await this.deps.taskExtractor.extractDelta({
              notebook,
              pillar,
              updatedAt: item.state.updatedAt,
              contentSha256: item.snapshot.contentSha256,
              notebookContent: preRedaction.redactedText,
              contextIndex
            });

            // Stage 2: Pre-persistence secret redaction
            const postRedaction = redactSyncDeltaEnvelope(rawEnvelope);
            redactionCount += postRedaction.redactionCount;
            const postSecurityDeltas = buildSecurityTaskDeltas(postRedaction.findings, {
              notebook,
              pillar,
              stage: 'pre_persistence'
            });
            if (postRedaction.findings.length > 0) {
              totalSecurityFindings += postRedaction.findings.length;
              affectedSecurityNotebooks.set(notebook.notebookId, notebook);
            }

            extractedNotebooks.push({
              envelope: postRedaction.redactedEnvelope,
              securityDeltas: [...preSecurityDeltas, ...postSecurityDeltas],
              nextState: item.state
            });
          }

          const pillarStats: PillarDeltaStats = {
            tasksAdded: 0,
            tasksUpdated: 0,
            tasksCompleted: 0,
            factsAdded: 0,
            factsUpdated: 0,
            factsCompleted: 0
          };

          if (extractedNotebooks.length > 0) {
            await this.deps.transactionManager.runInTransaction(async (scope) => {
              const applyTasks = new ApplyTaskSyncDeltasUseCase(scope.taskRepository);
              const applyFacts = new ApplyReferenceSyncDeltasUseCase(scope.referenceRepository);

              for (const entry of extractedNotebooks) {
                const syncedAt = entry.envelope.extractedAt;

                if (entry.securityDeltas.length > 0) {
                  const secRes = await applyTasks.execute({
                    deltas: entry.securityDeltas,
                    syncedAt,
                    timeZone: this.deps.timeZone
                  });
                  countTaskOutcomes(secRes.outcomes, pillarStats);
                }

                if (entry.envelope.taskDeltas.length > 0) {
                  const taskRes = await applyTasks.execute({
                    deltas: entry.envelope.taskDeltas.map(toTaskSyncDelta),
                    syncedAt,
                    timeZone: this.deps.timeZone
                  });
                  countTaskOutcomes(taskRes.outcomes, pillarStats);
                }

                if (entry.envelope.factDeltas.length > 0) {
                  const factRes = await applyFacts.execute({
                    deltas: entry.envelope.factDeltas.map(toReferenceFactSyncDelta),
                    syncedAt
                  });
                  countFactOutcomes(factRes.outcomes, pillarStats);
                }

                if (entry.envelope.pillarBrief !== undefined) {
                  const briefDto: PillarBriefDeltaDto = entry.envelope.pillarBrief;
                  const brief = createPillarStatusBrief({
                    pillar: briefDto.pillar,
                    summary: briefDto.summary,
                    sourceNotebooks: briefDto.sourceNotebooks,
                    lastSyncedAt: syncedAt
                  });
                  await scope.referenceRepository.saveBrief(brief);
                }

                await scope.syncRunRepository.saveNotebookSyncState(entry.nextState);
              }
            });

            for (const entry of extractedNotebooks) {
              committedNotebookStates.set(entry.nextState.notebookId, entry.nextState);
            }

            contextIndex = await this.loadContextIndex(this.now(), input.tokenBudget);
          }

          totals.tasksAdded += pillarStats.tasksAdded;
          totals.tasksUpdated += pillarStats.tasksUpdated;
          totals.tasksCompleted += pillarStats.tasksCompleted;
          totals.factsAdded += pillarStats.factsAdded;
          totals.factsUpdated += pillarStats.factsUpdated;
          totals.factsCompleted += pillarStats.factsCompleted;
          pillarsChecked += 1;
        } catch (error) {
          // If pre-extraction detected secrets before extraction/persistence failed,
          // still persist those deduplicated security tasks in an isolated transaction.
          if (preExtractionSecurityDeltas.length > 0) {
            try {
              await this.deps.transactionManager.runInTransaction(async (scope) => {
                const applyTasks = new ApplyTaskSyncDeltasUseCase(scope.taskRepository);
                const secRes = await applyTasks.execute({
                  deltas: preExtractionSecurityDeltas,
                  syncedAt: this.now(),
                  timeZone: this.deps.timeZone
                });
                countTaskOutcomes(secRes.outcomes, totals);
              });
            } catch {
              // Do not mask the primary pillar failure.
            }
          }

          const message = formatRedactedError(error);
          pillarErrors.push({
            pillar,
            errorCode: 'PILLAR_SYNC_FAILED',
            message
          });
          this.deps.logger?.error(`Pillar "${pillar}" sync failed.`, {
            runId,
            pillar,
            message
          });
        }
      }

      const finishedAt = resolveFinishedAt(startedAt, this.now());
      const hasErrors = pillarErrors.length > 0;
      const status: 'succeeded' | 'failed_extraction' = hasErrors
        ? 'failed_extraction'
        : 'succeeded';

      const finalRun: SyncRunRecordDto = {
        runId,
        startedAt,
        finishedAt,
        status,
        pillarsChecked,
        tasksAdded: totals.tasksAdded,
        tasksUpdated: totals.tasksUpdated,
        tasksCompleted: totals.tasksCompleted,
        factsAdded: totals.factsAdded,
        factsUpdated: totals.factsUpdated,
        factsCompleted: totals.factsCompleted,
        redactionCount,
        ...(hasErrors
          ? {
              errorCode: 'PILLAR_EXTRACTION_FAILED',
              errorMessage: pillarErrors.map((e) => `${e.pillar}: ${e.message}`).join('; '),
              errorSummary: `${pillarErrors.length} pillar(s) failed during sync extraction or persistence.`,
              pillarErrors,
              remediationHint: 'Inspect per-pillar errors and re-run sync.'
            }
          : {}),
        notebookStates: Array.from(committedNotebookStates.values())
      };

      await this.deps.syncRunRepository.recordSyncRun(finalRun);

      if (hasErrors) {
        await this.deps.alertChannel.notifySyncFailure({
          runId,
          occurredAt: finishedAt,
          errorCode: 'PILLAR_EXTRACTION_FAILED',
          message: finalRun.errorMessage ?? 'Pillar sync failed.',
          remediationCommands: ['pnpm --filter @cockpit/sync-worker start']
        });
      }

      if (totalSecurityFindings > 0 && affectedSecurityNotebooks.size > 0) {
        await this.deps.alertChannel.notifySecurityFindings({
          runId,
          occurredAt: finishedAt,
          findingsCount: totalSecurityFindings,
          affectedNotebooks: Array.from(affectedSecurityNotebooks.values())
        });
      }

      return Object.freeze({
        runId,
        status,
        leaseAcquired: true,
        expiredStaleRunIds: lease.expiredStaleRunIds,
        targetPillar,
        pillarsChecked,
        tasksAdded: totals.tasksAdded,
        tasksUpdated: totals.tasksUpdated,
        tasksCompleted: totals.tasksCompleted,
        factsAdded: totals.factsAdded,
        factsUpdated: totals.factsUpdated,
        factsCompleted: totals.factsCompleted,
        redactionCount,
        pillarErrors: Object.freeze(pillarErrors),
        syncRun: finalRun
      });
    } catch (error) {
      const finishedAt = resolveFinishedAt(startedAt, this.now());
      const message = formatRedactedError(error);
      const failedRun: SyncRunRecordDto = {
        runId,
        startedAt,
        finishedAt,
        status: 'failed_extraction',
        pillarsChecked,
        tasksAdded: totals.tasksAdded,
        tasksUpdated: totals.tasksUpdated,
        tasksCompleted: totals.tasksCompleted,
        factsAdded: totals.factsAdded,
        factsUpdated: totals.factsUpdated,
        factsCompleted: totals.factsCompleted,
        redactionCount,
        errorCode: 'SYNC_PIPELINE_FAILED',
        errorMessage: message,
        errorSummary: 'Sync pipeline failed unexpectedly before completion.',
        ...(pillarErrors.length > 0 ? { pillarErrors } : {}),
        remediationHint: 'Inspect sync worker logs and re-run sync.',
        notebookStates: Array.from(committedNotebookStates.values())
      };

      await this.deps.syncRunRepository.recordSyncRun(failedRun);
      await this.deps.alertChannel.notifySyncFailure({
        runId,
        occurredAt: finishedAt,
        errorCode: 'SYNC_PIPELINE_FAILED',
        message,
        remediationCommands: ['pnpm --filter @cockpit/sync-worker start']
      });

      return Object.freeze({
        runId,
        status: 'failed_extraction',
        leaseAcquired: true,
        expiredStaleRunIds: lease.expiredStaleRunIds,
        targetPillar,
        pillarsChecked,
        tasksAdded: totals.tasksAdded,
        tasksUpdated: totals.tasksUpdated,
        tasksCompleted: totals.tasksCompleted,
        factsAdded: totals.factsAdded,
        factsUpdated: totals.factsUpdated,
        factsCompleted: totals.factsCompleted,
        redactionCount,
        pillarErrors: Object.freeze(pillarErrors),
        syncRun: failedRun
      });
      }
    } finally {
      await this.deps.syncRunRepository.releaseSyncLease(runId);
    }
  }
}
