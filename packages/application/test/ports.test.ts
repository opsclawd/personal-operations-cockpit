import { describe, expect, it } from 'vitest';
import { createPillarStatusBrief, createReferenceFact, createTask } from '@cockpit/domain';
import type {
  IAlertChannelPort,
  IKnowledgeSourcePort,
  IReferenceRepository,
  ISyncRunRepository,
  ITaskExtractorPort,
  ITaskRepository
} from '../src/index.js';

describe('@cockpit/application hexagonal port contracts', () => {
  it('allows implementing all six outbound ports purely with domain and contract types', async () => {
    const task = createTask({
      id: 'TSK-014',
      title: 'Verify insurance binder',
      priority: 'P1',
      primaryPillar: 'auto',
      owner: 'me',
      sourceNotebooks: [{ notebookId: 'nb-auto', notebookName: 'Auto' }],
      lastSyncedAt: '2026-01-08T15:00:00Z'
    });

    const fact = createReferenceFact({
      id: 'REF-009',
      category: 'Account',
      label: 'Policy Number',
      value: 'POL-9988',
      primaryPillar: 'auto',
      sourceNotebooks: [{ notebookId: 'nb-auto', notebookName: 'Auto' }],
      lastSyncedAt: '2026-01-08T15:00:00Z'
    });

    const brief = createPillarStatusBrief({
      pillar: 'auto',
      summary: 'Insurance binder active.',
      sourceNotebooks: [{ notebookId: 'nb-auto', notebookName: 'Auto' }],
      lastSyncedAt: '2026-01-08T15:00:00Z'
    });

    const taskRepo: ITaskRepository = {
      nextId: async () => 'TSK-015',
      findById: async (id) => (id === task.id ? task : null),
      findAll: async () => [task],
      findByDeduplicationKey: async () => null,
      save: async () => undefined,
      saveMany: async () => undefined
    };

    const refRepo: IReferenceRepository = {
      nextFactId: async () => 'REF-010',
      findFactById: async (id) => (id === fact.id ? fact : null),
      findFacts: async () => [fact],
      saveFact: async () => undefined,
      saveFacts: async () => undefined,
      findBriefByPillar: async (pillar) => (pillar === 'auto' ? brief : null),
      findAllBriefs: async () => [brief],
      saveBrief: async () => undefined
    };

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true }),
      listNotebooks: async () => [],
      fetchNotebookSnapshot: async (notebookId) => ({
        notebookId,
        notebookName: 'Auto',
        tags: ['auto'],
        updatedAt: '2026-01-08T15:00:00Z',
        content: 'Notes',
        contentSha256: 'a'.repeat(64)
      })
    };

    const extractor: ITaskExtractorPort = {
      extractDelta: async (req) => ({
        notebookId: req.notebook.notebookId,
        pillar: req.pillar,
        extractedAt: '2026-01-08T15:00:00Z',
        taskDeltas: [],
        factDeltas: []
      })
    };

    const syncRepo: ISyncRunRepository = {
      findNotebookSyncState: async () => null,
      findAllNotebookSyncStates: async () => [],
      saveNotebookSyncState: async () => undefined,
      recordSyncRun: async () => undefined,
      findLatestSyncRun: async () => null
    };

    const alertChannel: IAlertChannelPort = {
      notifySyncFailure: async () => undefined,
      notifySecurityFindings: async () => undefined
    };

    await expect(taskRepo.findById('TSK-014')).resolves.toEqual(task);
    await expect(refRepo.findBriefByPillar('auto')).resolves.toEqual(brief);
    await expect(knowledgeSource.checkAuth()).resolves.toEqual({ authenticated: true });
    await expect(syncRepo.findLatestSyncRun()).resolves.toBeNull();
    expect(extractor).toBeDefined();
    expect(alertChannel).toBeDefined();
  });
});
