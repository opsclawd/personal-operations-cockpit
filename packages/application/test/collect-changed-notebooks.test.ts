import { describe, expect, it } from 'vitest';
import { createNotebookSyncState } from '@cockpit/domain';
import {
  CollectChangedNotebooksUseCase,
  type IKnowledgeSourcePort
} from '../src/index.js';

const HASH_A = 'a'.repeat(64);
const HASH_B1 = 'b'.repeat(64);
const HASH_B2 = 'c'.repeat(64);

describe('CollectChangedNotebooksUseCase', () => {
  it('skips unchanged notebooks without fetching when CLI metadata updatedAt matches', async () => {
    const fetchedIds: string[] = [];
    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () => [
        {
          notebookId: 'nb-a',
          notebookName: 'Manotick',
          tags: ['pillar:manotick'],
          updatedAt: '2026-01-08T06:00:00Z'
        },
        {
          notebookId: 'nb-b',
          notebookName: 'Auto',
          tags: ['pillar:auto'],
          updatedAt: '2026-01-08T07:00:00Z'
        }
      ],
      fetchNotebookSnapshot: async (notebookId) => {
        fetchedIds.push(notebookId);
        return {
          notebookId,
          notebookName: 'Auto',
          tags: ['pillar:auto'],
          updatedAt: '2026-01-08T07:00:00Z',
          fetchedAt: '2026-01-08T07:05:00Z',
          updatedAtSource: 'cli_metadata',
          content: 'Updated auto notes',
          contentSha256: HASH_B2
        };
      }
    };

    const persisted = [
      createNotebookSyncState({
        notebookId: 'nb-a',
        notebookName: 'Manotick',
        pillar: 'manotick',
        updatedAt: '2026-01-08T06:00:00Z',
        contentSha256: HASH_A
      }),
      createNotebookSyncState({
        notebookId: 'nb-b',
        notebookName: 'Auto',
        pillar: 'auto',
        updatedAt: '2026-01-08T06:00:00Z',
        contentSha256: HASH_B1
      })
    ];

    const useCase = new CollectChangedNotebooksUseCase({ knowledgeSource });
    const result = await useCase.execute({ persistedStates: persisted });

    expect(fetchedIds).toEqual(['nb-b']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.descriptor.notebookId).toBe('nb-a');
    expect(result.skipped[0]?.reason).toBe('unchanged_metadata');
    expect(result.changed).toHaveLength(1);
    expect(result.changed[0]?.state).toMatchObject({
      notebookId: 'nb-b',
      pillar: 'auto',
      updatedAt: '2026-01-08T07:00:00Z',
      contentSha256: HASH_B2
    });
  });

  it('skips unchanged notebooks via SHA-256 fallback across repeated runs when CLI updatedAt is absent', async () => {
    let currentHash = HASH_A;
    let currentTime = '2026-01-08T06:30:00Z';

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () => [
        {
          notebookId: 'nb-a',
          notebookName: 'Manotick',
          tags: []
        }
      ],
      fetchNotebookSnapshot: async (notebookId) => ({
        notebookId,
        notebookName: 'Manotick',
        tags: [],
        updatedAt: undefined,
        fetchedAt: currentTime,
        updatedAtSource: 'local_fetch_fallback',
        content: `content-${currentHash}`,
        contentSha256: currentHash
      })
    };

    const useCase = new CollectChangedNotebooksUseCase({
      knowledgeSource,
      now: () => currentTime
    });

    // Run 1: new notebook -> changed, updatedAt = T1
    const run1 = await useCase.execute({
      persistedStates: [],
      fallbackPillarMap: { 'nb-a': 'manotick' }
    });
    expect(run1.changed).toHaveLength(1);
    expect(run1.changed[0]?.state.updatedAt).toBe('2026-01-08T06:30:00Z');

    // Run 2: later fetch time T2, identical SHA-256 -> skipped with T1 preserved
    currentTime = '2026-01-08T17:30:00Z';
    const run2 = await useCase.execute({
      persistedStates: run1.nextStates,
      fallbackPillarMap: { 'nb-a': 'manotick' }
    });
    expect(run2.changed).toHaveLength(0);
    expect(run2.skipped).toHaveLength(1);
    expect(run2.skipped[0]?.reason).toBe('unchanged_sha256');
    expect(run2.nextStates[0]?.updatedAt).toBe('2026-01-08T06:30:00Z');

    // Run 3: later fetch time T3, changed SHA-256 -> changed, updatedAt = T3
    currentTime = '2026-01-09T06:30:00Z';
    currentHash = HASH_B2;
    const run3 = await useCase.execute({
      persistedStates: run2.nextStates,
      fallbackPillarMap: { 'nb-a': 'manotick' }
    });
    expect(run3.changed).toHaveLength(1);
    expect(run3.changed[0]?.state.updatedAt).toBe('2026-01-09T06:30:00Z');
    expect(run3.changed[0]?.state.contentSha256).toBe(HASH_B2);
  });
});
