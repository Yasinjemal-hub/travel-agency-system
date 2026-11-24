import { UserNotificationType as T } from '@prisma/client';

/** Pure helpers for notification content and retry policy (no I/O, unit-tested). */

export const MAX_ATTEMPTS = 5;
/** A PROCESSING row older than this is considered abandoned (worker crashed) and may be claimed again. */
export const STUCK_SENDING_MS = 10 * 60_000;
/** A QUEUED row that no worker has picked up for this long (queue restarted / job lost) is handed to the queue again. */
export const STUCK_QUEUED_MS = 5 * 60_000;

/** Event categories a user can switch on or off as a group (each expands to its notification types). */
export const NOTIFICATION_CATEGORIES = {
  CUSTOMERS: [T.NEW_CUSTOMER],
  INQUIRIES: [T.NEW_INQUIRY, T.INQUIRY_ASSIGNED, T.INQUIRY_FOLLOW_UP, T.INQUIRY_CONVERTED],
  SALES: [T.NEW_SALE],
  PAYMENTS: [T.PAYMENT_RECEIVED, T.PAYMENT_CONFIRMED, T.REFUND_ISSUED, T.PAYMENT_OVERDUE],
  SUPPORT: [T.SUPPORT_CASE_CREATED, T.SUPPORT_CASE_ASSIGNED, T.SUPPORT_CASE_UPDATED, T.SUPPORT_CASE_RESOLVED],
  SYSTEM: [T.CUSTOMER_MESSAGE_FAILED],
} as const satisfies Record<string, readonly T[]>;
export type NotificationCategory = keyof typeof NOTIFICATION_CATEGORIES;
export const categoryTypes = (c: NotificationCategory): readonly T[] => NOTIFICATION_CATEGORIES[c];

/**
 * Operational / transactional messages staff must not be able to silence in the app (business policy: an overdue
 * payment or a failed customer message must always be visible). External copies stay opt-in. Nothing here is marketing:
 * staff notifications carry no promotional content, so no marketing consent is involved.
 */
export const ESSENTIAL_TYPES: readonly T[] = [T.PAYMENT_OVERDUE, T.CUSTOMER_MESSAGE_FAILED];

/** Exponential backoff after the n-th failed attempt: 2, 4, 8, 16 minutes. */
export const backoffMs = (attempts: number) => 2 ** Math.max(1, attempts) * 60_000;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A phone-like run: 9+ digits grouped by spaces, dashes or parentheses (an optional leading "(" or "+").
// Not preceded by a letter/digit/dash, so references such as SAL-2026-00012 are left alone; "." is not a separator,
// so amounts such as 15000.50 are left alone too. Shorter numbers (dates, ids, amounts) are never touched.
const PHONE_RE = /(?<![\w-])\(?\+?\d(?:[\s()-]{0,2}\d){8,}/g;

/**
 * Notifications are shown on screens and may travel over Telegram / e-mail, so personal contact data must not be
 * copied into them: e-mail addresses and phone-like numbers are replaced. Callers should refer to a customer by id.
 */
export function scrubPersonalData(text: string): string {
  return text.replace(EMAIL_RE, '[email]').replace(PHONE_RE, '[phone]').replace(/\s+/g, ' ').trim();
}

export const truncate = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
