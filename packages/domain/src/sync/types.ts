export const SYNC_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;
export type SyncRunStatus = (typeof SYNC_RUN_STATUSES)[number];

export const SYNC_DELTA_ACTIONS = [
  'ADD',
  'UPDATE',
  'MARK_DONE',
  'SUPERSEDE',
  'NO_CHANGE'
] as const;
export type SyncDeltaAction = (typeof SYNC_DELTA_ACTIONS)[number];
