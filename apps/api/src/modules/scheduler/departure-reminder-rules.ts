/** SRS TG-06: default 24 hours before the first departure; several intervals allowed (e.g. 72, 24, 3). */
export const DEFAULT_DEPARTURE_REMINDER_HOURS = [24] as const;

/**
 * Which reminder interval is due now for a departure. A reminder is due once we are inside its window
 * (departure - hours <= now < departure). Only the nearest due interval is returned, so a sale ticketed 2 hours
 * before departure gets one "3 hour" reminder, not a burst of 72/24/3. A past departure never gets one.
 */
export function dueDepartureReminderHours(departAt: Date, now: Date, intervals: readonly number[]): number | null {
  const hoursLeft = (departAt.getTime() - now.getTime()) / 3_600_000;
  if (hoursLeft <= 0) return null;
  const due = intervals.filter((h) => h > 0 && hoursLeft <= h);
  return due.length ? Math.min(...due) : null;
}

/** Parses the configured interval list ("72,24,3"); anything invalid falls back to the default. */
export function parseReminderHours(raw: string | undefined | null): number[] {
  if (!raw) return [...DEFAULT_DEPARTURE_REMINDER_HOURS];
  const list = raw.split(',').map((x) => Number(x.trim()));
  return list.length && list.every((n) => Number.isFinite(n) && n > 0 && n <= 24 * 30) ? list : [...DEFAULT_DEPARTURE_REMINDER_HOURS];
}
