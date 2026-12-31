import { describe, expect, it } from 'vitest';
import { COCKPIT_PILLARS } from '@cockpit/domain';
import {
  AllTasksViewDtoSchema,
  CockpitTriageCommandDtoSchema,
  DashboardBannerAlertDtoSchema,
  HandledViewDtoSchema,
  MorningViewDtoSchema,
  NlmCliCapabilitiesDtoSchema,
  PillarStatusBriefDtoSchema,
  ReferenceFactDtoSchema,
  SyncDeltaEnvelopeSchema,
  SyncHealthBannerDtoSchema,
  SyncRunRecordDtoSchema,
  TaskDtoSchema,
  WorkstationScheduleConfigDtoSchema
} from '../src/index.js';

const SYNC_TS = '2026-01-08T15:00:00Z';
const NOTEBOOK = [{ notebookId: 'nb-1', notebookName: 'Manotick House' }];

function makeTask(id = 'TSK-014') {
  return {
    id,
    title: 'Confirm wire transfer instructions',
    priority: 'P1' as const,
    primaryPillar: 'manotick' as const,
    owner: 'me',
    status: 'open' as const,
    aliases: [],
    lockedFields: [],
    sourceNotebooks: NOTEBOOK,
    needsReview: true,
    lastSyncedAt: SYNC_TS
  };
}

describe('@cockpit/contracts strict Zod schemas', () => {
  it('validates TaskDtoSchema and rejects pinned or unrecognized fields', () => {
    expect(TaskDtoSchema.parse(makeTask())).toMatchObject({ id: 'TSK-014', owner: 'me' });

    expect(() =>
      TaskDtoSchema.parse({ ...makeTask(), pinned: true })
    ).toThrow();

    expect(() =>
      TaskDtoSchema.parse({ ...makeTask(), title: 'x'.repeat(120) })
    ).toThrow();

    expect(() =>
      TaskDtoSchema.parse({ ...makeTask(), unknownExtra: 1 })
    ).toThrow();
  });

  it('validates ReferenceFactDtoSchema and PillarStatusBriefDtoSchema', () => {
    expect(
      ReferenceFactDtoSchema.parse({
        id: 'REF-009',
        category: 'Amount',
        label: 'Closing Wire',
        value: '$125,000',
        primaryPillar: 'manotick',
        pinned: true,
        lockedFields: ['value'],
        status: 'active',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toMatchObject({ id: 'REF-009', category: 'Amount' });

    expect(
      PillarStatusBriefDtoSchema.parse({
        pillar: 'personal',
        summary: 'Annual physical scheduled.',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toMatchObject({ pillar: 'personal' });

    expect(() =>
      PillarStatusBriefDtoSchema.parse({
        pillar: 'invalid-pillar',
        summary: 'Should fail.',
        sourceNotebooks: NOTEBOOK,
        lastSyncedAt: SYNC_TS
      })
    ).toThrow();
  });

  it('validates SyncDeltaEnvelopeSchema and rejects malformed deltas', () => {
    const validEnvelope = {
      notebookId: 'nb-1',
      pillar: 'manotick',
      extractedAt: SYNC_TS,
      taskDeltas: [
        {
          action: 'ADD',
          title: 'Send signed addendum to lawyer',
          priority: 'P1',
          primaryPillar: 'manotick',
          owner: 'me',
          sourceNotebooks: NOTEBOOK
        },
        {
          action: 'MARK_DONE',
          matchedTaskId: 'TSK-010'
        }
      ],
      factDeltas: [
        {
          action: 'SUPERSEDE',
          matchedFactId: 'REF-008',
          category: 'Date',
          label: 'Closing Date',
          value: '2026-02-20',
          primaryPillar: 'manotick',
          sourceNotebooks: NOTEBOOK
        }
      ],
      pillarBrief: {
        pillar: 'manotick',
        summary: 'Closing shifted to Feb 20.',
        sourceNotebooks: NOTEBOOK
      }
    };

    expect(SyncDeltaEnvelopeSchema.parse(validEnvelope)).toBeDefined();

    expect(() =>
      SyncDeltaEnvelopeSchema.parse({
        ...validEnvelope,
        unexpectedField: 'nope'
      })
    ).toThrow();
  });

  it('enforces MorningViewDtoSchema caps and CockpitTriageCommandDtoSchema', () => {
    const validMorning = {
      generatedAt: SYNC_TS,
      needsReviewCount: 1,
      nowTasks: [makeTask('TSK-001'), makeTask('TSK-002'), makeTask('TSK-003')],
      chaseTodayTasks: [],
      upcomingChaseSummary: [],
      comingUpTasks: [],
      pillarActivityGrid: COCKPIT_PILLARS.map((pillar) => ({
        pillar,
        statusLine: 'On track.',
        isNeglected: false
      })),
      syncBanner: {
        state: 'healthy' as const,
        lastSyncedAt: SYNC_TS,
        lastSuccessfulSyncAt: SYNC_TS,
        stalenessMinutes: 0,
        deltaSummary: {
          pillarsChecked: 6,
          tasksAdded: 1,
          tasksUpdated: 2,
          tasksCompleted: 0,
          factsAdded: 0,
          factsUpdated: 0,
          factsCompleted: 0
        },
        summaryText: 'Synced today.',
        remediationCommands: []
      }
    };

    expect(MorningViewDtoSchema.parse(validMorning)).toBeDefined();

    // SyncHealthBannerDtoSchema conditional invariants
    expect(
      SyncHealthBannerDtoSchema.parse({
        state: 'failed',
        failureKind: 'failed_auth',
        lastSyncedAt: SYNC_TS,
        stalenessMinutes: 1500,
        summaryText: 'Auth expired',
        remediationCommands: ['nlm auth refresh', 'nlm login']
      })
    ).toMatchObject({ state: 'failed', failureKind: 'failed_auth' });

    expect(
      SyncHealthBannerDtoSchema.parse({
        state: 'failed',
        failureKind: 'failed_extraction',
        lastSyncedAt: SYNC_TS,
        stalenessMinutes: 60,
        summaryText: 'Extraction failed',
        pillarErrors: [{ pillar: 'auto', message: 'Timeout' }],
        remediationCommands: []
      })
    ).toMatchObject({ state: 'failed', failureKind: 'failed_extraction' });

    expect(() =>
      SyncHealthBannerDtoSchema.parse({
        state: 'failed',
        lastSyncedAt: SYNC_TS,
        stalenessMinutes: 60,
        summaryText: 'Missing failureKind',
        remediationCommands: []
      })
    ).toThrow();

    expect(() =>
      SyncHealthBannerDtoSchema.parse({
        state: 'failed',
        failureKind: 'failed_extraction',
        lastSyncedAt: SYNC_TS,
        stalenessMinutes: 60,
        summaryText: 'Should not have auth commands',
        remediationCommands: ['nlm auth refresh']
      })
    ).toThrow();

    expect(() =>
      SyncHealthBannerDtoSchema.parse({
        state: 'failed',
        failureKind: 'failed_auth',
        lastSyncedAt: SYNC_TS,
        stalenessMinutes: 60,
        summaryText: 'Missing auth commands',
        remediationCommands: []
      })
    ).toThrow();

    expect(() =>
      SyncHealthBannerDtoSchema.parse({
        state: 'never_synced',
        summaryText: 'Never synced',
        deltaSummary: {
          pillarsChecked: 6,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksCompleted: 0,
          factsAdded: 0,
          factsUpdated: 0,
          factsCompleted: 0
        },
        remediationCommands: []
      })
    ).toThrow();

    expect(() =>
      MorningViewDtoSchema.parse({
        ...validMorning,
        nowTasks: [
          makeTask('TSK-001'),
          makeTask('TSK-002'),
          makeTask('TSK-003'),
          makeTask('TSK-004')
        ]
      })
    ).toThrow();

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'MERGE_TASK',
        sourceTaskId: 'TSK-015',
        targetTaskId: 'TSK-014'
      })
    ).toEqual({
      type: 'MERGE_TASK',
      sourceTaskId: 'TSK-015',
      targetTaskId: 'TSK-014'
    });
  });

  it('validates SyncRunRecordDtoSchema across running, succeeded, failed_auth, and failed_extraction', () => {
    const base = {
      runId: 'run-001',
      startedAt: SYNC_TS,
      pillarsChecked: 6,
      tasksAdded: 1,
      tasksUpdated: 2,
      tasksCompleted: 0,
      factsAdded: 3,
      factsUpdated: 1,
      factsCompleted: 0,
      redactionCount: 0,
      notebookStates: []
    };

    expect(
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'running'
      })
    ).toMatchObject({ runId: 'run-001', status: 'running' });

    expect(
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'succeeded',
        finishedAt: '2026-01-08T15:05:00Z'
      })
    ).toMatchObject({ status: 'succeeded' });

    expect(
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'failed_auth',
        finishedAt: '2026-01-08T15:01:00Z',
        errorSummary: 'NotebookLM session expired',
        pillarErrors: [
          {
            pillar: 'manotick',
            notebookId: 'nb-1',
            errorCode: 'AUTH_EXPIRED',
            message: 'Re-authentication required'
          }
        ],
        remediationHint: 'Run nlm login to refresh credentials.'
      })
    ).toMatchObject({ status: 'failed_auth' });

    expect(() =>
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'running',
        finishedAt: '2026-01-08T15:01:00Z'
      })
    ).toThrow();

    expect(() =>
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'succeeded'
      })
    ).toThrow();

    expect(() =>
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'failed_extraction',
        finishedAt: '2026-01-08T14:59:00Z',
        errorSummary: 'Extraction failed',
        remediationHint: 'Retry'
      })
    ).toThrow();

    expect(() =>
      SyncRunRecordDtoSchema.parse({
        ...base,
        status: 'failed_auth',
        finishedAt: '2026-01-08T15:01:00Z'
      })
    ).toThrow();
  });

  it('validates NlmCliCapabilitiesDtoSchema cross-field invariants', () => {
    const valid = {
      checkedAt: SYNC_TS,
      binary: 'nlm',
      installedVersion: '0.3.1',
      pinnedVersion: '0.3.1',
      versionMatches: true,
      authCheckCommand: 'auth refresh' as const,
      authRefreshExitCode: 0,
      loginCheckExitCode: 0,
      supportsTags: false,
      supportsNewConversation: true,
      supportsUpdatedAtTimestamps: false,
      fallbackRequired: {
        localPillarMapping: true,
        localSha256Hashing: true
      }
    };

    expect(NlmCliCapabilitiesDtoSchema.parse(valid)).toEqual(valid);

    // Contradictory fallbackRequired.localPillarMapping
    expect(() =>
      NlmCliCapabilitiesDtoSchema.parse({
        ...valid,
        fallbackRequired: { localPillarMapping: false, localSha256Hashing: true }
      })
    ).toThrow();

    // Contradictory versionMatches
    expect(() =>
      NlmCliCapabilitiesDtoSchema.parse({
        ...valid,
        installedVersion: '0.3.2',
        versionMatches: true
      })
    ).toThrow();
  });

  it('validates WorkstationScheduleConfigDtoSchema and DashboardBannerAlertDtoSchema', () => {
    expect(
      WorkstationScheduleConfigDtoSchema.parse({
        timeZone: 'America/Toronto',
        times: ['06:30', '17:30'],
        workerCommand: 'node packages/composition/dist/worker.js',
        workingDirectory: '/opt/personal-operations-cockpit'
      })
    ).toBeDefined();

    expect(() =>
      WorkstationScheduleConfigDtoSchema.parse({
        timeZone: 'America/Toronto',
        times: ['25:99'],
        workerCommand: 'node worker.js',
        workingDirectory: '/app'
      })
    ).toThrow();

    expect(
      DashboardBannerAlertDtoSchema.parse({
        id: 'alert-1',
        alertType: 'sync_failure',
        runId: 'run-1',
        occurredAt: SYNC_TS,
        errorCode: 'NLM_AUTH_FAILED',
        message: 'Auth failed',
        remediationCommands: ['nlm auth refresh', 'nlm login']
      })
    ).toBeDefined();

    expect(() =>
      DashboardBannerAlertDtoSchema.parse({
        id: 'alert-2',
        alertType: 'sync_failure',
        runId: 'run-1',
        occurredAt: SYNC_TS,
        errorCode: 'NLM_AUTH_FAILED',
        message: 'Auth failed',
        remediationCommands: [],
        extraField: 'not-allowed'
      })
    ).toThrow();
  });

  it('validates extended CockpitTriageCommandDtoSchema and enforces SNOOZE_TASK exactly-one-of invariant', () => {
    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'SNOOZE_TASK',
        taskId: 'TSK-014',
        preset: 'morning_not_now'
      })
    ).toMatchObject({ type: 'SNOOZE_TASK', preset: 'morning_not_now' });

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'SNOOZE_TASK',
        taskId: 'TSK-014',
        wakeDate: '2026-01-15'
      })
    ).toMatchObject({ type: 'SNOOZE_TASK', wakeDate: '2026-01-15' });

    // 0 targets -> rejected
    expect(() =>
      CockpitTriageCommandDtoSchema.parse({
        type: 'SNOOZE_TASK',
        taskId: 'TSK-014'
      })
    ).toThrow();

    // Multi-target -> rejected
    expect(() =>
      CockpitTriageCommandDtoSchema.parse({
        type: 'SNOOZE_TASK',
        taskId: 'TSK-014',
        preset: 'tomorrow',
        wakeDate: '2026-01-15'
      })
    ).toThrow();

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'UNDO_TASK_TRIAGE',
        token: 'undo-1-1700000000000'
      })
    ).toMatchObject({ type: 'UNDO_TASK_TRIAGE' });

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'UPDATE_TASK_FIELDS',
        taskId: 'TSK-014',
        title: 'Updated title',
        priority: 'P1'
      })
    ).toMatchObject({ type: 'UPDATE_TASK_FIELDS', title: 'Updated title' });

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'UPDATE_REFERENCE_FACT',
        factId: 'REF-009',
        label: 'Closing Wire',
        pinned: true
      })
    ).toMatchObject({ type: 'UPDATE_REFERENCE_FACT', label: 'Closing Wire', pinned: true });

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'UNLOCK_REFERENCE_FACT_FIELDS',
        factId: 'REF-009',
        fields: ['label']
      })
    ).toMatchObject({ type: 'UNLOCK_REFERENCE_FACT_FIELDS' });

    expect(
      CockpitTriageCommandDtoSchema.parse({
        type: 'RESTORE_REFERENCE_FACT',
        factId: 'REF-009'
      })
    ).toMatchObject({ type: 'RESTORE_REFERENCE_FACT' });
  });

  it('validates HandledViewDtoSchema with mergedParentTitles and AllTasksViewDtoSchema cap of 5', () => {
    const syncBanner = {
      state: 'never_synced' as const,
      summaryText: 'Never synced.',
      remediationCommands: []
    };
    const task = {
      id: 'TSK-001',
      title: 'Parent task',
      priority: 'P1' as const,
      primaryPillar: 'manotick' as const,
      owner: 'me' as const,
      status: 'open' as const,
      aliases: [],
      lockedFields: [],
      sourceNotebooks: [{ notebookId: 'nb-1', notebookName: 'Primary' }],
      needsReview: false,
      lastSyncedAt: SYNC_TS
    };

    expect(
      HandledViewDtoSchema.parse({
        generatedAt: SYNC_TS,
        needsReviewCount: 0,
        snoozed: [],
        done: [],
        dismissed: [],
        merged: [
          {
            ...task,
            id: 'TSK-002',
            status: 'merged',
            mergedIntoTaskId: 'TSK-001'
          }
        ],
        mergedParentTitles: { 'TSK-001': 'Parent task' },
        syncBanner
      })
    ).toMatchObject({
      mergedParentTitles: { 'TSK-001': 'Parent task' }
    });

    expect(() =>
      AllTasksViewDtoSchema.parse({
        generatedAt: SYNC_TS,
        needsReviewCount: 0,
        doTheseFirst: [1, 2, 3, 4, 5, 6].map((n) => ({
          ...task,
          id: `TSK-00${n}`
        })),
        dueWithin14Days: [],
        openTasks: [],
        mergeCandidates: [],
        syncBanner
      })
    ).toThrow();
  });
});
