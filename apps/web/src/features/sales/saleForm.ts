import { z } from 'zod';
import { ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { can, type Role } from '@/lib/permissions';
import { PAYMENT_METHODS } from '@/lib/workflow';
import type { CreateSalePayload, Gender, PassengerInput, PassengerType, Payment, SaleDetail, UpdateSalePayload } from './api';

// Form state keeps numbers as the typed text; payload builders convert them.

const IATA = /^[A-Za-z]{3}$/;
const blank = (v: string | undefined) => !v || v.trim() === '';
const amountOk = (v: string, min = 0) => Number.isFinite(Number(v)) && Number(v) >= min;
const optionalAmount = z.string().refine((v) => blank(v) || amountOk(v), 'Enter an amount of 0 or more');
const num = (v: string) => (blank(v) ? 0 : Number(v));

// ───────────────────────── new sale ─────────────────────────

export interface SegmentValues {
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt?: string; // ISO instant, entered in EAT
  arriveAt?: string;
  travelClass: string;
}

export interface SaleFormValues {
  customerId?: string;
  salesAgentId?: string;
  saleDate?: string; // YYYY-MM-DD
  paymentDueDate?: string;
  pnr: string;
  currency: string;
  subtotal: string;
  serviceFee: string;
  discount: string;
  discountReason: string;
  taxRate: string;
  notes: string;
  segments: SegmentValues[];
}

export const EMPTY_SEGMENT: SegmentValues = { airline: '', flightNo: '', origin: '', destination: '', travelClass: 'Economy' };
export const EMPTY_SALE: SaleFormValues = {
  pnr: '',
  currency: 'ETB',
  subtotal: '',
  serviceFee: '',
  discount: '',
  discountReason: '',
  taxRate: '',
  notes: '',
  segments: [EMPTY_SEGMENT],
};

const segmentSchema = z
  .object({
    airline: z.string().trim().min(1, 'Required').max(100),
    flightNo: z.string().trim().regex(/^[A-Za-z0-9]{2}\s?\d{1,4}[A-Za-z]?$/, 'e.g. ET 600'),
    origin: z.string().trim().regex(IATA, '3 letters'),
    destination: z.string().trim().regex(IATA, '3 letters'),
    departAt: z.string({ required_error: 'Required' }).min(1, 'Required'),
    arriveAt: z.string({ required_error: 'Required' }).min(1, 'Required'),
    travelClass: z.string().trim().min(1, 'Required').max(50),
  })
  .superRefine((s, ctx) => {
    if (s.departAt && s.arriveAt && new Date(s.arriveAt) <= new Date(s.departAt)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['arriveAt'], message: 'Must be after departure' });
  });

export function saleSchema({ today }: { today: string }) {
  return z
    .object({
      customerId: z.string({ required_error: 'Choose the customer' }).min(1, 'Choose the customer'),
      salesAgentId: z.string().optional(),
      saleDate: z.string().optional(),
      paymentDueDate: z.string().optional(),
      pnr: z.string().refine((v) => blank(v) || /^[A-Za-z0-9]{5,8}$/.test(v.trim()), '5–8 letters or digits'),
      currency: z.string().trim().regex(IATA, '3 letters'),
      subtotal: z.string().refine((v) => !blank(v) && amountOk(v), 'Enter the fares total (0 or more)'),
      serviceFee: optionalAmount,
      discount: optionalAmount,
      discountReason: z.string().max(500),
      taxRate: z.string().refine((v) => blank(v) || (amountOk(v) && Number(v) <= 100), 'Between 0 and 100'),
      notes: z.string().max(5000),
      segments: z.array(segmentSchema).min(1, 'Add at least one flight').max(16, 'At most 16 flights'),
    })
    .superRefine((v, ctx) => {
      if (num(v.discount) > 0 && blank(v.discountReason)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['discountReason'], message: 'Say why the discount was given' });
      if (v.saleDate && v.saleDate > today) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['saleDate'], message: 'Cannot be in the future' });
    });
}

/** A preview only: the API computes the stored amount due. */
export function salePreview(v: Pick<SaleFormValues, 'subtotal' | 'serviceFee' | 'discount' | 'taxRate'>): number {
  const safe = (s: string) => (amountOk(s) ? num(s) : 0);
  const gross = safe(v.subtotal) + safe(v.serviceFee) - safe(v.discount);
  const total = gross + (gross * safe(v.taxRate)) / 100;
  return total > 0 ? Math.round(total * 100) / 100 : 0;
}

const drop = <T extends object>(o: T): T => {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
};

export function toCreateSalePayload(v: SaleFormValues): CreateSalePayload {
  const discount = num(v.discount);
  return drop({
    customerId: v.customerId!,
    salesAgentId: v.salesAgentId || undefined,
    saleDate: v.saleDate || undefined,
    paymentDueDate: v.paymentDueDate || undefined,
    pnr: v.pnr.trim().toUpperCase() || undefined,
    currency: v.currency.trim().toUpperCase(),
    subtotal: Number(v.subtotal),
    serviceFee: blank(v.serviceFee) ? undefined : Number(v.serviceFee),
    discount: discount || undefined,
    discountReason: discount ? v.discountReason.trim() : undefined,
    taxRate: blank(v.taxRate) ? undefined : Number(v.taxRate),
    notes: v.notes.trim() || undefined,
    segments: v.segments.map((s) => ({
      airline: s.airline.trim(),
      flightNo: s.flightNo.trim().toUpperCase(),
      origin: s.origin.trim().toUpperCase(),
      destination: s.destination.trim().toUpperCase(),
      departAt: s.departAt!,
      arriveAt: s.arriveAt!,
      travelClass: s.travelClass.trim(),
    })),
  });
}

// ───────────────────────── edit sale ─────────────────────────

export interface EditSaleValues {
  pnr: string;
  paymentDueDate?: string;
  notes: string;
  serviceFee: string;
  discount: string;
  discountReason: string;
}

export const editSaleSchema = z
  .object({
    pnr: z.string().refine((v) => blank(v) || /^[A-Za-z0-9]{5,8}$/.test(v.trim()), '5–8 letters or digits'),
    paymentDueDate: z.string().optional(),
    notes: z.string().max(5000),
    serviceFee: optionalAmount,
    discount: optionalAmount,
    discountReason: z.string().max(500),
  })
  .superRefine((v, ctx) => {
    if (num(v.discount) > 0 && blank(v.discountReason)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['discountReason'], message: 'Say why the discount was given' });
  });

export const fromSale = (s: SaleDetail): EditSaleValues => ({
  pnr: s.pnr ?? '',
  paymentDueDate: s.paymentDueDate?.slice(0, 10) ?? undefined,
  notes: s.notes ?? '',
  serviceFee: String(Number(s.serviceFee)),
  discount: String(Number(s.discount)),
  discountReason: s.discountReason ?? '',
});

/** Only the fields that changed, with the version the edit was based on; null when nothing changed. */
export function editSaleBody(s: Pick<SaleDetail, 'version' | 'pnr' | 'paymentDueDate' | 'notes' | 'serviceFee' | 'discount' | 'discountReason'>, v: EditSaleValues): UpdateSalePayload | null {
  const body: UpdateSalePayload = { version: s.version };
  const pnr = v.pnr.trim().toUpperCase() || null;
  if (pnr !== (s.pnr ?? null)) body.pnr = pnr;
  const due = v.paymentDueDate || null;
  if (due !== (s.paymentDueDate?.slice(0, 10) ?? null)) body.paymentDueDate = due;
  const notes = v.notes.trim() || null;
  if (notes !== (s.notes ?? null)) body.notes = notes;
  if (num(v.serviceFee) !== Number(s.serviceFee)) body.serviceFee = num(v.serviceFee);
  if (num(v.discount) !== Number(s.discount)) {
    body.discount = num(v.discount);
    if (body.discount) body.discountReason = v.discountReason.trim();
  }
  return Object.keys(body).length === 1 ? null : body;
}

// ───────────────────────── passengers ─────────────────────────

export interface PassengerValues {
  firstName: string;
  middleName: string;
  lastName: string;
  passengerType: PassengerType;
  dateOfBirth?: string;
  gender?: Gender;
  nationality: string;
  passportNumber: string;
  passportExpiryDate?: string;
}

export const EMPTY_PASSENGER: PassengerValues = { firstName: '', middleName: '', lastName: '', passengerType: 'adult', nationality: '', passportNumber: '' };

export const passengerSchema = z.object({
  firstName: z.string().trim().min(1, 'Required').max(100),
  middleName: z.string().max(100),
  lastName: z.string().trim().min(1, 'Required').max(100),
  passengerType: z.enum(['adult', 'child', 'infant']),
  dateOfBirth: z.string().optional(),
  gender: z.enum(['M', 'F', 'X']).optional(),
  nationality: z.string().refine((v) => blank(v) || IATA.test(v.trim()), '3 letters, e.g. ETH'),
  passportNumber: z.string().refine((v) => blank(v) || /^[A-Za-z0-9]{5,20}$/.test(v.trim()), '5–20 letters or digits'),
  passportExpiryDate: z.string().optional(),
});

/** SAL-02: the passport is required, unless the passenger already has one on file (the box then stays empty to keep it). */
export const passengerFormSchema = (onFile: boolean) =>
  passengerSchema.superRefine((v, ctx) => {
    if (!onFile && blank(v.passportNumber)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['passportNumber'], message: 'Enter the passport number' });
    if (blank(v.passportExpiryDate)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['passportExpiryDate'], message: 'Enter the expiry date' });
  });

/**
 * The API body. When editing, cleared optionals are sent as null; the passport number is only sent when typed,
 * because the stored one is shown masked and must not be overwritten with the mask.
 */
export function toPassengerPayload(v: PassengerValues, editing: boolean): PassengerInput {
  const cleared = editing ? null : undefined;
  const body: PassengerInput = {
    firstName: v.firstName.trim(),
    middleName: v.middleName.trim() || cleared,
    lastName: v.lastName.trim(),
    passengerType: v.passengerType,
    dateOfBirth: v.dateOfBirth || cleared,
    gender: v.gender ?? cleared,
    nationality: v.nationality.trim().toUpperCase() || cleared,
    passportExpiryDate: v.passportExpiryDate || cleared,
  };
  if (v.passportNumber.trim()) body.passportNumber = v.passportNumber.trim().toUpperCase();
  return drop(body);
}

/** A "possible duplicate passenger" refusal, and whether the API lets the person confirm it is someone else. */
export function duplicatePassenger(e: unknown): { canConfirm: boolean; reason: string; message: string } | null {
  if (!(e instanceof ApiError) || e.code !== 'DUPLICATE_PASSENGER') return null;
  const f = (e.fields ?? {}) as { canConfirm?: boolean; reason?: string };
  return { canConfirm: f.canConfirm !== false, reason: f.reason ?? 'same_name', message: e.message };
}

// ───────────────────────── payments ─────────────────────────

const method = z.enum(PAYMENT_METHODS);
const reference = z.string().refine((v) => blank(v) || v.trim().length >= 3, 'At least 3 characters');

export const paymentSchema = z.object({
  amount: z.string().refine((v) => !blank(v) && amountOk(v) && Number(v) >= 0.01, 'Enter an amount above 0'),
  method,
  channel: z.string().max(100),
  transactionReference: reference,
  paidAt: z.string().optional(),
  note: z.string().max(2000),
});
export type PaymentValues = z.infer<typeof paymentSchema>;

/** How much of a typed amount is more than what is still to be paid (0 = none). Allowed (SAL-03), but worth a second look. */
export function overpaidBy(amount: string, available: string | undefined): number {
  if (available === undefined || blank(amount) || !amountOk(amount)) return 0;
  return Math.max(0, Math.round((Number(amount) - Number(available)) * 100) / 100);
}

export const refundSchema = (max: number) =>
  z.object({
    amount: z
      .string()
      .refine((v) => !blank(v) && amountOk(v) && Number(v) >= 0.01, 'Enter an amount above 0')
      .refine((v) => blank(v) || Number(v) <= max, `At most ${formatMoney(max)}`),
    reason: z.string().trim().min(3, 'At least 3 characters').max(500),
    method,
    transactionReference: reference,
  });
export type RefundValues = z.infer<ReturnType<typeof refundSchema>>;

/**
 * Who may add a receipt: whoever recorded the payment, the sales agent of the sale and administrators. Finance only checks the
 * receipts of others, so that the person who confirms a payment is not the one who supplies its proof.
 */
export const canAddReceipt = (user: { id: string; role: Role } | null | undefined, p: Pick<Payment, 'status' | 'receivedBy'>) =>
  !!user && can(user.role, 'PAYMENTS', 'CREATE') && !['FAILED', 'CANCELLED'].includes(p.status) && (user.role !== 'FINANCE_OFFICER' || p.receivedBy?.id === user.id);
