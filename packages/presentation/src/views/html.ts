import { toCalendarDateInTimeZone, type Pillar } from '@cockpit/domain';

export const PILLAR_DESCRIPTIONS: Record<Pillar, string> = {
  manotick: 'Home purchase and setup',
  brockville: 'Facility operations',
  auto: 'Export and vehicle flips',
  relocation: 'Family move',
  'prop-mgmt': 'Property software',
  personal: 'Admin, tax, holding corp'
};

export function serializeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatLongDateHeading(isoDateTime: string, timeZone: string): string {
  try {
    const date = new Date(isoDateTime);
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    }).format(date);
  } catch {
    return isoDateTime.slice(0, 10);
  }
}

export function formatSyncTimestamp(isoDateTime: string, timeZone: string): string {
  try {
    const date = new Date(isoDateTime);
    const dayPart = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    }).format(date);
    const timePart = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
    return `${dayPart} at ${timePart}`;
  } catch {
    return isoDateTime;
  }
}

export function formatTimeOnly(isoDateTime: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(isoDateTime));
  } catch {
    return isoDateTime;
  }
}

export function formatCalendarDateShort(calendarDate: string): string {
  const parts = calendarDate.split('-');
  if (parts.length !== 3) {
    return calendarDate;
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
  return `${weekdays[utc.getUTCDay()] ?? ''} ${day} ${months[month - 1] ?? ''}`;
}

export function formatStalenessAge(stalenessMinutes: number): string {
  if (stalenessMinutes < 60) {
    return `${stalenessMinutes} minute${stalenessMinutes === 1 ? '' : 's'} ago`;
  }
  const hours = Math.floor(stalenessMinutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function formatDueStatus(
  dueDate: string | undefined,
  todayLocal: string
): { readonly label: string; readonly isOverdue: boolean } {
  if (!dueDate) {
    return { label: 'No due date', isOverdue: false };
  }
  const todayMs = Date.parse(`${todayLocal}T00:00:00Z`);
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return {
      label: `${abs} day${abs === 1 ? '' : 's'} late`,
      isOverdue: true
    };
  }
  if (diffDays === 0) {
    return { label: 'Due today', isOverdue: false };
  }
  if (diffDays === 1) {
    return { label: 'Due tomorrow', isOverdue: false };
  }
  return {
    label: `Due ${formatCalendarDateShort(dueDate)}`,
    isOverdue: false
  };
}

export function extractDelegateLabel(owner: string): string {
  if (owner.startsWith('waiting_on:')) {
    const name = owner.slice('waiting_on:'.length).trim();
    return name.length > 0 ? `Waiting on: ${name}` : 'Waiting on: Delegate';
  }
  return owner;
}

export function formatRelativeDueLabel(
  dueDate: string | undefined,
  todayLocal: string
): { readonly dateText: string; readonly relativeText: string; readonly isOverdue: boolean } {
  if (!dueDate) {
    return { dateText: 'No date', relativeText: '', isOverdue: false };
  }
  const todayMs = Date.parse(`${todayLocal}T00:00:00Z`);
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);
  const dateText = formatCalendarDateShort(dueDate);

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return {
      dateText,
      relativeText: `${abs} day${abs === 1 ? '' : 's'} late`,
      isOverdue: true
    };
  }
  if (diffDays === 0) {
    return { dateText, relativeText: 'today', isOverdue: false };
  }
  if (diffDays === 1) {
    return { dateText, relativeText: 'tomorrow', isOverdue: false };
  }
  return {
    dateText,
    relativeText: `in ${diffDays} days`,
    isOverdue: false
  };
}

export function formatClosedBySyncTimestamp(
  isoDateTime: string,
  todayLocal: string,
  timeZone: string
): string {
  const completedLocal = toCalendarDateInTimeZone(isoDateTime, timeZone);
  const timeStr = formatTimeOnly(isoDateTime, timeZone);
  if (completedLocal === todayLocal) {
    return `Closed by sync, today at ${timeStr}`;
  }
  return `Closed by sync, ${formatCalendarDateShort(completedLocal)} at ${timeStr}`;
}
