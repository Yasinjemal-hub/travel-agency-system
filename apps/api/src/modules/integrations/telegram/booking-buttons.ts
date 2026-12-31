import { TicketStatus } from '@prisma/client';
import { MessageButton } from '../common/delivery-provider';
import { formatDate } from './telegram-templates';

/** Buttons under payment reminders, departure reminders and "your support request is resolved". They only tell staff something. Pure functions. */

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

export const paymentButtons = (saleId: string): MessageButton[] => [
  { text: 'I have paid', data: `paid:${saleId}` },
  { text: 'I need help paying', data: `payhelp:${saleId}` },
];

/** The departure is part of the data: an answer about a flight that has moved since must not count for the new one. */
export const departureButtons = (saleId: string, departAtMs: number): MessageButton[] => {
  const at = Math.floor(departAtMs / 1000).toString(36);
  return [
    { text: "I'm ready", data: `ready:${saleId}:${at}` },
    { text: 'I need a change', data: `change:${saleId}:${at}` },
  ];
};

export const resolvedButtons = (caseId: string): MessageButton[] => [
  { text: '👍 Solved', data: `solved:${caseId}` },
  { text: '👎 Still need help', data: `unsolved:${caseId}` },
];

const SALE_RE = new RegExp(`^(paid|payhelp):(${UUID})$`);
const TRIP_RE = new RegExp(`^(ready|change):(${UUID}):([0-9a-z]{1,8})$`);
const CASE_RE = new RegExp(`^(solved|unsolved):(${UUID})$`);

export type BookingTap =
  | { about: 'payment'; kind: 'paid' | 'payhelp'; id: string }
  | { about: 'trip'; kind: 'ready' | 'change'; id: string; departAt: number }
  | { about: 'case'; kind: 'solved' | 'unsolved'; id: string };

export function parseBookingButton(data: unknown): BookingTap | null {
  if (typeof data !== 'string') return null;
  let m = SALE_RE.exec(data);
  if (m) return { about: 'payment', kind: m[1] as 'paid' | 'payhelp', id: m[2] };
  m = TRIP_RE.exec(data);
  if (m) return { about: 'trip', kind: m[1] as 'ready' | 'change', id: m[2], departAt: parseInt(m[3], 36) };
  m = CASE_RE.exec(data);
  return m && { about: 'case', kind: m[1] as 'solved' | 'unsolved', id: m[2] };
}

export const sameDeparture = (tapped: number, departAt: Date) => Math.floor(departAt.getTime() / 1000) === tapped;

/** What staff read. Answers about the same thing share their start, which is how the latest one is found. */
export const TOLD_PREFIX = {
  payment: (ref: string) => `[${ref}] Payment: `,
  trip: (ref: string) => `[${ref}] Trip: `,
  case: (ref: string) => `[${ref}] `,
};
export const TOLD: Record<BookingTap['kind'], string> = {
  paid: 'I have paid. Please check and confirm it.',
  payhelp: 'I need help paying.',
  ready: 'I am ready.',
  change: 'I need a change.',
  solved: 'My problem is solved.',
  unsolved: 'I still need help with this.',
};

export interface ShownTrip {
  reference: string;
  pnr: string | null;
  ticketStatus: TicketStatus;
  segments: Array<{ origin: string; destination: string; flightNo: string; departAt: Date }>;
}

export const ACTIVE_TRIPS = [TicketStatus.RESERVED, TicketStatus.PAYMENT_PENDING, TicketStatus.PAID, TicketStatus.TICKET_ISSUED];
const STATE: Partial<Record<TicketStatus, string>> = {
  RESERVED: 'Reserved, tickets not issued yet',
  PAYMENT_PENDING: 'Waiting for payment',
  PAID: 'Paid, tickets not issued yet',
  TICKET_ISSUED: 'Tickets issued',
};
/** Telegram refuses a message over 4096 characters. */
export const MAX_TRIPS = 5;
const MAX_FLIGHTS = 6;

/** "My trips": the customer's own bookings that are not over yet, the next one first. */
export function tripsText(trips: ShownTrip[], more: boolean): string {
  const one = (t: ShownTrip) =>
    [
      `Booking ${t.reference}${t.pnr ? `, PNR ${t.pnr}` : ''}`,
      STATE[t.ticketStatus],
      ...t.segments.slice(0, MAX_FLIGHTS).map((s) => `✈️ ${s.origin} → ${s.destination}, ${s.flightNo}, ${formatDate(s.departAt, true)}`),
      ...(t.segments.length > MAX_FLIGHTS ? [`and ${t.segments.length - MAX_FLIGHTS} more flights`] : []),
    ].join('\n');
  return ['Your trips (Addis Ababa time):', ...trips.map(one), ...(more ? ['You have more trips. Ask an agent here for the full list.'] : [])].join('\n\n');
}
