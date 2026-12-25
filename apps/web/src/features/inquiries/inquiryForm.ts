import { z } from 'zod';
import type { InquiryDetail, InquiryOption, InquiryPayload, OptionPayload, TravelClass, TripType } from './api';

/** Form state: numbers are kept as the text the person typed and converted when the payload is built. */
export interface InquiryFormValues {
  customerId?: string;
  tripType: TripType;
  origin: string;
  destination: string;
  travelDate?: string; // YYYY-MM-DD
  returnDate?: string; // YYYY-MM-DD
  /** Multi-city only: replaces from, to and the dates above. */
  legs: { origin: string; destination: string; date?: string }[];
  adults: string;
  children: string;
  infants: string;
  travelClass?: TravelClass;
  preferredAirline: string;
  channel: string;
  budget: string;
  budgetCurrency: string;
  nextFollowUpAt?: string; // ISO instant
  notes: string;
  assignToMe: boolean;
  assignedTo?: string;
}

export const EMPTY_INQUIRY: InquiryFormValues = {
  tripType: 'RETURN',
  origin: '',
  destination: '',
  legs: [],
  adults: '1',
  children: '0',
  infants: '0',
  travelClass: 'ECONOMY',
  preferredAirline: '',
  channel: 'phone',
  budget: '',
  budgetCurrency: 'ETB',
  notes: '',
  assignToMe: true,
};

const IATA = /^[A-Za-z]{3}$/;
const count = (min: number) =>
  z.string().refine((v) => (v.trim() === '' && min === 0) || (/^\d{1,2}$/.test(v.trim()) && Number(v) >= min), min ? `At least ${min}, at most 99` : 'A whole number, 0–99');

/** The form's rules. `today` is the local calendar day (YYYY-MM-DD); a new inquiry cannot depart before it. */
export function inquirySchema({ creating, today, needsCustomer = creating }: { creating: boolean; today: string; needsCustomer?: boolean }) {
  return z
    .object({
      customerId: z.string().optional(),
      tripType: z.enum(['ONE_WAY', 'RETURN', 'MULTI_CITY']),
      origin: z.string(),
      destination: z.string(),
      travelDate: z.string().optional(),
      returnDate: z.string().optional(),
      legs: z.array(z.object({ origin: z.string(), destination: z.string(), date: z.string().optional() })),
      adults: count(1),
      children: count(0),
      infants: count(0),
      travelClass: z.enum(['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST']).optional(),
      preferredAirline: z.string().max(100),
      channel: z.string().min(1, 'Required'),
      budget: z.string().refine((v) => v.trim() === '' || (Number.isFinite(Number(v)) && Number(v) >= 0), 'Enter an amount of 0 or more'),
      budgetCurrency: z.string().trim().refine((v) => v === '' || IATA.test(v), '3 letters'),
      nextFollowUpAt: z.string().optional(),
      notes: z.string().max(5000),
      assignToMe: z.boolean(),
      assignedTo: z.string().optional(),
    })
    .superRefine((v, ctx) => {
      const issue = (path: string | (string | number)[], message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: Array.isArray(path) ? path : [path], message });
      const airports = (f: { origin: string; destination: string }, at: (string | number)[]) => {
        for (const k of ['origin', 'destination'] as const) if (!IATA.test(f[k].trim())) issue([...at, k], 'Use the 3-letter airport code, e.g. ADD');
        if (IATA.test(f.origin.trim()) && f.origin.trim().toUpperCase() === f.destination.trim().toUpperCase()) issue([...at, 'destination'], 'Must differ from the origin');
      };
      if (needsCustomer && !v.customerId) issue('customerId', 'Choose the customer');
      if (v.tripType === 'MULTI_CITY') {
        if (v.legs.length < 2) issue('legs', 'A multi-city trip needs at least two flights');
        v.legs.forEach((l, i) => {
          airports(l, ['legs', i]);
          const before = v.legs[i - 1]?.date;
          if (!l.date) issue(['legs', i, 'date'], 'Required');
          else if (before && l.date < before) issue(['legs', i, 'date'], 'Cannot be before the previous flight');
          else if (creating && l.date < today) issue(['legs', i, 'date'], 'Cannot be in the past');
        });
        return;
      }
      airports(v, []);
      if (!v.travelDate) issue('travelDate', 'Required');
      if (creating && v.travelDate && v.travelDate < today) issue('travelDate', 'Cannot be in the past');
      if (v.tripType === 'RETURN' && !v.returnDate) issue('returnDate', 'Required for a return trip');
      if (v.tripType !== 'ONE_WAY' && v.returnDate && v.travelDate && v.returnDate < v.travelDate) issue('returnDate', 'Cannot be before departure');
    });
}

const num = (v: string) => (v.trim() === '' ? 0 : Number(v));

/**
 * The API body. When editing, a cleared optional field is sent as null so it is really cleared; when recording,
 * empty optional fields are left out.
 */
export function toInquiryPayload(v: InquiryFormValues, editing: boolean): InquiryPayload {
  const cleared = editing ? null : undefined;
  const text = (s: string) => s.trim() || cleared;
  const budget = v.budget.trim() === '' ? cleared : Number(v.budget);
  const code = (s: string) => s.trim().toUpperCase();
  const legs = v.tripType === 'MULTI_CITY' ? v.legs.map((l) => ({ origin: code(l.origin), destination: code(l.destination), date: l.date! })) : null;
  const trip = legs?.[0] ?? { origin: code(v.origin), destination: code(v.destination), date: v.travelDate };
  const body: InquiryPayload = {
    tripType: v.tripType,
    origin: trip.origin,
    destination: trip.destination,
    travelDate: trip.date,
    legs: legs ?? cleared,
    returnDate: v.tripType !== 'RETURN' ? cleared : v.returnDate || cleared,
    adults: num(v.adults),
    children: num(v.children),
    infants: num(v.infants),
    travelClass: v.travelClass,
    preferredAirline: text(v.preferredAirline),
    channel: v.channel,
    budget,
    budgetCurrency: typeof budget === 'number' ? v.budgetCurrency.trim().toUpperCase() || 'ETB' : undefined,
    nextFollowUpAt: v.nextFollowUpAt || cleared,
    notes: text(v.notes),
  };
  for (const k of Object.keys(body) as (keyof InquiryPayload)[]) if (body[k] === undefined) delete body[k];
  return body;
}

/** The flight list to start from: the stored one, or what is known of the trip (its first flight and the way back). */
export function startLegs(i: { origin: string; destination: string; travelDate?: string; returnDate?: string | null; legs?: InquiryFormValues['legs'] | null }): InquiryFormValues['legs'] {
  if (i.legs?.length) return i.legs;
  return [
    { origin: i.origin, destination: i.destination, date: i.travelDate?.slice(0, 10) },
    { origin: i.destination, destination: i.returnDate ? i.origin : '', date: i.returnDate?.slice(0, 10) },
  ];
}

/** Form values for editing a stored inquiry. */
export function fromInquiry(i: InquiryDetail): InquiryFormValues {
  return {
    ...EMPTY_INQUIRY,
    tripType: i.tripType,
    origin: i.origin,
    destination: i.destination,
    travelDate: i.travelDate.slice(0, 10),
    returnDate: i.returnDate ? i.returnDate.slice(0, 10) : undefined,
    legs: i.tripType === 'MULTI_CITY' ? startLegs(i) : [],
    adults: String(i.adults),
    children: String(i.children),
    infants: String(i.infants),
    travelClass: i.travelClass ?? undefined,
    preferredAirline: i.preferredAirline ?? '',
    channel: i.channel,
    budget: i.budget ?? '',
    budgetCurrency: i.budgetCurrency ?? 'ETB',
    nextFollowUpAt: i.nextFollowUpAt ?? undefined,
    notes: i.notes ?? '',
  };
}

// ───────────────────────── Price options ─────────────────────────

export interface OptionFormValues {
  airline: string;
  flightNumbers: string;
  departAt?: string; // ISO instant (entered in EAT)
  arriveAt?: string;
  stops: string;
  travelClass: string;
  fareAdult: string;
  fareChild: string;
  fareInfant: string;
  /** INQ-04: replaces the calculated total; needs a reason. */
  overrideTotalPrice: string;
  overrideReason: string;
  currency: string;
  baggage: string;
  conditions: string;
  expiresAt?: string;
}

export const EMPTY_OPTION: OptionFormValues = {
  airline: '',
  flightNumbers: '',
  stops: '0',
  travelClass: 'Economy',
  fareAdult: '',
  fareChild: '',
  fareInfant: '',
  overrideTotalPrice: '',
  overrideReason: '',
  currency: 'ETB',
  baggage: '',
  conditions: '',
};

const money = (required: boolean) =>
  z.string().refine((v) => (v.trim() === '' ? !required : Number.isFinite(Number(v)) && Number(v) >= 0), required ? 'Enter the fare (0 or more)' : 'Enter an amount of 0 or more');

export const optionSchema = z
  .object({
    airline: z.string().trim().min(1, 'Required').max(100),
    flightNumbers: z.string().trim().min(1, 'Required').max(255),
    departAt: z.string({ required_error: 'Required' }).min(1, 'Required'),
    arriveAt: z.string({ required_error: 'Required' }).min(1, 'Required'),
    stops: z.string().refine((v) => /^\d{1,2}$/.test(v.trim()) && Number(v) <= 10, 'A whole number, 0–10'),
    travelClass: z.string().trim().min(1, 'Required').max(50),
    fareAdult: money(true),
    fareChild: money(false),
    fareInfant: money(false),
    overrideTotalPrice: money(false),
    overrideReason: z.string().max(500),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/, '3 letters'),
    baggage: z.string().max(255),
    conditions: z.string().max(5000),
    expiresAt: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.departAt && v.arriveAt && new Date(v.arriveAt) <= new Date(v.departAt)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['arriveAt'], message: 'Must be after departure' });
    if (v.overrideTotalPrice.trim() && !v.overrideReason.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['overrideReason'], message: 'Give the reason for the changed total' });
    if (v.overrideReason.trim() && !v.overrideTotalPrice.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['overrideTotalPrice'], message: 'Enter the new total, or clear the reason' });
  });

const amount = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));

/** A preview only: the API computes the stored total. */
export const optionTotal = (v: Pick<OptionFormValues, 'fareAdult' | 'fareChild' | 'fareInfant'>, t: { adults: number; children: number; infants: number }) =>
  amount(v.fareAdult) * t.adults + amount(v.fareChild) * t.children + amount(v.fareInfant) * t.infants;

export function toOptionPayload(v: OptionFormValues): OptionPayload {
  const body: OptionPayload = {
    airline: v.airline.trim(),
    flightNumbers: v.flightNumbers.trim(),
    departAt: v.departAt!,
    arriveAt: v.arriveAt!,
    stops: Number(v.stops) || 0,
    travelClass: v.travelClass.trim(),
    fareAdult: Number(v.fareAdult),
    fareChild: v.fareChild.trim() ? Number(v.fareChild) : undefined,
    fareInfant: v.fareInfant.trim() ? Number(v.fareInfant) : undefined,
    overrideTotalPrice: v.overrideTotalPrice.trim() ? Number(v.overrideTotalPrice) : undefined,
    overrideReason: v.overrideTotalPrice.trim() ? v.overrideReason.trim() : undefined,
    currency: v.currency.trim().toUpperCase(),
    baggage: v.baggage.trim() || undefined,
    conditions: v.conditions.trim() || undefined,
    expiresAt: v.expiresAt || undefined,
  };
  for (const k of Object.keys(body) as (keyof OptionPayload)[]) if (body[k] === undefined) delete body[k];
  return body;
}

/** The API keeps an override's reason as a staff-only last line of the conditions. */
const OVERRIDE_NOTE = /\n?\[Price override: calculated [^;\n]*; reason: ([^\n]*)\]$/;

/** A saved option back in the form, for corrections. An override is shown in its own fields, not inside the conditions. */
export const fromOption = (o: InquiryOption): OptionFormValues => ({
  airline: o.airline,
  flightNumbers: o.flightNumbers,
  departAt: o.departAt,
  arriveAt: o.arriveAt,
  stops: String(o.stops),
  travelClass: o.travelClass,
  fareAdult: String(Number(o.fareAdult)),
  fareChild: Number(o.fareChild) ? String(Number(o.fareChild)) : '',
  fareInfant: Number(o.fareInfant) ? String(Number(o.fareInfant)) : '',
  currency: o.currency,
  baggage: o.baggage ?? '',
  conditions: (o.conditions ?? '').replace(OVERRIDE_NOTE, ''),
  overrideTotalPrice: OVERRIDE_NOTE.test(o.conditions ?? '') ? String(Number(o.totalPrice)) : '',
  overrideReason: OVERRIDE_NOTE.exec(o.conditions ?? '')?.[1] ?? '',
  expiresAt: o.expiresAt ?? undefined,
});
