import { describe, expect, it } from 'vitest';
import { COCKPIT_PILLARS, createCockpitHealthSummary } from '../src/index.js';

describe('@cockpit/domain seed invariants', () => {
  it('exposes the 6 canonical Personal Operations Cockpit pillars', () => {
    expect(COCKPIT_PILLARS).toEqual([
      'manotick',
      'brockville',
      'auto',
      'relocation',
      'prop-mgmt',
      'personal'
    ]);
    expect(COCKPIT_PILLARS).toHaveLength(6);
    expect(createCockpitHealthSummary()).toEqual({
      status: 'ready',
      pillarCount: 6
    });
  });
});
