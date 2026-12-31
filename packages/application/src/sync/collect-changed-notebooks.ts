import {
  createNotebookSyncState,
  parsePillar,
  resolveNotebookPillar,
  shouldSkipUnchangedNotebook,
  type IsoDateTimeString,
  type NotebookPillarMapping,
  type NotebookSyncState,
  type Pillar
} from '@cockpit/domain';
import type {
  IKnowledgeSourcePort,
  KnowledgeNotebookDescriptor,
  KnowledgeNotebookSnapshot
} from './ports.js';

export interface CollectChangedNotebooksDependencies {
  readonly knowledgeSource: IKnowledgeSourcePort;
  readonly now?: () => IsoDateTimeString;
}

export interface CollectChangedNotebooksInput {
  readonly persistedStates: readonly NotebookSyncState[];
  readonly fallbackPillarMap?: NotebookPillarMapping;
  readonly targetPillar?: Pillar;
  readonly descriptors?: readonly KnowledgeNotebookDescriptor[];
}

export interface ChangedNotebookItem {
  readonly descriptor: KnowledgeNotebookDescriptor;
  readonly snapshot: KnowledgeNotebookSnapshot;
  readonly state: NotebookSyncState;
}

export interface SkippedNotebookItem {
  readonly descriptor: KnowledgeNotebookDescriptor;
  readonly state: NotebookSyncState;
  readonly reason: 'unchanged_metadata' | 'unchanged_sha256';
}

export interface CollectChangedNotebooksResult {
  readonly changed: readonly ChangedNotebookItem[];
  readonly skipped: readonly SkippedNotebookItem[];
  readonly nextStates: readonly NotebookSyncState[];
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

export class CollectChangedNotebooksUseCase {
  private readonly knowledgeSource: IKnowledgeSourcePort;
  private readonly now: () => IsoDateTimeString;

  constructor(deps: CollectChangedNotebooksDependencies) {
    this.knowledgeSource = deps.knowledgeSource;
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  async execute(input: CollectChangedNotebooksInput): Promise<CollectChangedNotebooksResult> {
    const targetPillar =
      input.targetPillar !== undefined
        ? parsePillar(input.targetPillar, 'targetPillar')
        : undefined;
    const previousById = new Map<string, NotebookSyncState>(
      input.persistedStates.map((state) => [state.notebookId, state])
    );

    const descriptors =
      input.descriptors ?? (await this.knowledgeSource.listNotebooks());
    const changed: ChangedNotebookItem[] = [];
    const skipped: SkippedNotebookItem[] = [];
    const nextStates: NotebookSyncState[] = [];

    // Evaluate and fetch notebooks strictly sequentially so NotebookLM queries never overlap.
    for (const descriptor of descriptors) {
      const previousState = previousById.get(descriptor.notebookId);
      const descriptorPillar = resolveDescriptorPillar(descriptor, input.fallbackPillarMap);
      if (targetPillar !== undefined && descriptorPillar !== targetPillar) {
        continue;
      }

      if (descriptor.updatedAt !== undefined && previousState !== undefined) {
        const timestampMatches = previousState.updatedAt === descriptor.updatedAt;
        const hashMatches =
          descriptor.contentSha256 === undefined ||
          previousState.contentSha256 === descriptor.contentSha256;

        if (timestampMatches && hashMatches) {
          skipped.push({
            descriptor,
            state: previousState,
            reason: 'unchanged_metadata'
          });
          nextStates.push(previousState);
          continue;
        }
      }

      const snapshot = await this.knowledgeSource.fetchNotebookSnapshot(descriptor.notebookId);
      const resolvedPillar =
        snapshot.pillar ??
        resolveNotebookPillar({
          notebookId: snapshot.notebookId,
          tags: snapshot.tags.length > 0 ? snapshot.tags : descriptor.tags,
          fallbackMap: input.fallbackPillarMap ?? {
            [descriptor.notebookId]: descriptorPillar
          }
        });

      if (descriptor.updatedAt === undefined && snapshot.updatedAt === undefined) {
        if (previousState !== undefined && previousState.contentSha256 === snapshot.contentSha256) {
          const candidateState = createNotebookSyncState({
            notebookId: snapshot.notebookId,
            notebookName: snapshot.notebookName,
            pillar: resolvedPillar,
            updatedAt: previousState.updatedAt,
            contentSha256: snapshot.contentSha256
          });
          if (shouldSkipUnchangedNotebook(previousState, candidateState)) {
            skipped.push({
              descriptor,
              state: previousState,
              reason: 'unchanged_sha256'
            });
            nextStates.push(previousState);
            continue;
          }
        }

        const observedAt = snapshot.fetchedAt ?? this.now();
        const nextState = createNotebookSyncState({
          notebookId: snapshot.notebookId,
          notebookName: snapshot.notebookName,
          pillar: resolvedPillar,
          updatedAt: observedAt,
          contentSha256: snapshot.contentSha256
        });
        changed.push({ descriptor, snapshot, state: nextState });
        nextStates.push(nextState);
        continue;
      }

      const effectiveUpdatedAt =
        snapshot.updatedAt ?? descriptor.updatedAt ?? snapshot.fetchedAt ?? this.now();
      const candidateState = createNotebookSyncState({
        notebookId: snapshot.notebookId,
        notebookName: snapshot.notebookName,
        pillar: resolvedPillar,
        updatedAt: effectiveUpdatedAt,
        contentSha256: snapshot.contentSha256
      });

      if (shouldSkipUnchangedNotebook(previousState, candidateState) && previousState !== undefined) {
        skipped.push({
          descriptor,
          state: previousState,
          reason: 'unchanged_metadata'
        });
        nextStates.push(previousState);
        continue;
      }

      changed.push({ descriptor, snapshot, state: candidateState });
      nextStates.push(candidateState);
    }

    return {
      changed,
      skipped,
      nextStates
    };
  }
}
