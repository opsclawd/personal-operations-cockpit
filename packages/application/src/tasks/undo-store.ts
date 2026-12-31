import {
  DomainValidationError,
  parseIsoDateTime,
  type IsoDateTimeString,
  type Task,
  type TaskId
} from '@cockpit/domain';

export const DEFAULT_TRIAGE_UNDO_WINDOW_MS = 5_000;

export type TriageUndoAction = 'complete' | 'snooze' | 'dismiss' | 'chased';

export interface TriageUndoRecord {
  readonly token: string;
  readonly taskId: TaskId;
  readonly action: TriageUndoAction;
  readonly previousTask: Task;
  readonly createdAt: IsoDateTimeString;
  readonly expiresAt: IsoDateTimeString;
}

export interface TriageUndoHandle {
  readonly token: string;
  readonly taskId: TaskId;
  readonly action: TriageUndoAction;
  readonly expiresAt: IsoDateTimeString;
}

export interface RecordTriageUndoInput {
  readonly taskId: TaskId;
  readonly action: TriageUndoAction;
  readonly previousTask: Task;
  readonly now: IsoDateTimeString;
}

export interface ITriageUndoStore {
  record(input: RecordTriageUndoInput): Promise<TriageUndoHandle>;
  consume(token: string, now: IsoDateTimeString): Promise<TriageUndoRecord>;
}

export class InMemoryTriageUndoStore implements ITriageUndoStore {
  private readonly records = new Map<string, TriageUndoRecord>();
  private sequence = 0;

  constructor(private readonly windowMs = DEFAULT_TRIAGE_UNDO_WINDOW_MS) {
    if (!Number.isInteger(windowMs) || windowMs <= 0) {
      throw new DomainValidationError(
        `Undo windowMs must be a positive integer, received: ${String(windowMs)}.`
      );
    }
  }

  async record(input: RecordTriageUndoInput): Promise<TriageUndoHandle> {
    const createdAt = parseIsoDateTime(input.now, 'now');
    const nowMs = Date.parse(createdAt);

    for (const [existingToken, entry] of this.records) {
      if (Date.parse(entry.expiresAt) < nowMs) {
        this.records.delete(existingToken);
      }
    }

    const expiresAt = new Date(nowMs + this.windowMs).toISOString();
    this.sequence += 1;
    const token = `undo-${this.sequence}-${nowMs}`;

    const record: TriageUndoRecord = Object.freeze({
      token,
      taskId: input.taskId,
      action: input.action,
      previousTask: input.previousTask,
      createdAt,
      expiresAt
    });

    this.records.set(token, record);

    return Object.freeze({
      token,
      taskId: input.taskId,
      action: input.action,
      expiresAt
    });
  }

  async consume(token: string, now: IsoDateTimeString): Promise<TriageUndoRecord> {
    const nowIso = parseIsoDateTime(now, 'now');
    const trimmedToken = typeof token === 'string' ? token.trim() : '';
    if (trimmedToken.length === 0) {
      throw new DomainValidationError('Undo token must be a non-empty string.');
    }

    const record = this.records.get(trimmedToken);
    if (record === undefined) {
      throw new DomainValidationError(
        `Undo token "${trimmedToken}" is invalid or has already been consumed.`
      );
    }

    if (Date.parse(nowIso) > Date.parse(record.expiresAt)) {
      this.records.delete(trimmedToken);
      throw new DomainValidationError(
        `Undo window for token "${trimmedToken}" expired at ${record.expiresAt}.`
      );
    }

    this.records.delete(trimmedToken);
    return record;
  }
}
