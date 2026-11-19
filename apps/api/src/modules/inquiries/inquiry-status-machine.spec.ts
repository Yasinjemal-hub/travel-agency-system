import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InquiryStatus as S, TripType, UserRole } from '@prisma/client';
import {
  ALLOWED_TRANSITIONS,
  isClosedStatus,
  stepsToPriceConfirmed,
  validateInquiryTransition,
} from './inquiry-status-machine';
import { validateTrip, eatToday } from './inquiries.service';

const ALL = Object.values(S);

describe('Inquiry status machine (SRS Table 3.2a, INQ-06)', () => {
  const expected: Record<S, S[]> = {
    NEW: [S.ASSIGNED, S.CANCELLED],
    ASSIGNED: [S.IN_PROGRESS, S.CANCELLED],
    IN_PROGRESS: [S.PRICE_CONFIRMED, S.CANCELLED],
    PRICE_CONFIRMED: [S.RESPONSE_SENT, S.IN_PROGRESS, S.CANCELLED],
    RESPONSE_SENT: [S.CONVERTED_TO_SALE, S.IN_PROGRESS, S.CLOSED, S.CANCELLED],
    CONVERTED_TO_SALE: [],
    CLOSED: [S.IN_PROGRESS],
    CANCELLED: [S.IN_PROGRESS],
  };

  it('matches Table 3.2a exactly', () => {
    expect(ALLOWED_TRANSITIONS).toEqual(expected);
  });

  // Every (from, to) pair: allowed ones pass for a manager, every other one is rejected with 400.
  for (const from of ALL) {
    for (const to of ALL) {
      if (from === to) continue;
      const ok = expected[from].includes(to);
      it(`${from} -> ${to} is ${ok ? 'allowed' : 'rejected'}`, () => {
        const run = () => validateInquiryTransition(from, to, UserRole.MANAGER);
        if (ok) expect(run).not.toThrow();
        else expect(run).toThrow(BadRequestException);
      });
    }
  }

  it('same status is a no-op', () => {
    for (const s of ALL) expect(() => validateInquiryTransition(s, s, UserRole.SALES_AGENT)).not.toThrow();
  });

  it('rejection carries code, from, to and the allowed next statuses', () => {
    try {
      validateInquiryTransition(S.NEW, S.RESPONSE_SENT, UserRole.ADMIN);
      fail('should throw');
    } catch (e: any) {
      expect(e.getResponse()).toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
        fields: { from: S.NEW, to: S.RESPONSE_SENT, allowed: [S.ASSIGNED, S.CANCELLED] },
      });
    }
  });

  it.each([S.CLOSED, S.CANCELLED])('reopening %s is manager/admin only', (from) => {
    for (const role of [UserRole.SALES_AGENT, UserRole.SUPPORT_AGENT, UserRole.FINANCE_OFFICER]) {
      expect(() => validateInquiryTransition(from, S.IN_PROGRESS, role)).toThrow(ForbiddenException);
    }
    expect(() => validateInquiryTransition(from, S.IN_PROGRESS, UserRole.MANAGER)).not.toThrow();
    expect(() => validateInquiryTransition(from, S.IN_PROGRESS, UserRole.ADMIN)).not.toThrow();
  });

  it('CONVERTED_TO_SALE is final, even for an admin', () => {
    for (const to of ALL.filter((s) => s !== S.CONVERTED_TO_SALE)) {
      expect(() => validateInquiryTransition(S.CONVERTED_TO_SALE, to, UserRole.ADMIN)).toThrow(BadRequestException);
    }
  });

  it('closed statuses', () => {
    expect(ALL.filter(isClosedStatus).sort()).toEqual([S.CANCELLED, S.CLOSED, S.CONVERTED_TO_SALE].sort());
  });

  describe('stepsToPriceConfirmed ("first option saved")', () => {
    it.each([
      [S.ASSIGNED, [S.IN_PROGRESS, S.PRICE_CONFIRMED]],
      [S.IN_PROGRESS, [S.PRICE_CONFIRMED]],
      [S.PRICE_CONFIRMED, []],
      [S.RESPONSE_SENT, [S.IN_PROGRESS, S.PRICE_CONFIRMED]],
    ])('%s -> %j', (from, steps) => {
      expect(stepsToPriceConfirmed(from)).toEqual(steps);
    });

    it.each([S.NEW, S.CLOSED, S.CANCELLED, S.CONVERTED_TO_SALE])('%s: options cannot be recorded', (s) => {
      expect(stepsToPriceConfirmed(s)).toBeNull();
    });

    it('every step it returns is itself a legal transition', () => {
      for (const from of ALL) {
        let cur = from;
        for (const next of stepsToPriceConfirmed(from) ?? []) {
          expect(() => validateInquiryTransition(cur, next, UserRole.SALES_AGENT)).not.toThrow();
          cur = next;
        }
      }
    });
  });
});

describe('validateTrip (INQ-01 business rules)', () => {
  const base = {
    tripType: TripType.RETURN as TripType,
    origin: 'ADD',
    destination: 'DXB',
    travelDate: '2030-01-10',
    returnDate: '2030-01-20' as string | null,
    adults: 1,
    children: 0,
    infants: 0,
  };
  const code = (over: Partial<typeof base>) => {
    try {
      validateTrip({ ...base, ...over });
      return null;
    } catch (e: any) {
      return e.getResponse().code;
    }
  };

  it('accepts a valid return trip, same-day return, one-way and multi-city', () => {
    expect(code({})).toBeNull();
    expect(code({ returnDate: '2030-01-10' })).toBeNull();
    expect(code({ tripType: TripType.ONE_WAY, returnDate: null })).toBeNull();
    expect(code({ tripType: TripType.MULTI_CITY, returnDate: null })).toBeNull();
  });

  it('return date cannot precede departure date', () => {
    expect(code({ returnDate: '2030-01-09' })).toBe('RETURN_BEFORE_DEPARTURE');
  });

  it('return trips need a return date; one-way trips cannot have one', () => {
    expect(code({ returnDate: null })).toBe('RETURN_DATE_REQUIRED');
    expect(code({ tripType: TripType.ONE_WAY })).toBe('RETURN_DATE_NOT_ALLOWED');
  });

  it('origin and destination must differ', () => {
    expect(code({ destination: 'ADD' })).toBe('SAME_ORIGIN_DESTINATION');
  });

  it('passenger counts: >= 1 adult, no negatives, at most one infant per adult', () => {
    expect(code({ adults: 0 })).toBe('INVALID_PASSENGERS');
    expect(code({ children: -1 })).toBe('INVALID_PASSENGERS');
    expect(code({ adults: 2, infants: 3 })).toBe('INVALID_PASSENGERS');
    expect(code({ adults: 2, infants: 2, children: 4 })).toBeNull();
  });

  it('eatToday uses East Africa Time (UTC+3)', () => {
    expect(eatToday(new Date('2026-11-19T20:59:59Z'))).toBe('2026-11-19');
    expect(eatToday(new Date('2026-11-19T21:00:00Z'))).toBe('2026-11-20');
  });
});
