import {
  type IsoDateTimeString,
  type Pillar,
  type SourceNotebook
} from '../shared/index.js';

export type ReferenceFactId = string;

export const REFERENCE_FACT_CATEGORIES = [
  'Date',
  'Amount',
  'Terms',
  'Vendor',
  'Account',
  'Constraint'
] as const;
export type ReferenceFactCategory = (typeof REFERENCE_FACT_CATEGORIES)[number];

export const REFERENCE_FACT_STATUSES = ['active', 'superseded', 'archived'] as const;
export type ReferenceFactStatus = (typeof REFERENCE_FACT_STATUSES)[number];

export const LOCKABLE_REFERENCE_FACT_FIELDS = [
  'category',
  'label',
  'value',
  'primaryPillar',
  'subtopic',
  'pinned'
] as const;
export type LockableReferenceFactField = (typeof LOCKABLE_REFERENCE_FACT_FIELDS)[number];

export interface ReferenceFact {
  readonly id: ReferenceFactId;
  readonly category: ReferenceFactCategory;
  readonly label: string;
  readonly value: string;
  readonly subtopic?: string;
  readonly primaryPillar: Pillar;
  readonly pinned: boolean;
  readonly lockedFields: readonly LockableReferenceFactField[];
  readonly status: ReferenceFactStatus;
  readonly supersededByFactId?: ReferenceFactId;
  readonly supersedesFactId?: ReferenceFactId;
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly lastSyncedAt: IsoDateTimeString;
}

export interface CreateReferenceFactInput {
  readonly id: string;
  readonly category: ReferenceFactCategory;
  readonly label: string;
  readonly value: string;
  readonly subtopic?: string;
  readonly primaryPillar: Pillar;
  readonly pinned?: boolean;
  readonly lockedFields?: readonly LockableReferenceFactField[];
  readonly status?: ReferenceFactStatus;
  readonly supersededByFactId?: string;
  readonly supersedesFactId?: string;
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly lastSyncedAt: IsoDateTimeString;
}

export interface PillarStatusBrief {
  readonly pillar: Pillar;
  readonly summary: string;
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly lastSyncedAt: IsoDateTimeString;
}

export interface CreatePillarStatusBriefInput {
  readonly pillar: Pillar;
  readonly summary: string;
  readonly sourceNotebooks: readonly SourceNotebook[];
  readonly lastSyncedAt: IsoDateTimeString;
}
