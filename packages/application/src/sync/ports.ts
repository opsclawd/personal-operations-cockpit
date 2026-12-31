import type {
  SecurityAlertDto,
  SyncDeltaEnvelopeDto,
  SyncExtractionRequestDto,
  SyncFailureAlertDto,
  SyncRunRecordDto
} from '@cockpit/contracts';
import type { IsoDateTimeString, NotebookSyncState, Sha256Hex } from '@cockpit/domain';

export interface KnowledgeNotebookDescriptor {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly tags: readonly string[];
  readonly updatedAt: IsoDateTimeString;
}

export interface KnowledgeNotebookSnapshot {
  readonly notebookId: string;
  readonly notebookName: string;
  readonly tags: readonly string[];
  readonly updatedAt: IsoDateTimeString;
  readonly content: string;
  readonly contentSha256: Sha256Hex;
}

export interface KnowledgeSourceAuthStatus {
  readonly authenticated: boolean;
  readonly message?: string;
}

export interface IKnowledgeSourcePort {
  checkAuth(): Promise<KnowledgeSourceAuthStatus>;
  listNotebooks(): Promise<readonly KnowledgeNotebookDescriptor[]>;
  fetchNotebookSnapshot(notebookId: string): Promise<KnowledgeNotebookSnapshot>;
}

export interface ITaskExtractorPort {
  extractDelta(request: SyncExtractionRequestDto): Promise<SyncDeltaEnvelopeDto>;
}

export interface ISyncRunRepository {
  findNotebookSyncState(notebookId: string): Promise<NotebookSyncState | null>;
  findAllNotebookSyncStates(): Promise<readonly NotebookSyncState[]>;
  saveNotebookSyncState(state: NotebookSyncState): Promise<void>;
  recordSyncRun(run: SyncRunRecordDto): Promise<void>;
  findLatestSyncRun(): Promise<SyncRunRecordDto | null>;
}

export interface IAlertChannelPort {
  notifySyncFailure(alert: SyncFailureAlertDto): Promise<void>;
  notifySecurityFindings(alert: SecurityAlertDto): Promise<void>;
}
