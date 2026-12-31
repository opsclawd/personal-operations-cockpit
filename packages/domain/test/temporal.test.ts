import { describe, expect, it } from 'vitest';
import {
  addBusinessDays,
  computeDefaultNextChaseDate,
  DomainValidationError,
  isBusinessDay,
  parseCalendarDate,
  toCalendarDateInTimeZone
} from '../src/index.js';

describe('temporal primitives and Mon-Fri business-day arithmetic', () => {
  it('validates calendar dates and rejects impossible dates', () => {
    expect(parseCalendarDate('2026-02-28')).toBe('2026-02-28');
    expect(() => parseCalendarDate('2026-02-30')).toThrow(DomainValidationError);
    expect(() => parseCalendarDate('2026/01/05')).toThrow(DomainValidationError);
  });

  it('converts instants to calendar dates in an explicit IANA timezone', () => {
    // 2026-01-06T03:30:00Z is 2026-01-05 22:30 in America/Toronto (UTC-5)
    expect(toCalendarDateInTimeZone('2026-01-06T03:30:00Z', 'America/Toronto')).toBe(
      '2026-01-05'
    );
    expect(toCalendarDateInTimeZone('2026-01-06T03:30:00Z', 'UTC')).toBe('2026-01-06');

    expect(() =>
      toCalendarDateInTimeZone('2026-01-06T03:30:00Z', 'Invalid/Timezone')
    ).toThrow(DomainValidationError);
  });

  it('advances Mon-Fri business days skipping Saturdays and Sundays', () => {
    // 2026-01-05 is Monday
    expect(isBusinessDay('2026-01-05')).toBe(true);
    expect(addBusinessDays('2026-01-05', 2)).toBe('2026-01-07'); // Wed

    // 2026-01-08 is Thursday -> +2 business days = Monday 2026-01-12
    expect(addBusinessDays('2026-01-08', 2)).toBe('2026-01-12');

    // 2026-01-09 is Friday -> +2 business days = Tuesday 2026-01-13
    expect(addBusinessDays('2026-01-09', 2)).toBe('2026-01-13');

    // 2026-01-10 is Saturday -> +2 business days = Tuesday 2026-01-13
    expect(isBusinessDay('2026-01-10')).toBe(false);
    expect(addBusinessDays('2026-01-10', 2)).toBe('2026-01-13');

    // 2026-01-11 is Sunday -> +2 business days = Tuesday 2026-01-13
    expect(isBusinessDay('2026-01-11')).toBe(false);
    expect(addBusinessDays('2026-01-11', 2)).toBe('2026-01-13');
  });

  it('computes default +2 Mon-Fri business-day chase date in an IANA timezone', () => {
    // Friday 2026-01-09T23:00:00-05:00 -> Tuesday 2026-01-13
    expect(
      computeDefaultNextChaseDate('2026-01-10T04:00:00Z', 'America/Toronto')
    ).toBe('2026-01-13');

    expect(() => addBusinessDays('2026-01-05', -1)).toThrow(DomainValidationError);
  });
});
