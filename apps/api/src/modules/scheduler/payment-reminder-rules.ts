import { TicketStatus } from '@prisma/client';
import { CLOSED_SALE_STATUSES } from '../sales/sale-status-machine';

/**
 * Approved cadence: reminders go out 1, 4 and 7 days after the due date, at most 3 per overdue sale.
 * All dates are calendar days in the agency's time zone (Africa/Addis_Ababa), as `yyyy-mm-dd` strings, so the
 * rules never depend on the server's own time zone.
 */
export const REMINDER_OFFSETS_DAYS = [1, 4, 7] as const;
export const MAX_REMINDERS = REMINDER_OFFSETS_DAYS.length;

/** Adds days to a yyyy-mm-dd date (UTC arithmetic on a date-only value: no DST, no time zone surprises). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface ReminderInput {
  /** The sale's payment due date, or null when none was set. */
  dueDate: string | null;
  /** Today in the agency time zone. */
  today: string;
  /** How many reminders already exist for this sale (sent or queued). */
  existingCount: number;
  /** The (agency time zone) day the latest existing reminder was created, if any. */
  lastSentOn: string | null;
  ticketStatus: TicketStatus;
  /** What is still owed from CONFIRMED payments only. */
  outstanding: number;
  /** Money in payments that are recorded but not yet confirmed. */
  pending: number;
}

export type ReminderDecision =
  | { action: 'send'; sequence: number; remindOn: string }
  | { action: 'wait'; reason: ReminderStopReason }
  | { action: 'stop'; reason: ReminderStopReason };

export type ReminderStopReason =
  | 'NO_DUE_DATE'
  | 'MAX_REACHED'
  | 'CLOSED_SALE'
  | 'SETTLED'
  | 'NOT_DUE_YET'
  | 'PAYMENT_AWAITING_CONFIRMATION'
  | 'ALREADY_REMINDED_TODAY';

/**
 * Decides what the scheduler does for one sale right now.
 *   stop  = nothing will ever be sent again for this sale (cancelled / refunded, settled, all 3 sent, no due date)
 *   wait  = not now, look again later (not due yet, a payment is awaiting confirmation, already reminded today)
 *   send  = the next reminder in the sequence is due
 *
 * One reminder per run: if the system was down for days, the missed reminders are not sent in a burst; the next one
 * goes out, then the following one a later day.
 */
export function evaluateReminder(i: ReminderInput): ReminderDecision {
  if (!i.dueDate) return { action: 'stop', reason: 'NO_DUE_DATE' };
  if (CLOSED_SALE_STATUSES.includes(i.ticketStatus)) return { action: 'stop', reason: 'CLOSED_SALE' };
  if (i.outstanding <= 0) return { action: 'stop', reason: 'SETTLED' };
  if (i.existingCount >= MAX_REMINDERS) return { action: 'stop', reason: 'MAX_REACHED' };

  const sequence = i.existingCount + 1;
  const remindOn = addDays(i.dueDate, REMINDER_OFFSETS_DAYS[sequence - 1]);
  if (i.today < remindOn) return { action: 'wait', reason: 'NOT_DUE_YET' };
  if (i.lastSentOn && i.lastSentOn >= i.today) return { action: 'wait', reason: 'ALREADY_REMINDED_TODAY' };
  // The customer says they paid and finance has not confirmed yet: never chase them for money already on its way.
  if (i.pending > 0) return { action: 'wait', reason: 'PAYMENT_AWAITING_CONFIRMATION' };
  return { action: 'send', sequence, remindOn };
}

/** The sending window in the agency time zone: customers are not messaged at night. */
export function withinSendingWindow(now: Date, fromHour = 8, toHour = 19): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Addis_Ababa' }).format(now));
  return hour >= fromHour && hour < toHour;
}
