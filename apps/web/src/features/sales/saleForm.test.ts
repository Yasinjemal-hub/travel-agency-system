import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  EMPTY_PASSENGER,
  EMPTY_SALE,
  EMPTY_SEGMENT,
  canAddReceipt,
  duplicatePassenger,
  editSaleBody,
  overpaidBy,
  passengerFormSchema,
  passengerSchema,
  paymentSchema,
  refundSchema,
  salePreview,
  saleSchema,
  toCreateSalePayload,
  toPassengerPayload,
  type PassengerValues,
  type SaleFormValues,
} from './saleForm';
import type { SaleDetail } from './api';

const TODAY = '2026-11-25';
const seg = (o: Partial<SaleFormValues['segments'][number]> = {}) => ({
  ...EMPTY_SEGMENT,
  airline: 'Ethiopian Airlines',
  flightNo: 'et 600',
  origin: 'add',
  destination: 'dxb',
  departAt: '2026-12-20T05:00:00.000Z',
  arriveAt: '2026-12-20T10:00:00.000Z',
  ...o,
});
const sale: SaleFormValues = { ...EMPTY_SALE, customerId: 'c1', subtotal: '30000', segments: [seg()] };
const issues = (r: { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } }) =>
  r.success ? {} : Object.fromEntries(r.error!.issues.map((i) => [i.path.join('.'), i.message]));
const saleErrors = (v: Partial<SaleFormValues>) => issues(saleSchema({ today: TODAY }).safeParse({ ...sale, ...v }));

describe('new sale rules', () => {
  it('accepts a complete sale', () => expect(saleErrors({})).toEqual({}));
  it('needs a customer, a fares total and at least one flight', () => {
    expect(saleErrors({ customerId: undefined })).toHaveProperty('customerId', 'Choose the customer');
    expect(saleErrors({ subtotal: '' })).toHaveProperty('subtotal');
    expect(saleErrors({ segments: [] })).toHaveProperty('segments', 'Add at least one flight');
  });
  it('each flight: number like ET 600, 3-letter airports, arrival after departure', () => {
    const e = saleErrors({ segments: [seg(), seg({ flightNo: 'ETHIOPIAN', origin: 'AD', arriveAt: '2026-12-20T05:00:00.000Z' })] });
    expect(e).toMatchObject({ 'segments.1.flightNo': 'e.g. ET 600', 'segments.1.origin': '3 letters', 'segments.1.arriveAt': 'Must be after departure' });
    expect(e).not.toHaveProperty('segments.0.flightNo');
  });
  it('a discount needs a reason; PNR is 5–8 letters or digits; the sale date is not in the future', () => {
    expect(saleErrors({ discount: '100' })).toHaveProperty('discountReason', 'Say why the discount was given');
    expect(saleErrors({ pnr: 'AB1' })).toHaveProperty('pnr', '5–8 letters or digits');
    expect(saleErrors({ saleDate: '2026-11-26' })).toHaveProperty('saleDate', 'Cannot be in the future');
  });
  it('amount due preview = (fares + fee − discount) plus tax, never below 0', () => {
    expect(salePreview({ subtotal: '1000', serviceFee: '100', discount: '100', taxRate: '15' })).toBe(1150);
    expect(salePreview({ subtotal: '', serviceFee: '', discount: '50', taxRate: '' })).toBe(0);
  });
  it('payload: upper-cases codes, converts numbers, numbers flights in order, leaves empty optionals out', () => {
    const p = toCreateSalePayload({ ...sale, pnr: 'abc12', serviceFee: '500', currency: 'etb', segments: [seg(), seg({ origin: 'DXB', destination: 'ADD', flightNo: 'ET 601' })] });
    expect(p).toEqual({
      customerId: 'c1',
      subtotal: 30000,
      serviceFee: 500,
      currency: 'ETB',
      pnr: 'ABC12',
      segments: [
        { airline: 'Ethiopian Airlines', flightNo: 'ET 600', origin: 'ADD', destination: 'DXB', departAt: '2026-12-20T05:00:00.000Z', arriveAt: '2026-12-20T10:00:00.000Z', travelClass: 'Economy' },
        { airline: 'Ethiopian Airlines', flightNo: 'ET 601', origin: 'DXB', destination: 'ADD', departAt: '2026-12-20T05:00:00.000Z', arriveAt: '2026-12-20T10:00:00.000Z', travelClass: 'Economy' },
      ],
    });
  });
});

describe('edit sale', () => {
  const stored = { version: 3, pnr: null, paymentDueDate: '2026-12-01T00:00:00.000Z', notes: 'x', serviceFee: '500.00', discount: '0.00', discountReason: null } as unknown as SaleDetail;
  it('sends only what changed, with the version it was based on', () => {
    expect(editSaleBody(stored, { pnr: 'abc123', paymentDueDate: '2026-12-01', notes: 'x', serviceFee: '500', discount: '0', discountReason: '' })).toEqual({ version: 3, pnr: 'ABC123' });
  });
  it('nothing changed → null (no request)', () => {
    expect(editSaleBody(stored, { pnr: '', paymentDueDate: '2026-12-01', notes: 'x', serviceFee: '500', discount: '0', discountReason: '' })).toBeNull();
  });
  it('cleared fields are sent as null; a discount carries its reason', () => {
    expect(editSaleBody(stored, { pnr: '', paymentDueDate: undefined, notes: '', serviceFee: '500', discount: '50', discountReason: ' loyal ' })).toEqual({ version: 3, paymentDueDate: null, notes: null, discount: 50, discountReason: 'loyal' });
  });
});

describe('passengers', () => {
  const pax: PassengerValues = { ...EMPTY_PASSENGER, firstName: ' Liya ', lastName: 'Tesfaye', passengerType: 'child', dateOfBirth: '2018-03-12' };
  it('needs first and last name; nationality 3 letters; passport 5–20 letters or digits', () => {
    expect(issues(passengerSchema.safeParse({ ...pax, firstName: ' ' }))).toHaveProperty('firstName');
    expect(issues(passengerSchema.safeParse({ ...pax, nationality: 'ET' }))).toHaveProperty('nationality', '3 letters, e.g. ETH');
    expect(issues(passengerSchema.safeParse({ ...pax, passportNumber: 'AB-1' }))).toHaveProperty('passportNumber', '5–20 letters or digits');
  });
  it('SAL-02: a passport is required, unless one is already on file', () => {
    expect(issues(passengerFormSchema(false).safeParse(pax))).toMatchObject({ passportNumber: 'Enter the passport number', passportExpiryDate: 'Enter the expiry date' });
    expect(issues(passengerFormSchema(false).safeParse({ ...pax, passportNumber: 'EP12345', passportExpiryDate: '2031-01-01' }))).toEqual({});
    expect(issues(passengerFormSchema(true).safeParse({ ...pax, passportExpiryDate: '2031-01-01' }))).toEqual({});
  });
  it('new passenger: empty optionals left out; passport number only sent when typed', () => {
    expect(toPassengerPayload(pax, false)).toEqual({ firstName: 'Liya', lastName: 'Tesfaye', passengerType: 'child', dateOfBirth: '2018-03-12' });
    expect(toPassengerPayload({ ...pax, passportNumber: 'ep12345' }, false).passportNumber).toBe('EP12345');
  });
  it('edit: cleared optionals are null, but an empty passport box keeps the stored (masked) number', () => {
    const p = toPassengerPayload({ ...pax, dateOfBirth: undefined }, true);
    expect(p.dateOfBirth).toBeNull();
    expect(p.middleName).toBeNull();
    expect(p).not.toHaveProperty('passportNumber');
  });
  it('duplicate warning: offered to confirm unless the API says it cannot be (same passport)', () => {
    expect(duplicatePassenger(new ApiError(409, 'DUPLICATE_PASSENGER', 'Same name', { reason: 'same_name', canConfirm: true }))).toEqual({ canConfirm: true, reason: 'same_name', message: 'Same name' });
    expect(duplicatePassenger(new ApiError(409, 'DUPLICATE_PASSENGER', 'Same passport', { reason: 'passport', canConfirm: false }))).toEqual({ canConfirm: false, reason: 'passport', message: 'Same passport' });
    expect(duplicatePassenger(new ApiError(409, 'DUPLICATE_PASSENGER', 'Same name and birth date', { reason: 'name_and_date_of_birth', canConfirm: false }))).toMatchObject({ canConfirm: false, reason: 'name_and_date_of_birth' });
    expect(duplicatePassenger(new ApiError(400, 'VALIDATION_ERROR', 'x'))).toBeNull();
  });
});

describe('payments', () => {
  it('a payment needs an amount above 0; a transaction reference is at least 3 characters', () => {
    const base = { amount: '20000', method: 'MOBILE_MONEY', channel: '', transactionReference: '', note: '' };
    expect(issues(paymentSchema.safeParse(base))).toEqual({});
    expect(issues(paymentSchema.safeParse({ ...base, amount: '0' }))).toHaveProperty('amount');
    expect(issues(paymentSchema.safeParse({ ...base, transactionReference: 'TX' }))).toHaveProperty('transactionReference', 'At least 3 characters');
  });
  it('a payment above what is still to be paid is allowed, and the extra is named', () => {
    expect(overpaidBy('500', '0.00')).toBe(500);
    expect(overpaidBy('21000.10', '21000.00')).toBe(0.1);
    expect(overpaidBy('21000', '21000.00')).toBe(0);
    expect(overpaidBy('', '0.00')).toBe(0);
    expect(overpaidBy('500', undefined)).toBe(0); // the balance has not loaded
  });
  it('a refund cannot exceed the original payment and needs a reason', () => {
    const s = refundSchema(20000);
    expect(issues(s.safeParse({ amount: '20000.01', reason: 'changed plans', method: 'CASH', transactionReference: '' }))).toHaveProperty('amount', 'At most 20,000.00');
    expect(issues(s.safeParse({ amount: '100', reason: 'no', method: 'CASH', transactionReference: '' }))).toHaveProperty('reason', 'At least 3 characters');
  });
});

describe('canAddReceipt', () => {
  const p = { status: 'PENDING', receivedBy: { id: 'agent-1', name: 'Agent' } } as const;
  it('sales and administrators add it; finance only on a payment they recorded themselves; readers never', () => {
    expect(canAddReceipt({ id: 'agent-1', role: 'SALES_AGENT' }, p)).toBe(true);
    expect(canAddReceipt({ id: 'a', role: 'ADMIN' }, p)).toBe(true);
    expect(canAddReceipt({ id: 'fin-1', role: 'FINANCE_OFFICER' }, p)).toBe(false);
    expect(canAddReceipt({ id: 'fin-1', role: 'FINANCE_OFFICER' }, { ...p, receivedBy: { id: 'fin-1', name: 'Finance' } })).toBe(true);
    expect(canAddReceipt({ id: 'm', role: 'MANAGER' }, p)).toBe(false);
    expect(canAddReceipt(null, p)).toBe(false);
  });
  it('not on a payment that failed or was cancelled', () => {
    expect(canAddReceipt({ id: 'a', role: 'ADMIN' }, { ...p, status: 'CANCELLED' })).toBe(false);
  });
});
