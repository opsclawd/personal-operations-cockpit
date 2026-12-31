import { COCKPIT_PILLARS } from './shared/index.js';

export * from './shared/index.js';
export * from './tasks/index.js';
export * from './reference/index.js';
export * from './sync/index.js';

export interface CockpitHealthSummary {
  readonly status: 'ready';
  readonly pillarCount: number;
}

export function createCockpitHealthSummary(): CockpitHealthSummary {
  return Object.freeze({
    status: 'ready',
    pillarCount: COCKPIT_PILLARS.length
  });
}
