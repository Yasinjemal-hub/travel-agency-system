import { BUSINESS_TIMEZONE, WORKING_HOURS_END, WORKING_HOURS_START } from './scheduler.constants';

/**
 * Checks whether a given timestamp falls within business working hours.
 * Uses the agency timezone (Africa/Addis_Ababa, UTC+3, no DST).
 */
export function isWithinWorkingHours(
  now = new Date(),
  startHour = WORKING_HOURS_START,
  endHour = WORKING_HOURS_END,
  timeZone = BUSINESS_TIMEZONE,
): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  return hour >= startHour && hour < endHour;
}

/**
 * Calculates the next working window start (08:00 AM) in the business timezone.
 * If current time is before 08:00 on day D, returns 08:00 on day D.
 * If current time is after 18:00 on day D, returns 08:00 on day D+1.
 */
export function getNextWorkingWindowStart(
  now = new Date(),
  startHour = WORKING_HOURS_START,
  timeZone = BUSINESS_TIMEZONE,
): Date {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  });

  const parts = formatter.formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);

  // Note: Africa/Addis_Ababa is fixed at UTC+3 all year round (no daylight saving time)
  // 08:00 East Africa Time is 05:00 UTC.
  let targetYear = year;
  let targetMonth = month;
  let targetDay = day;

  if (hour >= startHour) {
    // Already past or at working hours: move to tomorrow morning
    const tomorrow = new Date(Date.UTC(year, month - 1, day + 1));
    targetYear = tomorrow.getUTCFullYear();
    targetMonth = tomorrow.getUTCMonth() + 1;
    targetDay = tomorrow.getUTCDate();
  }

  // 08:00 EAT is 05:00 UTC
  return new Date(Date.UTC(targetYear, targetMonth - 1, targetDay, startHour - 3, 0, 0));
}

/**
 * Adjusts a target execution date so that notifications are never delivered at night.
 */
export function adjustToWorkingHours(date: Date): { scheduledFor: Date; adjusted: boolean } {
  if (isWithinWorkingHours(date)) {
    return { scheduledFor: date, adjusted: false };
  }
  return { scheduledFor: getNextWorkingWindowStart(date), adjusted: true };
}

/**
 * Formats a Date in the business timezone as YYYY-MM-DD.
 */
export function formatBusinessDate(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date);
}
