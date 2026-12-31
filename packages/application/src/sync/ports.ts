import type {
  SecurityAlertDto,
  SyncDeltaEnvelopeDto,
  SyncExtractionRequestDto,
  SyncFailureAlertDto,
  SyncRunRecordDto
} from '@cockpit/contracts';
import type { IsoDateTimeString, NotebookSyncState, Pillar, Sha256Hex } from '@cockpit/domain';

export type SnapshotUpdatedAtSource = 'cli_metadata' | 'local_fetch_fallback';

export interface KnowledgeNotebookDescriptor {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly tags: readonly string[];
  readonly updatedAt?: IsoDateTimeString;
  readonly pillar?: Pillar;
  readonly contentSha256?: Sha256Hex;
}

export interface KnowledgeNotebookSnapshot {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly tags: readonly string[];
  readonly updatedAt?: IsoDateTimeString;
  readonly fetchedAt?: IsoDateTimeString;
  readonly updatedAtSource?: SnapshotUpdatedAtSource;
  readonly pillar?: Pillar;
  readonly content: string;
  readonly contentSha256: Sha256Hex;
}

export interface KnowledgeSourceAuthStatus {
  readonly authenticated: boolean;
  readonly message?: string;
  readonly exitCode?: number;
  readonly command?: string;
  readonly remediationCommands?: readonly string[];
  readonly remediationCommand?: string;
}

export interface IKnowledgeSourcePort {
  checkAuth(): Promise<KnowledgeSourceAuthStatus>;
  listNotebooks(): Promise<readonly KnowledgeNotebookDescriptor[]>;
  fetchNotebookSnapshot(notebookId: string): Promise<KnowledgeNotebookSnapshot>;
}

export interface ITaskExtractorPort {
  extractDelta(request: SyncExtractionRequestDto): Promise<SyncDeltaEnvelopeDto>;
}

export interface SyncLeaseAcquisitionResult {
  readonly acquired: boolean;
  readonly expiredStaleRunIds: readonly string[];
}

export interface ISyncRunRepository {
  findNotebookSyncState(notebookId: string): Promise<NotebookSyncState | null>;
  findAllNotebookSyncStates(): Promise<readonly NotebookSyncState[]>;
  saveNotebookSyncState(state: NotebookSyncState): Promise<void>;
  recordSyncRun(run: SyncRunRecordDto): Promise<void>;
  findSyncRunById(runId: string): Promise<SyncRunRecordDto | null>;
  listSyncRuns(limit?: number): Promise<readonly SyncRunRecordDto[]>;
  findLatestSyncRun(): Promise<SyncRunRecordDto | null>;
  findLatestSuccessfulSyncRun(): Promise<SyncRunRecordDto | null>;
  pruneSyncRunsOlderThan(cutoff: IsoDateTimeString): Promise<number>;
  acquireSyncLease(
    runId: string,
    now: IsoDateTimeString,
    staleTimeoutMinutes?: number
  ): Promise<SyncLeaseAcquisitionResult>;
  releaseSyncLease(runId: string): Promise<void>;
}

export interface IAlertChannelPort {
  notifySyncFailure(alert: SyncFailureAlertDto): Promise<void>;
  notifySecurityFindings(alert: SecurityAlertDto): Promise<void>;
}
