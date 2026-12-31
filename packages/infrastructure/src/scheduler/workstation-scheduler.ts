import {
  WorkstationScheduleConfigDtoSchema,
  type WorkstationScheduleConfigDto
} from '@cockpit/contracts';
import { assertValidIanaTimeZone } from '@cockpit/domain';

export const DEFAULT_WORKSTATION_SYNC_TIMES = ['06:30', '17:30'] as const;
export const DEFAULT_WORKSTATION_TIMEZONE = 'America/Toronto';
export const DEFAULT_WORKSTATION_WORKER_COMMAND =
  'node packages/composition/dist/worker.js';
export const DEFAULT_WORKSTATION_WORKDIR = '/opt/personal-operations-cockpit';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function parseWorkstationScheduleConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): WorkstationScheduleConfigDto {
  const rawZone =
    env.COCKPIT_SYNC_TIMEZONE?.trim() ||
    env.TZ?.trim() ||
    DEFAULT_WORKSTATION_TIMEZONE;
  const timeZone = assertValidIanaTimeZone(rawZone);

  const rawTimes = env.COCKPIT_SYNC_SCHEDULE_TIMES?.trim();
  const times = rawTimes
    ? rawTimes
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
    : [...DEFAULT_WORKSTATION_SYNC_TIMES];

  const workerCommand =
    env.COCKPIT_SYNC_WORKER_COMMAND?.trim() || DEFAULT_WORKSTATION_WORKER_COMMAND;
  const workingDirectory =
    env.COCKPIT_SYNC_WORKDIR?.trim() || DEFAULT_WORKSTATION_WORKDIR;

  return WorkstationScheduleConfigDtoSchema.parse({
    timeZone,
    times,
    workerCommand,
    workingDirectory
  });
}

export function renderCronTemplate(config: WorkstationScheduleConfigDto): string {
  const validated = WorkstationScheduleConfigDtoSchema.parse(config);
  assertValidIanaTimeZone(validated.timeZone);

  const hoursByMinute = new Map<number, number[]>();
  for (const time of validated.times) {
    const [hourStr, minuteStr] = time.split(':');
    const hour = Number(hourStr);
    const minute = Number(minuteStr);
    const existing = hoursByMinute.get(minute) ?? [];
    if (!existing.includes(hour)) {
      existing.push(hour);
    }
    hoursByMinute.set(minute, existing);
  }

  const lines = [
    '# Personal Operations Cockpit local workstation sync schedule',
    `CRON_TZ=${validated.timeZone}`,
    `TZ=${validated.timeZone}`
  ];

  for (const [minute, hours] of hoursByMinute.entries()) {
    const sortedHours = [...hours].sort((a, b) => a - b).join(',');
    const quotedWorkdir = `"${validated.workingDirectory.replace(/"/g, '\\"')}"`;
    lines.push(
      `${minute} ${sortedHours} * * * cd ${quotedWorkdir} && ${validated.workerCommand}`
    );
  }

  return `${lines.join('\n')}\n`;
}

export function renderLaunchdPlistTemplate(config: WorkstationScheduleConfigDto): string {
  const validated = WorkstationScheduleConfigDtoSchema.parse(config);
  assertValidIanaTimeZone(validated.timeZone);

  const intervals = validated.times
    .map((time) => {
      const [hourStr, minuteStr] = time.split(':');
      return [
        '      <dict>',
        '        <key>Hour</key>',
        `        <integer>${Number(hourStr)}</integer>`,
        '        <key>Minute</key>',
        `        <integer>${Number(minuteStr)}</integer>`,
        '      </dict>'
      ].join('\n');
    })
    .join('\n');

  const quotedWorkdir = `"${validated.workingDirectory.replace(/"/g, '\\"')}"`;
  const shellCmd = `cd ${quotedWorkdir} && ${validated.workerCommand}`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>com.cockpit.sync-worker</string>
    <key>WorkingDirectory</key>
    <string>${escapeXml(validated.workingDirectory)}</string>
    <key>EnvironmentVariables</key>
    <dict>
      <key>TZ</key>
      <string>${escapeXml(validated.timeZone)}</string>
      <key>COCKPIT_SYNC_TIMEZONE</key>
      <string>${escapeXml(validated.timeZone)}</string>
    </dict>
    <key>ProgramArguments</key>
    <array>
      <string>/bin/bash</string>
      <string>-lc</string>
      <string>${escapeXml(shellCmd)}</string>
    </array>
    <key>StartCalendarInterval</key>
    <array>
${intervals}
    </array>
  </dict>
</plist>
`;
}

export function renderWindowsTaskSchedulerXmlTemplate(
  config: WorkstationScheduleConfigDto
): string {
  const validated = WorkstationScheduleConfigDtoSchema.parse(config);
  assertValidIanaTimeZone(validated.timeZone);

  const triggers = validated.times
    .map(
      (time) => `    <CalendarTrigger>
      <StartBoundary>2026-01-01T${time}:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>`
    )
    .join('\n');

  const cmdArgs = `/c set TZ=${validated.timeZone}&& set COCKPIT_SYNC_TIMEZONE=${validated.timeZone}&& ${validated.workerCommand}`;

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Personal Operations Cockpit local sync worker (${escapeXml(validated.timeZone)})</Description>
  </RegistrationInfo>
  <Triggers>
${triggers}
  </Triggers>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>cmd.exe</Command>
      <Arguments>${escapeXml(cmdArgs)}</Arguments>
      <WorkingDirectory>${escapeXml(validated.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}
