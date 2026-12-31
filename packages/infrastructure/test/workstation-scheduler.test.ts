import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@cockpit/domain';
import {
  DEFAULT_WORKSTATION_SYNC_TIMES,
  parseWorkstationScheduleConfig,
  renderCronTemplate,
  renderLaunchdPlistTemplate,
  renderWindowsTaskSchedulerXmlTemplate
} from '../src/index.js';

describe('Workstation scheduler templates', () => {
  it('defaults to 06:30 and 17:30 in the configured IANA timezone', () => {
    const config = parseWorkstationScheduleConfig({
      COCKPIT_SYNC_TIMEZONE: 'America/New_York'
    });

    expect(config.times).toEqual([...DEFAULT_WORKSTATION_SYNC_TIMES]);
    expect(config.timeZone).toBe('America/New_York');

    const cron = renderCronTemplate(config);
    expect(cron).toContain('CRON_TZ=America/New_York');
    expect(cron).toContain('30 6,17 * * *');

    const plist = renderLaunchdPlistTemplate(config);
    expect(plist).toContain('<string>America/New_York</string>');
    expect(plist).toContain('<integer>6</integer>');
    expect(plist).toContain('<integer>17</integer>');
    expect(plist).toContain('<integer>30</integer>');

    const xml = renderWindowsTaskSchedulerXmlTemplate(config);
    expect(xml).toContain('2026-01-01T06:30:00');
    expect(xml).toContain('2026-01-01T17:30:00');
    expect(xml).toContain('America/New_York');
  });

  it('allows overriding cadence and IANA timezone purely via configuration', () => {
    const config = parseWorkstationScheduleConfig({
      COCKPIT_SYNC_TIMEZONE: 'Europe/London',
      COCKPIT_SYNC_SCHEDULE_TIMES: '07:15,18:45',
      COCKPIT_SYNC_WORKDIR: '/Users/operator/cockpit',
      COCKPIT_SYNC_WORKER_COMMAND: 'pnpm worker:run'
    });

    const cron = renderCronTemplate(config);
    expect(cron).toContain('CRON_TZ=Europe/London');
    expect(cron).toContain('15 7 * * * cd "/Users/operator/cockpit" && pnpm worker:run');
    expect(cron).toContain('45 18 * * * cd "/Users/operator/cockpit" && pnpm worker:run');
  });

  it('shell-quotes workingDirectory paths containing spaces in cron and launchd templates', () => {
    const config = parseWorkstationScheduleConfig({
      COCKPIT_SYNC_TIMEZONE: 'America/Toronto',
      COCKPIT_SYNC_WORKDIR: '/Users/my operator/cockpit app',
      COCKPIT_SYNC_WORKER_COMMAND: 'pnpm worker:run'
    });

    const cron = renderCronTemplate(config);
    expect(cron).toContain('cd "/Users/my operator/cockpit app" && pnpm worker:run');

    const plist = renderLaunchdPlistTemplate(config);
    expect(plist).toContain(
      '<string>cd &quot;/Users/my operator/cockpit app&quot; &amp;&amp; pnpm worker:run</string>'
    );
  });

  it('ships static default templates under deploy/scheduler/ matching 06:30 and 17:30', () => {
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const cronFile = readFileSync(
      resolve(repoRoot, 'deploy/scheduler/cockpit-sync-worker.cron'),
      'utf8'
    );
    const plistFile = readFileSync(
      resolve(repoRoot, 'deploy/scheduler/com.cockpit.sync-worker.plist'),
      'utf8'
    );
    const xmlFile = readFileSync(
      resolve(repoRoot, 'deploy/scheduler/cockpit-sync-worker-task-scheduler.xml'),
      'utf8'
    );

    expect(cronFile).toContain('30 6,17 * * *');
    expect(plistFile).toContain('com.cockpit.sync-worker');
    expect(xmlFile).toContain('2026-01-01T06:30:00');
    expect(xmlFile).toContain('2026-01-01T17:30:00');
  });

  it('rejects invalid IANA timezones and invalid schedule times (NEG-1)', () => {
    expect(() =>
      parseWorkstationScheduleConfig({ COCKPIT_SYNC_TIMEZONE: 'Mars/Olympus' })
    ).toThrow(DomainValidationError);

    expect(() =>
      parseWorkstationScheduleConfig({
        COCKPIT_SYNC_TIMEZONE: 'America/Toronto',
        COCKPIT_SYNC_SCHEDULE_TIMES: '99:99'
      })
    ).toThrow();
  });
});
