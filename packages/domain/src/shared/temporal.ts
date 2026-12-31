import { DomainValidationError } from './errors.js';
import type { IsoDateTimeString } from './provenance.js';

export type CalendarDate = string;

const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseDateParts(date: CalendarDate): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  const match = CALENDAR_DATE_REGEX.exec(date);
  if (!match) {
    throw new DomainValidationError(
      `Invalid calendar date "${date}". Expected YYYY-MM-DD format.`
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));

  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() + 1 !== month ||
    utc.getUTCDate() !== day
  ) {
    throw new DomainValidationError(`Invalid calendar date "${date}": date does not exist.`);
  }

  return { year, month, day };
}

function formatUtcDate(utc: Date): CalendarDate {
  const year = String(utc.getUTCFullYear()).padStart(4, '0');
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseCalendarDate(value: unknown, fieldName = 'date'): CalendarDate {
  if (typeof value !== 'string') {
    throw new DomainValidationError(`Invalid ${fieldName}: expected YYYY-MM-DD string.`);
  }
  parseDateParts(value);
  return value;
}

export function assertValidIanaTimeZone(timeZone: unknown): string {
  if (typeof timeZone !== 'string' || timeZone.trim().length === 0) {
    throw new DomainValidationError('IANA timeZone must be a non-empty string.');
  }
  const trimmed = timeZone.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new DomainValidationError(`Invalid IANA timeZone: "${trimmed}".`);
  }
}

export function toCalendarDateInTimeZone(
  instant: Date | string,
  timeZone: string
): CalendarDate {
  const validZone = assertValidIanaTimeZone(timeZone);
  const dateObj = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(dateObj.getTime())) {
    throw new DomainValidationError(`Invalid instant: "${String(instant)}".`);
  }

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: validZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new DomainValidationError(
      `Failed to format instant in IANA timeZone "${validZone}".`
    );
  }

  return `${year}-${month}-${day}`;
}

export function isBusinessDay(date: CalendarDate): boolean {
  const { year, month, day } = parseDateParts(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

export function addBusinessDays(date: CalendarDate, businessDays: number): CalendarDate {
  const { year, month, day } = parseDateParts(date);
  if (!Number.isInteger(businessDays) || businessDays < 0) {
    throw new DomainValidationError(
      `businessDays must be a non-negative integer, received: ${String(businessDays)}.`
    );
  }

  const cursor = new Date(Date.UTC(year, month - 1, day));
  let remaining = businessDays;

  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const weekday = cursor.getUTCDay();
    if (weekday >= 1 && weekday <= 5) {
      remaining -= 1;
    }
  }

  return formatUtcDate(cursor);
}

export function computeDefaultNextChaseDate(
  delegatedAt: Date | string,
  timeZone: string,
  businessDays = 2
): CalendarDate {
  const localDate = toCalendarDateInTimeZone(delegatedAt, timeZone);
  return addBusinessDays(localDate, businessDays);
}

export function addCalendarDays(date: CalendarDate, days: number): CalendarDate {
  const { year, month, day } = parseDateParts(date);
  if (!Number.isInteger(days)) {
    throw new DomainValidationError(
      `days must be an integer, received: ${String(days)}.`
    );
  }
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return formatUtcDate(utc);
}

export function parseLocalTime(value: unknown, fieldName = 'localTime'): string {
  if (typeof value !== 'string') {
    throw new DomainValidationError(`Invalid ${fieldName}: expected HH:MM 24-hour string.`);
  }
  const trimmed = value.trim();
  if (!LOCAL_TIME_REGEX.test(trimmed)) {
    throw new DomainValidationError(
      `Invalid ${fieldName}: "${trimmed}". Expected HH:MM in 24-hour format (00:00-23:59).`
    );
  }
  return trimmed;
}

function getWallClockUtcMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(new Date(utcMs));

  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value;
    if (val === undefined) {
      throw new DomainValidationError(
        `Failed to resolve wall-clock ${type} in IANA timeZone "${timeZone}".`
      );
    }
    return Number(val);
  };

  const hour = get('hour') % 24;
  return Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    hour,
    get('minute'),
    get('second'),
    0
  );
}

export function resolveLocalTimeInTimeZone(
  date: CalendarDate,
  localTime: string,
  timeZone: string
): IsoDateTimeString {
  const { year, month, day } = parseDateParts(parseCalendarDate(date, 'date'));
  const validTime = parseLocalTime(localTime, 'localTime');
  const validZone = assertValidIanaTimeZone(timeZone);

  const [hourStr, minuteStr] = validTime.split(':');
  const targetWallMs = Date.UTC(year, month - 1, day, Number(hourStr), Number(minuteStr), 0, 0);

  const offset1 = getWallClockUtcMs(targetWallMs, validZone) - targetWallMs;
  const pass1Ms = targetWallMs - offset1;
  const offset2 = getWallClockUtcMs(pass1Ms, validZone) - pass1Ms;
  const finalMs = targetWallMs - offset2;

  return new Date(finalMs).toISOString();
}
