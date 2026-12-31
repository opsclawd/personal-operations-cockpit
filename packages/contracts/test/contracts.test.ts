import { describe, expect, it } from 'vitest';
import { COCKPIT_PILLARS } from '@cockpit/domain';
import {
  CockpitTriageCommandDtoSchema,
  MorningViewDtoSchema,
  PillarStatusBriefDtoSchema,
  ReferenceFactDtoSchema,
  SyncDeltaEnvelopeSchema,
  TaskDtoSchema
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
        summaryText: 'Synced today.',
        remediationCommands: []
      }
    };

    expect(MorningViewDtoSchema.parse(validMorning)).toBeDefined();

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
});
