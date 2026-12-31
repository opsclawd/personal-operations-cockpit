import {
  type CalendarDate,
  type IsoDateTimeString,
  type Pillar,
  type SourceNotebook
} from '../shared/index.js';

export type TaskId = string;

export const TASK_TITLE_MAX_LENGTH = 119;

export const TASK_PRIORITIES = ['P1', 'P2', 'P3'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export type TaskOwner = 'me' | `waiting_on:${string}`;

export const TASK_STATUSES = ['open', 'snoozed', 'done', 'dismissed', 'merged'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_COMPLETION_SOURCES = ['manual', 'sync'] as const;
export type TaskCompletionSource = (typeof TASK_COMPLETION_SOURCES)[number];

export const LOCKABLE_TASK_FIELDS = [
  'title',
  'details',
  'subtopic',
  'priority',
  'primaryPillar',
  'owner',
  'dueDate'
] as const;
export type LockableTaskField = (typeof LOCKABLE_TASK_FIELDS)[number];

export interface Task {
  readonly id: TaskId;
  readonly title: string;
  readonly details?: string;
  readonly subtopic?: string;
  readonly priority: TaskPriority;
  readonly primaryPillar: Pillar;
  readonly owner: TaskOwner;
  readonly status: TaskStatus;
  readonly dueDate?: CalendarDate;
  readonly snoozedUntil?: IsoDateTimeString;
  readonly completedAt?: IsoDateTimeString;
  readonly completionSource?: TaskCompletionSource;
  readonly dismissedAt?: IsoDateTimeString;
  readonly mergedIntoTaskId?: TaskId;
  readonly aliases: readonly string[];
  readonly lockedFields: readonly LockableTaskField[];
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly needsReview: boolean;
  readonly lastSyncedAt: IsoDateTimeString;
  readonly nextChaseDate?: CalendarDate;
  readonly lastChasedAt?: IsoDateTimeString;
  readonly deduplicationKey?: string;
}

export interface CreateTaskInput {
  readonly id: string;
  readonly title: string;
  readonly details?: string;
  readonly subtopic?: string;
  readonly priority: TaskPriority;
  readonly primaryPillar: Pillar;
  readonly owner: string;
  readonly status?: TaskStatus;
  readonly dueDate?: CalendarDate;
  readonly snoozedUntil?: IsoDateTimeString;
  readonly completedAt?: IsoDateTimeString;
  readonly completionSource?: TaskCompletionSource;
  readonly dismissedAt?: IsoDateTimeString;
  readonly mergedIntoTaskId?: string;
  readonly aliases?: readonly string[];
  readonly lockedFields?: readonly LockableTaskField[];
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly needsReview?: boolean;
  readonly lastSyncedAt: IsoDateTimeString;
  readonly nextChaseDate?: CalendarDate;
  readonly lastChasedAt?: IsoDateTimeString;
  readonly deduplicationKey?: string;
}

export interface CreateTaskOptions {
  readonly delegatedAt?: Date | string;
  readonly timeZone?: string;
}
