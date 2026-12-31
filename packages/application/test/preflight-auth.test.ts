import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@cockpit/domain';
import {
  RunSyncPreflightAuthUseCase,
  type IAlertChannelPort,
  type IKnowledgeSourcePort,
  type ISyncRunRepository
} from '../src/index.js';
import type { SyncFailureAlertDto, SyncRunRecordDto } from '@cockpit/contracts';

function makeRepo(recordedRuns: SyncRunRecordDto[]): ISyncRunRepository {
  return {
    findNotebookSyncState: async () => null,
    findAllNotebookSyncStates: async () => [],
    saveNotebookSyncState: async () => undefined,
    recordSyncRun: async (run) => {
      recordedRuns.push(run);
    },
    findSyncRunById: async () => null,
    listSyncRuns: async () => recordedRuns,
    findLatestSyncRun: async () => null,
    findLatestSuccessfulSyncRun: async () => null,
    pruneSyncRunsOlderThan: async () => 0,
    acquireSyncLease: async () => ({ acquired: true, expiredStaleRunIds: [] }),
    releaseSyncLease: async () => undefined
  };
}

describe('RunSyncPreflightAuthUseCase', () => {
  it('passes when pre-flight auth exits 0 without recording failed_auth or alerts', async () => {
    const recordedRuns: SyncRunRecordDto[] = [];
    const alerts: SyncFailureAlertDto[] = [];
    let listNotebooksCalled = false;

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({ authenticated: true, exitCode: 0, command: 'nlm auth refresh' }),
      listNotebooks: async () => {
        listNotebooksCalled = true;
        return [];
      },
      fetchNotebookSnapshot: async () => {
        throw new Error('Should not be called during pre-flight');
      }
    };

    const alertChannel: IAlertChannelPort = {
      notifySyncFailure: async (alert) => {
        alerts.push(alert);
      },
      notifySecurityFindings: async () => undefined
    };

    const useCase = new RunSyncPreflightAuthUseCase({
      knowledgeSource,
      syncRunRepository: makeRepo(recordedRuns),
      alertChannel
    });

    const result = await useCase.execute({
      runId: 'run-preflight-ok',
      startedAt: '2026-01-08T06:30:00Z'
    });

    expect(result.passed).toBe(true);
    expect(recordedRuns).toHaveLength(0);
    expect(alerts).toHaveLength(0);
    expect(listNotebooksCalled).toBe(false);
  });

  it('aborts non-destructively on non-zero auth exit, records failed_auth SyncRun, and dispatches alert', async () => {
    const recordedRuns: SyncRunRecordDto[] = [];
    const alerts: SyncFailureAlertDto[] = [];

    const knowledgeSource: IKnowledgeSourcePort = {
      checkAuth: async () => ({
        authenticated: false,
        exitCode: 2,
        command: 'nlm auth refresh',
        message: 'Session cookie expired'
      }),
      listNotebooks: async () => {
        throw new Error('Must not query NotebookLM on failed pre-flight');
      },
      fetchNotebookSnapshot: async () => {
        throw new Error('Must not query NotebookLM on failed pre-flight');
      }
    };

    const alertChannel: IAlertChannelPort = {
      notifySyncFailure: async (alert) => {
        alerts.push(alert);
      },
      notifySecurityFindings: async () => undefined
    };

    const useCase = new RunSyncPreflightAuthUseCase({
      knowledgeSource,
      syncRunRepository: makeRepo(recordedRuns),
      alertChannel,
      now: () => '2026-01-08T06:30:05Z'
    });

    const result = await useCase.execute({
      runId: 'run-preflight-fail',
      startedAt: '2026-01-08T06:30:00Z'
    });

    expect(result.passed).toBe(false);
    expect(recordedRuns).toHaveLength(1);
    expect(recordedRuns[0]).toMatchObject({
      runId: 'run-preflight-fail',
      status: 'failed_auth',
      startedAt: '2026-01-08T06:30:00Z',
      finishedAt: '2026-01-08T06:30:05Z',
      errorCode: 'NLM_AUTH_FAILED'
    });
    expect(recordedRuns[0]?.remediationHint).toContain('nlm auth refresh');
    expect(recordedRuns[0]?.remediationHint).toContain('nlm login');

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual({
      runId: 'run-preflight-fail',
      occurredAt: '2026-01-08T06:30:05Z',
      errorCode: 'NLM_AUTH_FAILED',
      message: 'Session cookie expired',
      remediationCommands: ['nlm auth refresh', 'nlm login']
    });
  });

  it('redacts leaked cookies or Bearer tokens in auth failure messages before persistence or alerting', async () => {
    const recordedRuns: SyncRunRecordDto[] = [];
    const alerts: SyncFailureAlertDto[] = [];
    const rawCookie = 'g.a00000001234567890abcdef1234567890';
    const rawBearer = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0In0.sig1234567890abcd';

    const useCase = new RunSyncPreflightAuthUseCase({
      knowledgeSource: {
        checkAuth: async () => ({
          authenticated: false,
          exitCode: 2,
          message: `Auth failed with __Secure-1PSID=${rawCookie} and Bearer ${rawBearer}`
        }),
        listNotebooks: async () => [],
        fetchNotebookSnapshot: async () => {
          throw new Error('Must not query');
        }
      },
      syncRunRepository: makeRepo(recordedRuns),
      alertChannel: {
        notifySyncFailure: async (alert) => {
          alerts.push(alert);
        },
        notifySecurityFindings: async () => undefined
      },
      now: () => '2026-01-08T06:30:05Z'
    });

    const result = await useCase.execute({
      runId: 'run-preflight-redact',
      startedAt: '2026-01-08T06:30:00Z'
    });

    expect(result.passed).toBe(false);
    expect(recordedRuns[0]?.errorMessage).not.toContain(rawCookie);
    expect(recordedRuns[0]?.errorMessage).not.toContain(rawBearer);
    expect(recordedRuns[0]?.errorMessage).toContain('[REDACTED:BROWSER_COOKIE]');
    expect(recordedRuns[0]?.errorMessage).toContain('[REDACTED:BEARER_TOKEN]');
    expect(alerts[0]?.message).not.toContain(rawCookie);
    expect(alerts[0]?.message).not.toContain(rawBearer);
  });

  it('rejects invalid runId or timestamp deterministically (NEG-1)', async () => {
    const useCase = new RunSyncPreflightAuthUseCase({
      knowledgeSource: {
        checkAuth: async () => ({ authenticated: true }),
        listNotebooks: async () => [],
        fetchNotebookSnapshot: async () => {
          throw new Error('unused');
        }
      },
      syncRunRepository: makeRepo([]),
      alertChannel: {
        notifySyncFailure: async () => undefined,
        notifySecurityFindings: async () => undefined
      }
    });

    await expect(
      useCase.execute({ runId: '   ', startedAt: '2026-01-08T06:30:00Z' })
    ).rejects.toThrow(DomainValidationError);

    await expect(
      useCase.execute({ runId: 'run-1', startedAt: 'not-a-timestamp' })
    ).rejects.toThrow(DomainValidationError);
  });
});
