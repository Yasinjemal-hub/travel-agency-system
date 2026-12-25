import { BadRequestException } from '@nestjs/common';
import { Prisma, TripType } from '@prisma/client';

/** One planned flight of a multi-city trip (INQ-01). `date` is a calendar day, YYYY-MM-DD. */
export interface TripLeg {
  origin: string;
  destination: string;
  date: string;
}

const bad = (code: string, message: string) => new BadRequestException({ code, message });

/** The stored legs, or null when none were recorded (other trip types, and inquiries from before legs existed). */
export function readLegs(value: Prisma.JsonValue | null | undefined): TripLeg[] | null {
  return Array.isArray(value) && value.length ? (value as unknown as TripLeg[]).map(({ origin, destination, date }) => ({ origin, destination, date })) : null;
}

/** Each leg is a real flight and none leaves before the one ahead of it. Legs need not connect: people also travel over land. */
export function validateLegs(tripType: TripType, legs: TripLeg[]) {
  if (tripType !== TripType.MULTI_CITY) throw bad('LEGS_NOT_ALLOWED', 'Only a multi-city trip has a list of flights (INQ-01)');
  if (legs.length < 2) throw bad('LEGS_REQUIRED', 'A multi-city trip needs at least two flights (INQ-01)');
  legs.forEach((l, i) => {
    if (l.origin === l.destination) throw bad('SAME_ORIGIN_DESTINATION', `Flight ${i + 1}: origin and destination must be different airports (INQ-01)`);
    if (i > 0 && l.date < legs[i - 1].date) throw bad('LEGS_OUT_OF_ORDER', `Flight ${i + 1} cannot leave before flight ${i} (INQ-01)`);
  });
}

/** "ADD - DXB - BKK"; legs that do not connect are separated: "ADD - DXB, AUH - BKK". */
export function routeOf(inquiry: { origin: string; destination: string; legs?: Prisma.JsonValue | null }): string {
  const legs = readLegs(inquiry.legs);
  if (!legs) return `${inquiry.origin} - ${inquiry.destination}`;
  return legs.reduce((text, l, i) => (i === 0 ? `${l.origin} - ${l.destination}` : legs[i - 1].destination === l.origin ? `${text} - ${l.destination}` : `${text}, ${l.origin} - ${l.destination}`), '');
}
