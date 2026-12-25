import { isoToEatParts } from '@/lib/format';
import type { SegmentInput } from './api';

export type { SegmentInput };

/** A return or multi-city sale that still lacks a flight; tickets wait until it is added. */
export interface MissingFlight {
  tripType: 'RETURN' | 'MULTI_CITY';
  returnDate: string | null;
  flightNumbers: string;
  /** the planned flights not on the sale; empty when the inquiry did not record them */
  legs: { origin: string; destination: string; date: string | null }[];
}

const dmy = (day: string) => day.split('-').reverse().join('/');

/** "This is a return trip, but the flight back (04/02/2027) is not on the sale." */
export function missingFlightText(m: MissingFlight): string {
  if (m.tripType === 'RETURN') return `This is a return trip, but the flight back${m.returnDate ? ` (${dmy(m.returnDate)})` : ''} is not on the sale.`;
  if (!m.legs.length) return 'This is a multi-city trip, but only one flight is on the sale.';
  return `This is a multi-city trip, but these flights are not on the sale: ${m.legs.map((l) => `${l.origin} → ${l.destination}${l.date ? ` (${dmy(l.date)})` : ''}`).join(', ')}.`;
}

const FLIGHT_NO = /^[A-Z0-9]{2}\s?\d{1,4}[A-Z]?$/;

/** A flight in the editor: one started here can be removed again, and shows the day it was planned for. */
export interface EditedFlight extends SegmentInput {
  added?: boolean;
  planned?: string;
}

/** An empty flight that continues the trip: it leaves from where the last one lands. */
export function nextFlight(flights: SegmentInput[]): EditedFlight {
  const last = flights[flights.length - 1];
  return { airline: last?.airline ?? '', flightNo: '', origin: last?.destination ?? '', destination: '', departAt: '', arriveAt: '', travelClass: last?.travelClass ?? '', added: true };
}

/** The booked flights with every missing one started in its place, filled in with what the inquiry and the option say. */
export function withMissing(booked: SegmentInput[], missing: MissingFlight | null): EditedFlight[] {
  if (!missing) return booked;
  if (!missing.legs.length) return [...booked, nextFlight(booked)];
  const flights: EditedFlight[] = [...booked];
  // The offered numbers can be placed only when there is exactly one per flight.
  const offered = missing.flightNumbers.split(/[,;/]/).map((n) => n.trim().toUpperCase());
  const numbered = offered.length === booked.length + missing.legs.length;
  for (const l of missing.legs) {
    const later = l.date ? flights.findIndex((f) => (f.planned ?? isoToEatParts(f.departAt).date) > l.date!) : -1;
    const at = later < 0 ? flights.length : later;
    flights.splice(at, 0, { ...nextFlight(booked), origin: l.origin, destination: l.destination, ...(l.date ? { planned: l.date } : {}) });
  }
  return flights.map((f, i) => (f.added && numbered && FLIGHT_NO.test(offered[i]) ? { ...f, flightNo: offered[i] } : f));
}

/** Why flight `i` cannot be saved yet, or null. The same rules as the API. */
export function flightProblem(flights: SegmentInput[], i: number): string | null {
  const f = flights[i];
  if (!f.airline.trim()) return 'Enter the airline';
  if (!FLIGHT_NO.test(f.flightNo.trim())) return 'Enter a flight number like ET 600';
  if (!/^[A-Z]{3}$/.test(f.origin) || !/^[A-Z]{3}$/.test(f.destination)) return 'Choose both airports';
  if (f.origin === f.destination) return 'The two airports must differ';
  if (!f.departAt || !f.arriveAt) return 'Enter the departure and arrival times';
  if (new Date(f.arriveAt) <= new Date(f.departAt)) return 'Arrival must be after departure';
  if (i > 0 && flights[i - 1].arriveAt && new Date(f.departAt) < new Date(flights[i - 1].arriveAt)) return 'This flight leaves before the previous one lands';
  return null;
}
