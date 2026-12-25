import { z } from 'zod';
import { EMPTY_INQUIRY, inquirySchema, toInquiryPayload, type InquiryFormValues } from '@/features/inquiries/inquiryForm';

/** CR-001: the request form without an account. The trip part is the one staff use. */
export interface PublicInquiryValues extends InquiryFormValues {
  fullName: string;
  phone: string;
  /** Hidden from people; robots fill it in. */
  website: string;
}

export const EMPTY_PUBLIC_INQUIRY: PublicInquiryValues = { ...EMPTY_INQUIRY, channel: 'website', fullName: '', phone: '', website: '' };

export const publicInquirySchema = (today: string) =>
  z
    .object({
      fullName: z.string().trim().min(1, 'Enter your full name').max(255),
      phone: z.string().trim().regex(/^[+\d\s\-()]{7,20}$/, 'Enter a valid phone number, e.g. 0911 234 567'),
      website: z.string(),
    })
    .and(inquirySchema({ creating: true, today, needsCustomer: false }));

export function toPublicPayload(v: PublicInquiryValues) {
  // staff-only fields never leave the page
  const { channel: _channel, budget: _budget, budgetCurrency: _currency, nextFollowUpAt: _followUp, ...trip } = toInquiryPayload(v, false);
  return { fullName: v.fullName.trim(), phone: v.phone.trim(), ...trip, ...(v.website ? { website: v.website } : {}) };
}

export const STATUS_PATH = '/request/status';
/** The code sits after the "#": browsers do not send that part to any server, so it stays out of logs. */
export const privateLink = (origin: string, token: string) => `${origin}${STATUS_PATH}#${token}`;
export const linkToken = (hash: string) => hash.replace(/^#/, '');

export interface Agency {
  name: string;
  phone: string;
  inquiriesOpen: boolean;
}

export interface CreatedInquiry {
  reference: string;
  token: string;
  expiresAt: string;
}

export interface TrackedInquiry {
  reference: string;
  stage: 'WORKING' | 'OPTIONS_READY' | 'BOOKED' | 'CLOSED';
  sentAt: string;
  route: string;
  tripType: InquiryFormValues['tripType'];
  travelDate: string;
  returnDate: string | null;
  adults: number;
  children: number;
  infants: number;
  options: {
    id: string;
    airline: string;
    flightNumbers: string;
    departAt: string;
    arriveAt: string;
    stops: number;
    travelClass: string;
    totalPrice: string;
    currency: string;
    baggage: string | null;
    conditions: string | null;
    expiresAt: string | null;
  }[];
}
