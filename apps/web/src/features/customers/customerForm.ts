import { z } from 'zod';
import { ApiError } from '../../lib/api';
import type { Customer, CreateCustomerPayload, UpdateCustomerPayload } from './types';

/** Form state. Dates are kept as 'YYYY-MM-DD' strings; empty inputs are '' / null / undefined. */
export interface CustomerFormValues {
  fullName?: string;
  phone?: string;
  email?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  nationality?: string | null;
  passportNo?: string | null;
  passportExpiry?: string | null;
  address?: string | null;
  notes?: string | null;
}

/** Client-side rules (the API validates the same and more). */
export const customerFormSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required').max(255),
  phone: z
    .string()
    .trim()
    .min(1, 'Phone number is required')
    .refine((v) => v === '' || /^[+\d\s\-()]{7,20}$/.test(v), 'Enter a valid phone number'),
  email: z.union([z.literal(''), z.string().trim().email('Enter a valid email address').max(255)]).nullish(),
  gender: z.string().nullish(),
  dateOfBirth: z.string().nullish(),
  nationality: z.string().max(100).nullish(),
  passportNo: z.string().max(50).nullish(),
  passportExpiry: z.string().nullish(),
  address: z.string().nullish(),
  notes: z.string().nullish(),
});

const OPTIONAL_KEYS = [
  'email',
  'gender',
  'dateOfBirth',
  'nationality',
  'passportNo',
  'passportExpiry',
  'address',
  'notes',
] as const;

const clean = (v: string | null | undefined) => (typeof v === 'string' ? v.trim() : '');

export function toCreatePayload(v: CustomerFormValues): CreateCustomerPayload {
  const out: CreateCustomerPayload = { fullName: clean(v.fullName), phone: clean(v.phone) };
  for (const k of OPTIONAL_KEYS) {
    const val = clean(v[k]);
    if (val) out[k] = val;
  }
  return out;
}

/**
 * The backend ignores empty dates on update, but a cleared text field must be sent as
 * null to actually clear it (an empty string would fail validation, e.g. for email).
 */
export function toUpdatePayload(v: CustomerFormValues): UpdateCustomerPayload {
  const out: UpdateCustomerPayload = { fullName: clean(v.fullName), phone: clean(v.phone) };
  for (const k of OPTIONAL_KEYS) out[k] = clean(v[k]) || null;
  // The API fails (500) on passportNo: null, so an empty passport number is left out rather than "cleared".
  if (!out.passportNo) delete out.passportNo;
  return out;
}

export function fromCustomer(c: Customer): CustomerFormValues {
  return {
    fullName: c.fullName,
    phone: c.phone,
    email: c.email,
    gender: c.gender,
    dateOfBirth: c.dateOfBirth?.slice(0, 10) ?? null,
    nationality: c.nationality,
    passportNo: c.passportNo,
    passportExpiry: c.passportExpiry?.slice(0, 10) ?? null,
    address: c.address,
    notes: c.notes,
  };
}

// ─── Server error interpretation ───

export interface DuplicatePhone {
  existingCustomerId: string;
  existingCustomerName?: string;
}

/** 409 DUPLICATE_PHONE → info needed to link to the existing customer. */
export function getDuplicatePhone(err: unknown): DuplicatePhone | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== 'DUPLICATE_PHONE') return null;
  const f = err.fields as { existingCustomerId?: string; existingCustomer?: { fullName?: string } } | undefined;
  if (!f?.existingCustomerId) return null;
  return { existingCustomerId: f.existingCustomerId, existingCustomerName: f.existingCustomer?.fullName };
}

const FIELD_MATCHERS: Array<[keyof CustomerFormValues, RegExp]> = [
  ['fullName', /full ?name/i],
  ['phone', /phone/i],
  ['email', /e-?mail/i],
  ['dateOfBirth', /date ?of ?birth/i],
  ['passportExpiry', /passport ?expiry/i],
  ['passportNo', /passport ?no/i],
  ['gender', /gender/i],
  ['nationality', /nationality/i],
  ['address', /address/i],
  ['notes', /notes/i],
];

/**
 * Backend 400s carry a flat list of messages (fields.validationErrors). Attach each one to
 * the form field it names; anything unrecognised stays in `general`.
 */
export function parseValidationErrors(err: unknown): {
  fieldErrors: Array<{ name: keyof CustomerFormValues; errors: string[] }>;
  general: string[];
} {
  const result = { fieldErrors: [] as Array<{ name: keyof CustomerFormValues; errors: string[] }>, general: [] as string[] };
  if (!(err instanceof ApiError) || err.status !== 400) return result;
  const list = (err.fields as { validationErrors?: unknown } | undefined)?.validationErrors;
  const messages = Array.isArray(list) ? list.filter((m): m is string => typeof m === 'string') : [err.message];
  const byField = new Map<keyof CustomerFormValues, string[]>();
  for (const m of messages) {
    const hit = FIELD_MATCHERS.find(([, re]) => re.test(m));
    if (hit) byField.set(hit[0], [...(byField.get(hit[0]) ?? []), m]);
    else result.general.push(m);
  }
  result.fieldErrors = [...byField].map(([name, errors]) => ({ name, errors }));
  return result;
}
