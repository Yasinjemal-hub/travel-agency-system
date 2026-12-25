import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

export const PASSENGER_TYPES = ['adult', 'child', 'infant'] as const;
export type PassengerType = (typeof PASSENGER_TYPES)[number];

/** Everything the rules below need to know about the trip. All dates are YYYY-MM-DD in East Africa Time. */
export interface TripDates {
  firstDeparture: string;
  lastArrival: string;
  today: string;
}

export interface PassengerWarning {
  code: string;
  message: string;
  fields?: Record<string, unknown>;
}

/** Collapses runs of whitespace: "  Abebe   Bikila " -> "Abebe Bikila". */
export const cleanName = (v: string) => v.trim().replace(/\s+/g, ' ');

/** firstName [middleName] lastName. */
export const fullNameOf = (p: { firstName: string; middleName?: string | null; lastName: string }) =>
  [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');

/** Case, accent and spacing insensitive key for spotting the same person entered twice. */
export function nameKey(p: { firstName: string; middleName?: string | null; lastName: string }): string {
  return fullNameOf(p)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Splits a profile name into passport parts: first word / last word / what lies between.
 * A single word is both first and last name (a passport always has a surname).
 */
export function splitFullName(fullName: string): { firstName: string; middleName: string | null; lastName: string } {
  const words = cleanName(fullName).split(' ').filter(Boolean);
  if (words.length <= 1) return { firstName: words[0] ?? '', middleName: null, lastName: words[0] ?? '' };
  return {
    firstName: words[0],
    middleName: words.length > 2 ? words.slice(1, -1).join(' ') : null,
    lastName: words[words.length - 1],
  };
}

/** Whole years between two YYYY-MM-DD dates (birthday-exact). */
export function ageOn(dateOfBirth: string, on: string): number {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number);
  const [y, m, d] = on.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export const addMonths = (date: string, months: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  // 31 Aug + 6 months must not roll into March: clamp to the last day of the target month
  if (dt.getUTCDate() !== d) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
};

/**
 * IATA passenger types by age on the first departure date: infant under 2, child 2-11, adult 12+.
 * Only checked when the date of birth is known.
 */
export function validatePassengerType(type: PassengerType, dateOfBirth: string | null | undefined, onDate: string) {
  if (!dateOfBirth) return;
  const age = ageOn(dateOfBirth, onDate);
  if (age < 0) throw bad('INVALID_DATE_OF_BIRTH', 'Date of birth is after the departure date');
  const expected: PassengerType = age < 2 ? 'infant' : age < 12 ? 'child' : 'adult';
  if (type !== expected) {
    throw bad(
      'PASSENGER_TYPE_AGE_MISMATCH',
      `A passenger aged ${age} on the departure date is classed as ${expected}, not ${type}`,
      { age, passengerType: type, expectedType: expected },
    );
  }
}

/**
 * Passport checks (SAL-02, SEC). Hard errors: number and expiry travel together; the passport must
 * not be expired today nor expire before the last flight lands. A destination's "valid for 6 months"
 * rule varies by country and the system holds no such data, so that one is a WARNING for the agent,
 * never a block.
 */
export function validatePassport(
  p: { passportNumber?: string | null; passportExpiryDate?: string | null },
  trip: TripDates,
): PassengerWarning[] {
  const hasNumber = !!p.passportNumber;
  const expiry = p.passportExpiryDate ?? null;
  if (hasNumber && !expiry) throw bad('PASSPORT_EXPIRY_REQUIRED', 'A passport number needs its expiry date');
  if (!hasNumber && expiry) throw bad('PASSPORT_NUMBER_REQUIRED', 'A passport expiry date needs the passport number');
  if (!expiry) return [];

  if (expiry < trip.today) throw bad('PASSPORT_EXPIRED', 'The passport has already expired', { passportExpiryDate: expiry });
  if (expiry < trip.lastArrival) {
    throw bad('PASSPORT_EXPIRES_BEFORE_TRAVEL', `The passport expires on ${expiry}, before the trip ends on ${trip.lastArrival}`, {
      passportExpiryDate: expiry,
      tripEnds: trip.lastArrival,
    });
  }
  if (expiry > addMonths(trip.today, 12 * 20)) {
    throw bad('INVALID_PASSPORT_EXPIRY', 'Passport expiry date is more than 20 years away; please check it');
  }
  if (expiry < addMonths(trip.lastArrival, 6)) {
    return [
      {
        code: 'PASSPORT_EXPIRES_WITHIN_6_MONTHS',
        message: `The passport expires on ${expiry}, less than 6 months after the trip ends (${trip.lastArrival}). Many countries refuse entry in that case; check the destination's rules.`,
        fields: { passportExpiryDate: expiry, tripEnds: trip.lastArrival },
      },
    ];
  }
  return [];
}

/**
 * How many people a sale made from an inquiry must carry (INQ-04, SAL-02): the option's price is fares x everyone on the
 * inquiry. Null = no such number: a direct sale, or a sale whose price staff changed since (the party may have changed too).
 * `options` holds the chosen option only.
 */
export function expectedPassengers(sale: {
  subtotal: Prisma.Decimal.Value;
  inquiry: { adults: number; children: number; infants: number; options: Array<{ totalPrice: Prisma.Decimal.Value }> } | null;
}): number | null {
  const chosen = sale.inquiry?.options[0];
  if (!sale.inquiry || !chosen || !new Prisma.Decimal(chosen.totalPrice).equals(sale.subtotal)) return null;
  return sale.inquiry.adults + sale.inquiry.children + sale.inquiry.infants;
}

/** Party composition: at least one adult and no more infants than adults (each infant sits on an adult's lap). */
export function validateComposition(types: readonly string[]) {
  const adults = types.filter((t) => t === 'adult').length;
  const infants = types.filter((t) => t === 'infant').length;
  if (adults < 1) throw bad('INVALID_PASSENGERS', 'A sale needs at least one adult passenger (SAL-01)');
  if (infants > adults) throw bad('INVALID_PASSENGERS', 'At most one infant per adult');
}
