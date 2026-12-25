import { Prisma, TripType } from '@prisma/client';
import { readLegs, TripLeg } from '../inquiries/trip-legs';

export interface MissingFlight {
  tripType: TripType;
  /** YYYY-MM-DD, from the inquiry */
  returnDate: string | null;
  /** as offered to the customer, e.g. "ET 600, ET 601" */
  flightNumbers: string;
  /** the planned flights that are not on the sale; empty when the inquiry did not record them */
  legs: Array<Omit<TripLeg, 'date'> & { date: string | null }>;
}

type Hop = { origin: string; destination: string };

/**
 * The planned legs with no flight on the sale. Both lists are in travel order: a leg takes the next flight that leaves from
 * its origin OR arrives at its destination. One side is enough on purpose: a leg may be flown with a connection, or through
 * another airport of the same city, and a paid sale must not be blocked for that.
 */
function legsWithoutFlight(legs: TripLeg[], segments: Hop[]): TripLeg[] {
  let next = 0;
  return legs.filter((l) => {
    const at = segments.findIndex((s, i) => i >= next && (s.origin === l.origin || s.destination === l.destination));
    if (at < 0) return true;
    next = at + 1;
    return false;
  });
}

/**
 * INQ-07 fills a new sale with the first flight, because an option holds the times of one flight only. The other flights of a
 * return or multi-city trip (INQ-01) are added on the sale (SAL-01: details per segment). This says which are missing:
 *  - RETURN: the way back, while no flight leaves the destination again (a connecting way out ends there);
 *  - MULTI_CITY: every planned leg without a flight; for an inquiry that did not record its legs, fewer than two flights.
 * Null = complete, or nothing to compare with: a direct sale, or one whose price staff changed since (the trip may have
 * changed too). `options` holds the chosen option only; `segments` are in travel order.
 */
export function missingFlight(sale: {
  subtotal: Prisma.Decimal.Value;
  segments: Hop[];
  inquiry: {
    tripType: TripType;
    origin: string;
    destination: string;
    returnDate: Date | null;
    legs: Prisma.JsonValue | null;
    options: Array<{ totalPrice: Prisma.Decimal.Value; flightNumbers: string }>;
  } | null;
}): MissingFlight | null {
  const { inquiry, segments } = sale;
  const chosen = inquiry?.options[0];
  if (!inquiry || !chosen || inquiry.tripType === TripType.ONE_WAY || !new Prisma.Decimal(chosen.totalPrice).equals(sale.subtotal)) return null;

  const returnDate = inquiry.returnDate?.toISOString().slice(0, 10) ?? null;
  const found = (legs: MissingFlight['legs']): MissingFlight => ({ tripType: inquiry.tripType, returnDate, flightNumbers: chosen.flightNumbers, legs });

  if (inquiry.tripType === TripType.RETURN) {
    const goesBack = segments.length >= 2 && segments[segments.length - 1].destination !== inquiry.destination;
    return goesBack ? null : found([{ origin: inquiry.destination, destination: inquiry.origin, date: returnDate }]);
  }
  const planned = readLegs(inquiry.legs);
  if (!planned) return segments.length >= 2 ? null : found([]);
  const missing = legsWithoutFlight(planned, segments);
  return missing.length ? found(missing) : null;
}

/** Why tickets cannot be issued yet, for the person at the desk. */
export function missingFlightMessage(m: MissingFlight): string {
  if (m.tripType === TripType.RETURN) return 'This is a return trip, but the sale has no flight back; add it before issuing tickets';
  if (!m.legs.length) return 'This is a multi-city trip, but the sale has only one flight; add the others before issuing tickets';
  return `This is a multi-city trip, but the sale lacks: ${m.legs.map((l) => `${l.origin} - ${l.destination}`).join(', ')}; add before issuing tickets`;
}
