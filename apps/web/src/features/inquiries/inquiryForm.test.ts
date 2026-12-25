import { describe, expect, it } from 'vitest';
import { EMPTY_INQUIRY, EMPTY_OPTION, fromInquiry, fromOption, inquirySchema, optionSchema, optionTotal, toInquiryPayload, toOptionPayload, type InquiryFormValues, type OptionFormValues } from './inquiryForm';
import type { InquiryDetail, InquiryOption } from './api';
import { routeText } from './route';

const TODAY = '2026-11-25';
const base: InquiryFormValues = { ...EMPTY_INQUIRY, customerId: 'c1', origin: 'add', destination: 'dxb', travelDate: '2026-12-20', returnDate: '2026-12-30' };
const errors = (v: Partial<InquiryFormValues>, creating = true) => {
  const r = inquirySchema({ creating, today: TODAY }).safeParse({ ...base, ...v });
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};

describe('inquiry form rules', () => {
  it('accepts a complete return trip', () => {
    expect(errors({})).toEqual({});
  });
  it('needs a customer when recording, not when editing', () => {
    expect(errors({ customerId: undefined })).toHaveProperty('customerId', 'Choose the customer');
    expect(errors({ customerId: undefined }, false)).toEqual({});
  });
  it('airports are 3-letter codes and must differ', () => {
    expect(errors({ origin: 'AD' })).toHaveProperty('origin', 'Use the 3-letter airport code, e.g. ADD');
    expect(errors({ destination: 'ADD' })).toHaveProperty('destination', 'Must differ from the origin');
  });
  it('a return trip needs a return date on or after departure', () => {
    expect(errors({ returnDate: undefined })).toHaveProperty('returnDate', 'Required for a return trip');
    expect(errors({ returnDate: '2026-12-19' })).toHaveProperty('returnDate', 'Cannot be before departure');
    expect(errors({ tripType: 'ONE_WAY', returnDate: undefined })).toEqual({});
  });
  it('a new inquiry cannot depart in the past; an edit may keep a past date', () => {
    expect(errors({ travelDate: '2026-11-24', returnDate: undefined, tripType: 'ONE_WAY' })).toHaveProperty('travelDate', 'Cannot be in the past');
    expect(errors({ travelDate: '2026-11-24', returnDate: undefined, tripType: 'ONE_WAY' }, false)).toEqual({});
  });
  it('travellers: at least 1 adult, whole numbers 0–99', () => {
    expect(errors({ adults: '0' })).toHaveProperty('adults');
    expect(errors({ children: '1.5' })).toHaveProperty('children');
    expect(errors({ infants: '' })).toEqual({});
  });
  it('budget is optional but not negative; currency is 3 letters', () => {
    expect(errors({ budget: '-1' })).toHaveProperty('budget');
    expect(errors({ budgetCurrency: 'BIRR' })).toHaveProperty('budgetCurrency', '3 letters');
  });
});

describe('inquiry payload', () => {
  it('create: upper-cases airports, converts numbers, leaves empty optionals out', () => {
    const p = toInquiryPayload({ ...base, children: '1', notes: '  ', preferredAirline: '' }, false);
    expect(p).toMatchObject({ origin: 'ADD', destination: 'DXB', adults: 1, children: 1, infants: 0, travelDate: '2026-12-20', returnDate: '2026-12-30' });
    expect(p).not.toHaveProperty('notes');
    expect(p).not.toHaveProperty('preferredAirline');
    expect(p).not.toHaveProperty('budget');
    expect(p).not.toHaveProperty('budgetCurrency');
  });
  it('edit: cleared fields become null so they are really cleared; one-way drops the return date', () => {
    const p = toInquiryPayload({ ...base, tripType: 'ONE_WAY', notes: '', budget: '', nextFollowUpAt: undefined }, true);
    expect(p.returnDate).toBeNull();
    expect(p.notes).toBeNull();
    expect(p.budget).toBeNull();
    expect(p.nextFollowUpAt).toBeNull();
  });
  it('a budget carries its currency', () => {
    expect(toInquiryPayload({ ...base, budget: '1200.5', budgetCurrency: 'usd' }, false)).toMatchObject({ budget: 1200.5, budgetCurrency: 'USD' });
  });
});

describe('multi-city', () => {
  const legs = [{ origin: 'add', destination: 'dxb', date: '2026-12-20' }, { origin: 'dxb', destination: 'add', date: '2026-12-27' }];
  const multi = { tripType: 'MULTI_CITY' as const, legs, origin: '', destination: '', travelDate: undefined, returnDate: undefined };
  it('is checked flight by flight', () => {
    expect(errors(multi)).toEqual({});
    expect(errors({ ...multi, legs: legs.slice(0, 1) })).toHaveProperty('legs');
    expect(errors({ ...multi, legs: [legs[0], { origin: 'dxb', destination: 'DXB', date: '2026-12-27' }] })).toHaveProperty('legs.1.destination', 'Must differ from the origin');
    expect(errors({ ...multi, legs: [legs[0], { ...legs[1], date: '2026-12-19' }] })).toHaveProperty('legs.1.date', 'Cannot be before the previous flight');
    expect(errors({ ...multi, legs: [legs[0], { ...legs[1], date: undefined }] })).toHaveProperty('legs.1.date', 'Required');
  });
  it('sends the flights, and the first one as the trip', () => {
    expect(toInquiryPayload({ ...base, ...multi }, false)).toMatchObject({ origin: 'ADD', destination: 'DXB', travelDate: '2026-12-20', legs: [{ origin: 'ADD', destination: 'DXB', date: '2026-12-20' }, { origin: 'DXB', destination: 'ADD', date: '2026-12-27' }] });
    expect(toInquiryPayload(base, false)).not.toHaveProperty('legs');
    expect(toInquiryPayload(base, true).legs).toBeNull();
  });
  it('shows the whole route', () => {
    const r = (o: object) => routeText({ tripType: 'MULTI_CITY', origin: 'ADD', destination: 'DXB', legs: null, ...o } as any);
    expect(r({ legs: [{ origin: 'ADD', destination: 'DXB' }, { origin: 'DXB', destination: 'BKK' }] })).toBe('ADD → DXB → BKK');
    expect(r({ legs: [{ origin: 'ADD', destination: 'DXB' }, { origin: 'AUH', destination: 'BKK' }] })).toBe('ADD → DXB, AUH → BKK');
    expect([r({}), r({ tripType: 'RETURN' })]).toEqual(['ADD → DXB', 'ADD → DXB → ADD']);
  });
});

describe('fromInquiry', () => {
  it('fills the form from a stored inquiry (date-only days, numbers as text)', () => {
    const v = fromInquiry({
      tripType: 'RETURN', origin: 'ADD', destination: 'DXB', travelDate: '2026-12-20T00:00:00.000Z', returnDate: '2026-12-30T00:00:00.000Z',
      adults: 2, children: 1, infants: 0, travelClass: 'BUSINESS', preferredAirline: null, channel: 'phone', budget: '5000.00', budgetCurrency: 'ETB',
      nextFollowUpAt: '2026-12-01T07:00:00.000Z', notes: null,
    } as unknown as InquiryDetail);
    expect(v).toMatchObject({ travelDate: '2026-12-20', returnDate: '2026-12-30', adults: '2', children: '1', infants: '0', budget: '5000.00', preferredAirline: '', notes: '', travelClass: 'BUSINESS' });
  });
});

describe('price option form', () => {
  const opt: OptionFormValues = { ...EMPTY_OPTION, airline: ' Ethiopian Airlines ', flightNumbers: 'ET 600', departAt: '2026-12-20T05:00:00.000Z', arriveAt: '2026-12-20T10:00:00.000Z', fareAdult: '30000', fareChild: '22500', currency: 'etb' };
  const optErrors = (v: Partial<OptionFormValues>) => {
    const r = optionSchema.safeParse({ ...opt, ...v });
    return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
  };
  it('accepts a complete option', () => expect(optErrors({})).toEqual({}));
  it('arrival must be after departure', () => {
    expect(optErrors({ arriveAt: '2026-12-20T05:00:00.000Z' })).toHaveProperty('arriveAt', 'Must be after departure');
  });
  it('needs airline, flights, times and the adult fare', () => {
    const e = optErrors({ airline: '  ', flightNumbers: '', departAt: undefined, arriveAt: undefined, fareAdult: '' });
    expect(Object.keys(e).sort()).toEqual(['airline', 'arriveAt', 'departAt', 'fareAdult', 'flightNumbers']);
  });
  it('fares are not negative; currency is 3 letters; stops 0–10', () => {
    expect(optErrors({ fareChild: '-5' })).toHaveProperty('fareChild');
    expect(optErrors({ currency: 'EURO' })).toHaveProperty('currency', '3 letters');
    expect(optErrors({ stops: '11' })).toHaveProperty('stops');
  });
  it('estimated total = fares × travellers (preview only)', () => {
    expect(optionTotal(opt, { adults: 1, children: 1, infants: 0 })).toBe(52500);
    expect(optionTotal({ ...opt, fareAdult: '' }, { adults: 2, children: 0, infants: 0 })).toBe(0);
  });
  it('payload trims, converts numbers, upper-cases the currency and leaves empty optionals out', () => {
    const p = toOptionPayload(opt);
    expect(p).toEqual({ airline: 'Ethiopian Airlines', flightNumbers: 'ET 600', departAt: opt.departAt, arriveAt: opt.arriveAt, stops: 0, travelClass: 'Economy', fareAdult: 30000, fareChild: 22500, currency: 'ETB' });
  });
  // INQ-04: "Total is calculated from fares and passenger counts and can be overridden with a reason".
  it('an overridden total needs a reason, and a reason needs a total', () => {
    expect(optErrors({ overrideTotalPrice: '65000' })).toHaveProperty('overrideReason', 'Give the reason for the changed total');
    expect(optErrors({ overrideTotalPrice: '65000', overrideReason: '   ' })).toHaveProperty('overrideReason');
    expect(optErrors({ overrideReason: 'Agreed discount' })).toHaveProperty('overrideTotalPrice');
    expect(optErrors({ overrideTotalPrice: '-1', overrideReason: 'Agreed discount' })).toHaveProperty('overrideTotalPrice');
    expect(optErrors({ overrideTotalPrice: '65000', overrideReason: 'Agreed discount' })).toEqual({});
  });
  it('sends the override only when one was entered', () => {
    expect(toOptionPayload({ ...opt, overrideTotalPrice: '65000', overrideReason: ' Agreed discount ' })).toMatchObject({ overrideTotalPrice: 65000, overrideReason: 'Agreed discount' });
    expect(toOptionPayload(opt)).not.toHaveProperty('overrideTotalPrice');
    expect(toOptionPayload(opt)).not.toHaveProperty('overrideReason');
  });
  it('editing an overridden option keeps its total and reason, and leaves the staff note out of the conditions', () => {
    const stored = { ...opt, stops: 0, fareInfant: null, baggage: null, expiresAt: null, totalPrice: '65000.00' } as unknown as InquiryOption;
    const note = '[Price override: calculated 68750.00; reason: Agreed discount]';
    expect(fromOption({ ...stored, conditions: `Non-refundable\n${note}` })).toMatchObject({ conditions: 'Non-refundable', overrideTotalPrice: '65000', overrideReason: 'Agreed discount' });
    expect(fromOption({ ...stored, conditions: note })).toMatchObject({ conditions: '', overrideTotalPrice: '65000', overrideReason: 'Agreed discount' });
    expect(fromOption({ ...stored, conditions: 'Non-refundable' })).toMatchObject({ conditions: 'Non-refundable', overrideTotalPrice: '', overrideReason: '' });
  });
});
