/**
 * Status names, colours and the status changes staff may make by hand, for inquiries, sales, payments and support
 * cases. The transition tables mirror the API's state machines (workflow.test.ts fails if they drift); the API still
 * validates every change, this only decides which choices to offer.
 */
import type { Role } from './permissions';
import { isManagerial } from './permissions';

export interface StatusMeta {
  label: string;
  color: string; // badge tone name, see components/app/StatusBadge.tsx
}

// ───────────────────────── Inquiries ─────────────────────────

export type InquiryStatus = 'NEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'PRICE_CONFIRMED' | 'RESPONSE_SENT' | 'CONVERTED_TO_SALE' | 'CLOSED' | 'CANCELLED';

export const INQUIRY_STATUS: Record<InquiryStatus, StatusMeta> = {
  NEW: { label: 'New', color: 'blue' },
  ASSIGNED: { label: 'Assigned', color: 'geekblue' },
  IN_PROGRESS: { label: 'In progress', color: 'gold' },
  PRICE_CONFIRMED: { label: 'Price confirmed', color: 'cyan' },
  RESPONSE_SENT: { label: 'Response sent', color: 'purple' },
  CONVERTED_TO_SALE: { label: 'Converted to sale', color: 'green' },
  CLOSED: { label: 'Closed', color: 'default' },
  CANCELLED: { label: 'Cancelled', color: 'red' },
};

export const INQUIRY_TRANSITIONS: Record<InquiryStatus, InquiryStatus[]> = {
  NEW: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['PRICE_CONFIRMED', 'CANCELLED'],
  PRICE_CONFIRMED: ['RESPONSE_SENT', 'IN_PROGRESS', 'CANCELLED'],
  RESPONSE_SENT: ['CONVERTED_TO_SALE', 'IN_PROGRESS', 'CLOSED', 'CANCELLED'],
  CONVERTED_TO_SALE: [],
  CLOSED: ['IN_PROGRESS'],
  CANCELLED: ['IN_PROGRESS'],
};

/**
 * Status changes offered on the inquiry page. Left out on purpose: ASSIGNED (set by assigning someone),
 * PRICE_CONFIRMED (set by adding a price option) and CONVERTED_TO_SALE (set by "Convert to sale").
 * Reopening a closed or cancelled inquiry is for managers only (SRS table 3.2a).
 */
export function manualInquiryTargets(from: InquiryStatus, role: Role | undefined): InquiryStatus[] {
  if ((from === 'CLOSED' || from === 'CANCELLED') && role !== 'MANAGER') return [];
  return INQUIRY_TRANSITIONS[from].filter((s) => s !== 'ASSIGNED' && s !== 'PRICE_CONFIRMED' && s !== 'CONVERTED_TO_SALE');
}

/** How a status change is offered: once the options are sent, closing means the customer declined (table 3.2a). */
export const inquiryTargetLabel = (from: InquiryStatus, to: InquiryStatus) => (from === 'RESPONSE_SENT' && to === 'CLOSED' ? 'Customer declined (close)' : INQUIRY_STATUS[to].label);

export const isInquiryOpen = (s: InquiryStatus) => s !== 'CONVERTED_TO_SALE' && s !== 'CLOSED' && s !== 'CANCELLED';

// ───────────────────────── Sales (ticket status) ─────────────────────────

export type TicketStatus = 'RESERVED' | 'PAYMENT_PENDING' | 'PAID' | 'TICKET_ISSUED' | 'TRAVEL_COMPLETED' | 'CANCELLED' | 'REFUNDED';

export const TICKET_STATUS: Record<TicketStatus, StatusMeta> = {
  RESERVED: { label: 'Reserved', color: 'blue' },
  PAYMENT_PENDING: { label: 'Payment pending', color: 'gold' },
  PAID: { label: 'Paid', color: 'green' },
  TICKET_ISSUED: { label: 'Ticket issued', color: 'cyan' },
  TRAVEL_COMPLETED: { label: 'Travel completed', color: 'default' },
  CANCELLED: { label: 'Cancelled', color: 'red' },
  REFUNDED: { label: 'Refunded', color: 'magenta' },
};

export const TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  RESERVED: ['PAYMENT_PENDING', 'PAID', 'CANCELLED'],
  PAYMENT_PENDING: ['PAID', 'CANCELLED'],
  PAID: ['TICKET_ISSUED', 'CANCELLED', 'REFUNDED'],
  TICKET_ISSUED: ['TRAVEL_COMPLETED', 'CANCELLED', 'REFUNDED'],
  TRAVEL_COMPLETED: ['REFUNDED'],
  CANCELLED: ['REFUNDED'],
  REFUNDED: [],
};

/** Why a reachable status still cannot be chosen by hand (the API requires evidence first). */
export const TICKET_EVIDENCE_REQUIRED: Partial<Record<TicketStatus, string>> = {
  PAID: 'A sale becomes Paid automatically once confirmed payments cover the amount due.',
  TICKET_ISSUED: 'Use “Issue tickets” to enter a ticket number for every passenger. The sale needs a PNR first.',
  REFUNDED: 'A sale becomes Refunded through refund payments recorded by finance.',
};

export interface SaleStatusChoice {
  status: TicketStatus;
  disabledReason?: string;
}

/** Every next status with, where it cannot be picked by hand, the reason why. */
export function saleStatusChoices(from: TicketStatus): SaleStatusChoice[] {
  return TICKET_TRANSITIONS[from].map((status) => ({ status, disabledReason: TICKET_EVIDENCE_REQUIRED[status] }));
}

export const isSaleClosed = (s: TicketStatus) => s === 'CANCELLED' || s === 'REFUNDED' || s === 'TRAVEL_COMPLETED';

// ───────────────────────── Payments ─────────────────────────

export type PaymentStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED' | 'REFUNDED';

export const PAYMENT_STATUS: Record<PaymentStatus, StatusMeta> = {
  PENDING: { label: 'Awaiting confirmation', color: 'gold' },
  CONFIRMED: { label: 'Confirmed', color: 'green' },
  FAILED: { label: 'Failed', color: 'red' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
  REFUNDED: { label: 'Refunded', color: 'magenta' },
};

export const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  PENDING: ['CONFIRMED', 'FAILED', 'CANCELLED'],
  CONFIRMED: ['REFUNDED'],
  FAILED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
  MOBILE_MONEY: 'Mobile money',
  CARD: 'Card',
  OTHER: 'Other',
};

// ───────────────────────── Support cases ─────────────────────────

export type CaseStatus = 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'WAITING_FOR_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type CasePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export const CASE_STATUS: Record<CaseStatus, StatusMeta> = {
  OPEN: { label: 'New', color: 'blue' },
  ASSIGNED: { label: 'Assigned', color: 'geekblue' },
  IN_PROGRESS: { label: 'In progress', color: 'gold' },
  WAITING_FOR_CUSTOMER: { label: 'Waiting for customer', color: 'purple' },
  RESOLVED: { label: 'Resolved', color: 'green' },
  CLOSED: { label: 'Closed', color: 'default' },
};

export const CASE_PRIORITY: Record<CasePriority, StatusMeta> = {
  LOW: { label: 'Low', color: 'default' },
  MEDIUM: { label: 'Normal', color: 'blue' },
  HIGH: { label: 'High', color: 'orange' },
  URGENT: { label: 'Urgent', color: 'red' },
};

export const CASE_TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'],
  WAITING_FOR_CUSTOMER: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: ['IN_PROGRESS'],
};

/** Closing a case and reopening a closed one are for managers and administrators (SUP-03). */
export function caseStatusTargets(from: CaseStatus, role: Role | undefined): CaseStatus[] {
  if (isManagerial(role)) return CASE_TRANSITIONS[from];
  return from === 'CLOSED' ? [] : CASE_TRANSITIONS[from].filter((s) => s !== 'CLOSED');
}

/** A case must have an owner before it can move to these statuses. */
export const CASE_OWNER_REQUIRED: readonly CaseStatus[] = ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED'];

export const isCaseFinished = (s: CaseStatus) => s === 'RESOLVED' || s === 'CLOSED';

/** Shared by inquiries and support cases. */
export const CHANNELS = ['walk-in', 'phone', 'telegram', 'email', 'other'] as const;
/** Inquiries can also come from the website form (CR-001). */
export const INQUIRY_CHANNELS = ['walk-in', 'phone', 'telegram', 'email', 'website', 'other'] as const;
export const CHANNEL_LABEL: Record<(typeof INQUIRY_CHANNELS)[number], string> = {
  'walk-in': 'Walk-in',
  phone: 'Phone',
  telegram: 'Telegram',
  email: 'E-mail',
  website: 'Website',
  other: 'Other',
};

/** "SOME_VALUE" → "Some value", for enums without a curated label. */
export const humanize = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
