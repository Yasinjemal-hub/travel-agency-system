import { dueDepartureReminderHours, parseReminderHours } from './departure-reminder-rules';

const at = (h: number) => new Date(Date.UTC(2026, 0, 10, 12) + h * 3_600_000);
const now = at(0);

describe('departure reminder rules (TG-06)', () => {
  it('is not due before the window opens', () => expect(dueDepartureReminderHours(at(30), now, [24])).toBeNull());
  it('is due inside the window', () => expect(dueDepartureReminderHours(at(23), now, [24])).toBe(24));
  it('never fires for a departure that has passed', () => expect(dueDepartureReminderHours(at(-1), now, [24])).toBeNull());
  it('returns only the nearest interval (no burst)', () => expect(dueDepartureReminderHours(at(2), now, [72, 24, 3])).toBe(3));
  it('parses configured intervals and falls back on garbage', () => {
    expect(parseReminderHours('72, 24,3')).toEqual([72, 24, 3]);
    expect(parseReminderHours('abc')).toEqual([24]);
    expect(parseReminderHours(undefined)).toEqual([24]);
  });
});
