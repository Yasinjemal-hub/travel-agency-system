import {
  isWithinWorkingHours,
  getNextWorkingWindowStart,
  adjustToWorkingHours,
  formatBusinessDate,
} from './working-hours';

describe('Working Hours & Timezone Rules (Africa/Addis_Ababa, UTC+3)', () => {
  describe('isWithinWorkingHours', () => {
    it('returns true during 08:00 to 18:00 EAT (05:00 to 15:00 UTC)', () => {
      // 10:00 EAT is 07:00 UTC
      const midDayUtc = new Date('2026-11-24T07:00:00Z');
      expect(isWithinWorkingHours(midDayUtc)).toBe(true);

      // 08:00 EAT is 05:00 UTC
      const startOfDayUtc = new Date('2026-11-24T05:00:00Z');
      expect(isWithinWorkingHours(startOfDayUtc)).toBe(true);

      // 17:59 EAT is 14:59 UTC
      const endOfDayUtc = new Date('2026-11-24T14:59:00Z');
      expect(isWithinWorkingHours(endOfDayUtc)).toBe(true);
    });

    it('returns false outside working hours (before 08:00 EAT or >= 18:00 EAT)', () => {
      // 07:30 EAT is 04:30 UTC
      const earlyMorningUtc = new Date('2026-11-24T04:30:00Z');
      expect(isWithinWorkingHours(earlyMorningUtc)).toBe(false);

      // 18:00 EAT is 15:00 UTC
      const closingUtc = new Date('2026-11-24T15:00:00Z');
      expect(isWithinWorkingHours(closingUtc)).toBe(false);

      // 22:00 EAT is 19:00 UTC
      const nightUtc = new Date('2026-11-24T19:00:00Z');
      expect(isWithinWorkingHours(nightUtc)).toBe(false);
    });
  });

  describe('getNextWorkingWindowStart', () => {
    it('returns 08:00 EAT today if before 08:00 EAT', () => {
      // 04:00 EAT (01:00 UTC) on Nov 24
      const early = new Date('2026-11-24T01:00:00Z');
      const nextWindow = getNextWorkingWindowStart(early);
      // Expected: 08:00 EAT (05:00 UTC) on Nov 24
      expect(nextWindow.toISOString()).toBe('2026-11-24T05:00:00.000Z');
    });

    it('returns 08:00 EAT tomorrow if already at or past 08:00 EAT', () => {
      // 20:00 EAT (17:00 UTC) on Nov 24
      const evening = new Date('2026-11-24T17:00:00Z');
      const nextWindow = getNextWorkingWindowStart(evening);
      // Expected: 08:00 EAT (05:00 UTC) on Nov 25
      expect(nextWindow.toISOString()).toBe('2026-11-25T05:00:00.000Z');
    });
  });

  describe('adjustToWorkingHours', () => {
    it('does not adjust timestamp if already within business hours', () => {
      const workingTime = new Date('2026-11-24T09:00:00Z'); // 12:00 EAT
      const result = adjustToWorkingHours(workingTime);
      expect(result.adjusted).toBe(false);
      expect(result.scheduledFor.getTime()).toBe(workingTime.getTime());
    });

    it('adjusts night timestamp to 08:00 EAT next morning', () => {
      const nightTime = new Date('2026-11-24T20:00:00Z'); // 23:00 EAT
      const result = adjustToWorkingHours(nightTime);
      expect(result.adjusted).toBe(true);
      expect(result.scheduledFor.toISOString()).toBe('2026-11-25T05:00:00.000Z');
    });
  });

  describe('formatBusinessDate', () => {
    it('correctly formats date string in Africa/Addis_Ababa timezone', () => {
      // 2026-11-24 23:30 UTC is 2026-11-25 02:30 EAT
      const lateUtc = new Date('2026-11-24T23:30:00Z');
      expect(formatBusinessDate(lateUtc)).toBe('2026-11-25');
    });
  });
});
