export const COCKPIT_PILLARS = [
  'Work',
  'Health',
  'Money',
  'Home & Family',
  'Admin',
  'Growth'
] as const;

export type CockpitPillar = (typeof COCKPIT_PILLARS)[number];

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
