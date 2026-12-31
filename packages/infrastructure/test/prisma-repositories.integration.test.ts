import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PruneSyncRunsUseCase } from '@cockpit/application';
import {
  createNotebookSyncState,
  createPillarStatusBrief,
  createReferenceFact,
  createTask,
  DomainInvariantError,
  DomainValidationError
} from '@cockpit/domain';
import {
  PrismaCoreRepository,
  PrismaReferenceRepository,
  PrismaSyncRunRepository,
  PrismaTaskRepository
} from '../src/index.js';
import {
  startEphemeralPostgres,
  truncateAllTables,
  type EphemeralPostgresInstance
} from './helpers/pg-test-harness.js';

const SYNC_TS = '2026-04-01T12:00:00.000Z';
const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];

describe('Prisma PostgreSQL persistence adapters (integration)', () => {
  let pg: EphemeralPostgresInstance;
  let coreRepo: PrismaCoreRepository;
  let taskRepo: PrismaTaskRepository;
  let refRepo: PrismaReferenceRepository;
  let syncRepo: PrismaSyncRunRepository;

  beforeAll(async () => {
    pg = await startEphemeralPostgres();
    coreRepo = new PrismaCoreRepository(pg.prisma);
    taskRepo = new PrismaTaskRepository(pg.prisma);
    refRepo = new PrismaReferenceRepository(pg.prisma);
    syncRepo = new PrismaSyncRunRepository(pg.prisma);
  }, 60_000);

  afterAll(async () => {
    await pg?.stop();
  }, 30_000);

  beforeEach(async () => {
    await truncateAllTables(pg.prisma);
  });

  it('persists and retrieves Task, ReferenceFact, PillarStatusBrief, and exact NotebookSyncState fingerprints', async () => {
    await expect(coreRepo.ping()).resolves.toBe(true);

    const taskId = await taskRepo.nextId();
    expect(taskId).toBe('TSK-001');

    const task = createTask({
      id: taskId,
      title: 'Confirm wire transfer instructions',
      details: 'Verify lawyer trust account coordinates.',
      subtopic: 'Closing',
      priority: 'P1',
      primaryPillar: 'manotick',
      owner: 'waiting_on:Jane',
      status: 'open',
      dueDate: '2026-04-10',
      nextChaseDate: '2026-04-03',
      aliases: ['Wire confirmation'],
      lockedFields: ['priority'],
      sourceNotebooks: NOTEBOOK,
      needsReview: true,
      lastSyncedAt: SYNC_TS,
      deduplicationKey: 'manotick-wire-transfer'
    });
    await taskRepo.save(task);

    const loadedTask = await taskRepo.findById(taskId);
    expect(loadedTask).toEqual(task);
    await expect(taskRepo.findByDeduplicationKey('manotick-wire-transfer')).resolves.toEqual(
      task
    );
    await expect(
      taskRepo.findAll({ pillar: 'manotick', ownerFilter: 'waiting_on', needsReview: true })
    ).resolves.toEqual([task]);

    const factId = await refRepo.nextFactId();
    expect(factId).toBe('REF-001');

    const fact = createReferenceFact({
      id: factId,
      category: 'Amount',
      label: 'Closing Wire',
      value: '$125,000',
      primaryPillar: 'manotick',
      pinned: true,
      lockedFields: ['value'],
      status: 'active',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    await refRepo.saveFact(fact);

    const loadedFact = await refRepo.findFactById(factId);
    expect(loadedFact).toEqual(fact);
    await expect(
      refRepo.findFacts({ pillar: 'manotick', category: 'Amount', pinnedOnly: true })
    ).resolves.toEqual([fact]);

    const brief = createPillarStatusBrief({
      pillar: 'manotick',
      summary: 'Closing scheduled for April 10.',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    await refRepo.saveBrief(brief);
    await expect(refRepo.findBriefByPillar('manotick')).resolves.toEqual(brief);

    const exactUpdatedAt = '2026-04-01T08:15:30.123-04:00';
    const sha = 'a'.repeat(64);
    const nbState = createNotebookSyncState({
      notebookId: 'nb-1',
      notebookName: 'Manotick House',
      pillar: 'manotick',
      updatedAt: exactUpdatedAt,
      contentSha256: sha
    });
    await syncRepo.saveNotebookSyncState(nbState);

    const loadedNbState = await syncRepo.findNotebookSyncState('nb-1');
    expect(loadedNbState).toEqual(nbState);
    expect(loadedNbState?.updatedAt).toBe(exactUpdatedAt);
    expect(loadedNbState?.contentSha256).toBe(sha);
  });

  it('records append-only SyncRun entries for running -> succeeded without modifying prior entries', async () => {
    const priorRun = {
      runId: 'run-prior',
      startedAt: '2026-03-31T10:00:00.000Z',
      finishedAt: '2026-03-31T10:02:00.000Z',
      status: 'succeeded' as const,
      pillarsChecked: 6,
      tasksAdded: 1,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 1,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    };
    await syncRepo.recordSyncRun(priorRun);

    const running = {
      runId: 'run-current',
      startedAt: '2026-04-01T10:00:00.000Z',
      status: 'running' as const,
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
    await syncRepo.recordSyncRun(running);

    const succeeded = {
      ...running,
      status: 'succeeded' as const,
      finishedAt: '2026-04-01T10:03:00.000Z',
      pillarsChecked: 6,
      tasksAdded: 2,
      tasksUpdated: 1,
      tasksCompleted: 3,
      factsAdded: 4,
      factsUpdated: 2,
      factsCompleted: 1
    };
    await syncRepo.recordSyncRun(succeeded);

    await expect(syncRepo.findSyncRunById('run-current')).resolves.toEqual(succeeded);
    await expect(syncRepo.findSyncRunById('run-prior')).resolves.toEqual(priorRun);
    await expect(syncRepo.findLatestSyncRun()).resolves.toEqual(succeeded);

    // Completed entries are immutable in the append-only audit store.
    await expect(
      syncRepo.recordSyncRun({ ...priorRun, tasksAdded: 99 })
    ).rejects.toThrow(DomainInvariantError);
  });

  it('records independent failed_auth and failed_extraction SyncRuns with per-pillar error details and remediation hints', async () => {
    const failedAuth = {
      runId: 'run-auth-fail',
      startedAt: '2026-04-01T08:00:00.000Z',
      finishedAt: '2026-04-01T08:00:10.000Z',
      status: 'failed_auth' as const,
      pillarsChecked: 0,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorSummary: 'NotebookLM authentication expired',
      pillarErrors: [
        {
          pillar: 'manotick' as const,
          notebookId: 'nb-1',
          errorCode: 'AUTH_EXPIRED',
          message: 'Session cookie expired'
        }
      ],
      remediationHint: 'Run nlm login to refresh NotebookLM credentials.',
      notebookStates: []
    };

    const failedExtraction = {
      runId: 'run-extract-fail',
      startedAt: '2026-04-01T09:00:00.000Z',
      finishedAt: '2026-04-01T09:01:00.000Z',
      status: 'failed_extraction' as const,
      pillarsChecked: 3,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorSummary: 'Extractor returned malformed JSON envelope',
      pillarErrors: [
        {
          pillar: 'auto' as const,
          notebookId: 'nb-auto',
          errorCode: 'SCHEMA_INVALID',
          message: 'Unexpected token in delta response'
        }
      ],
      remediationHint: 'Inspect extraction logs for nb-auto and re-run sync.',
      notebookStates: []
    };

    await syncRepo.recordSyncRun(failedAuth);
    await syncRepo.recordSyncRun(failedExtraction);

    await expect(syncRepo.findSyncRunById('run-auth-fail')).resolves.toEqual(failedAuth);
    await expect(syncRepo.findSyncRunById('run-extract-fail')).resolves.toEqual(
      failedExtraction
    );

    const listed = await syncRepo.listSyncRuns(10);
    expect(listed.map((r) => r.runId)).toEqual(['run-extract-fail', 'run-auth-fail']);
  });

  it('prunes SyncRun entries older than 90 days while preserving recent SyncRuns and domain entities', async () => {
    const task = createTask({
      id: 'TSK-001',
      title: 'Keep existing task',
      priority: 'P2',
      primaryPillar: 'personal',
      owner: 'me',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const fact = createReferenceFact({
      id: 'REF-001',
      category: 'Date',
      label: 'Renewal',
      value: '2026-06-01',
      primaryPillar: 'auto',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });
    const brief = createPillarStatusBrief({
      pillar: 'personal',
      summary: 'All clear.',
      sourceNotebooks: NOTEBOOK,
      lastSyncedAt: SYNC_TS
    });

    await taskRepo.save(task);
    await refRepo.saveFact(fact);
    await refRepo.saveBrief(brief);

    const oldRun = {
      runId: 'run-91d-old',
      startedAt: '2025-12-31T11:59:59.000Z',
      finishedAt: '2025-12-31T12:01:00.000Z',
      status: 'succeeded' as const,
      pillarsChecked: 6,
      tasksAdded: 1,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    };
    const recentRun = {
      runId: 'run-10d-old',
      startedAt: '2026-03-22T12:00:00.000Z',
      finishedAt: '2026-03-22T12:02:00.000Z',
      status: 'succeeded' as const,
      pillarsChecked: 6,
      tasksAdded: 0,
      tasksUpdated: 1,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    };
    await syncRepo.recordSyncRun(oldRun);
    await syncRepo.recordSyncRun(recentRun);

    const pruneUseCase = new PruneSyncRunsUseCase(syncRepo);
    const result = await pruneUseCase.execute('2026-04-01T12:00:00.000Z');
    expect(result.deletedCount).toBe(1);

    await expect(syncRepo.findSyncRunById('run-91d-old')).resolves.toBeNull();
    await expect(syncRepo.findSyncRunById('run-10d-old')).resolves.toEqual(recentRun);
    await expect(taskRepo.findById('TSK-001')).resolves.toEqual(task);
    await expect(refRepo.findFactById('REF-001')).resolves.toEqual(fact);
    await expect(refRepo.findBriefByPillar('personal')).resolves.toEqual(brief);
  });

  it('enforces sync lease exclusion, 30-minute stale run timeout, and invalid input rejection', async () => {
    await syncRepo.recordSyncRun({
      runId: 'run-stale',
      startedAt: '2026-04-01T10:00:00.000Z',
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
    });

    const firstLease = await syncRepo.acquireSyncLease(
      'run-fresh',
      '2026-04-01T10:35:00.000Z',
      30
    );
    expect(firstLease).toEqual({
      acquired: true,
      expiredStaleRunIds: ['run-stale']
    });

    const staleAfter = await syncRepo.findSyncRunById('run-stale');
    expect(staleAfter?.status).toBe('failed_extraction');

    const competingLease = await syncRepo.acquireSyncLease(
      'run-competing',
      '2026-04-01T10:40:00.000Z',
      30
    );
    expect(competingLease.acquired).toBe(false);

    await syncRepo.releaseSyncLease('run-fresh');
    const reacquired = await syncRepo.acquireSyncLease(
      'run-competing',
      '2026-04-01T10:40:05.000Z',
      30
    );
    expect(reacquired.acquired).toBe(true);

    // NEG-1: invalid IDs rejected deterministically without mutating state
    await expect(taskRepo.findById('INVALID-ID')).rejects.toThrow(DomainValidationError);
    await expect(refRepo.findFactById('INVALID-ID')).rejects.toThrow(DomainValidationError);
  });

  it('findLatestSuccessfulSyncRun skips newer failed runs and orders null finishedAt last', async () => {
    await expect(syncRepo.findLatestSuccessfulSyncRun()).resolves.toBeNull();

    // Insert a legacy/corrupted succeeded row with null finishedAt directly to verify NULLS LAST ordering
    await pg.prisma.syncRunRecord.create({
      data: {
        runId: 'run-ok-null-finished',
        startedAt: new Date('2026-04-01T08:00:00.000Z'),
        startedAtIso: '2026-04-01T08:00:00.000Z',
        finishedAt: null,
        finishedAtIso: null,
        status: 'succeeded',
        pillarsChecked: 6,
        tasksAdded: 1,
        tasksUpdated: 0,
        tasksCompleted: 0,
        factsAdded: 0,
        factsUpdated: 0,
        factsCompleted: 0,
        redactionCount: 0,
        notebookStatesJson: []
      }
    });

    await syncRepo.recordSyncRun({
      runId: 'run-ok-with-finished',
      startedAt: '2026-04-01T09:00:00.000Z',
      finishedAt: '2026-04-01T09:05:00.000Z',
      status: 'succeeded',
      pillarsChecked: 6,
      tasksAdded: 2,
      tasksUpdated: 1,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    });

    await syncRepo.recordSyncRun({
      runId: 'run-newer-failed-auth',
      startedAt: '2026-04-01T10:00:00.000Z',
      finishedAt: '2026-04-01T10:01:00.000Z',
      status: 'failed_auth',
      pillarsChecked: 0,
      tasksAdded: 0,
      tasksUpdated: 0,
      tasksCompleted: 0,
      factsAdded: 0,
      factsUpdated: 0,
      factsCompleted: 0,
      redactionCount: 0,
      errorSummary: 'NotebookLM authentication expired.',
      remediationHint: 'Run nlm auth refresh or nlm login.',
      notebookStates: []
    });

    const latestSuccessful = await syncRepo.findLatestSuccessfulSyncRun();
    expect(latestSuccessful?.runId).toBe('run-ok-with-finished');
  });
});
