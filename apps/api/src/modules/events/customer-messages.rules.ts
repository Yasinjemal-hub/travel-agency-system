import { AGENCY_NAME } from '../integrations/telegram/telegram-templates';
import { paymentButtons, resolvedButtons } from '../integrations/telegram/booking-buttons';
import { MessageButton } from '../integrations/common/delivery-provider';
import { NotificationType } from '@prisma/client';
import {
  DepartureReminderPayload,
  EVENT,
  PaymentOverduePayload,
  PaymentPayload,
  PaymentRefundedPayload,
  SaleCancelledPayload,
  SaleRescheduledPayload,
  StoredEvent,
  SupportCasePayload,
  SupportCaseResponsePayload,
  SupportCaseStatusChangedPayload,
  TicketsIssuedPayload,
} from './event-types';

/**
 * Which business events send a message to the CUSTOMER (the approved set), and the exact text. Plain text on purpose:
 * nothing is interpolated into markup, so a customer name or reference can never inject formatting or links.
 * Only references, amounts and dates appear; never internal notes, case descriptions or resolutions.
 *
 * Options sent to the customer are queued by the inquiry itself (see InquiriesService.sendOptions); the delivery
 * layer treats them like every other customer message.
 */
export const AGENCY_SIGNATURE = AGENCY_NAME;

export interface CustomerMessageDraft {
  customerId: string;
  type: NotificationType;
  body: string;
  /** Unique per message: a second attempt to enqueue the same message is dropped by the database. */
  idempotencyKey: string;
  relatedType: string;
  relatedId: string;
  createdBy: string | null;
  /**
   * TPL-01..05: values for the active template of this type. When given, and an active template exists, the message is
   * rendered from it (customer_name, agency_name and agency_phone are added at queue time); otherwise `body` (plain text)
   * is sent as it is.
   */
  templateData?: Record<string, string>;
  /** Telegram only, under the message. Departure reminders get theirs when they are sent (see CustomerDeliveryService). */
  buttons?: MessageButton[];
}

const TZ = 'Africa/Addis_Ababa';
const dateOf = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: TZ }).format(new Date(iso)) : '';
const timeOf = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: TZ }).format(new Date(iso)) : '';

const fmt = (amount: string, currency: string) => `${amount} ${currency}`;

/** SUPPORT_RESPONSE templates use {message}; {options} is the older name of the same text. */
const supportText = (caseNumber: string, message: string) => ({ case_number: caseNumber, message, options: message });

/** The notification key of reminder #n for a sale; the scheduler, the history and the delivery guard all derive it here. */
export const reminderKey = (saleId: string, sequence: number) => `payment-reminder:${saleId}:${sequence}`;
export const upcomingReminderKey = (saleId: string, dueDate: string) => `upcoming-payment:${saleId}:${dueDate}`;

/** The notification key of a pre-departure reminder; derived from the departure time so a changed flight gets a new one. */
export const departureReminderKey = (saleId: string, hoursBefore: number, departAtMs: number) =>
  `departure-reminder:${saleId}:${hoursBefore}:${departAtMs}`;

/**
 * What the customer is told when staff cancel a booking, change its flights or refund money: the same words on Telegram and
 * by e-mail. The reason staff typed stays inside the agency.
 */
export function bookingUpdateFor(event: StoredEvent): { customerId: string; reference: string; title: string; message: string; relatedType: string; relatedId: string } | null {
  switch (event.type) {
    case EVENT.SALE_CANCELLED: {
      const p = event.payload as SaleCancelledPayload;
      const message = `Your booking ${p.saleReference}${p.route ? ` (${p.route})` : ''} has been cancelled. If you did not expect this, please contact us.`;
      return { customerId: p.customerId, reference: p.saleReference, title: `Booking ${p.saleReference} cancelled`, message, relatedType: 'sales', relatedId: p.saleId };
    }
    case EVENT.SALE_RESCHEDULED: {
      const p = event.payload as SaleRescheduledPayload;
      const flights = p.flights.map((f) => `${f.origin}-${f.destination}, ${f.airline} ${f.flightNo}: departs ${dateOf(f.departAt)} at ${timeOf(f.departAt)}`);
      const message = `The flights of your booking ${p.saleReference} have changed. Your flights are now:\n${flights.join('\n')}\nTimes are Addis Ababa time. Please contact us if they do not suit you.`;
      return { customerId: p.customerId, reference: p.saleReference, title: `Flight change for booking ${p.saleReference}`, message, relatedType: 'sales', relatedId: p.saleId };
    }
    case EVENT.PAYMENT_REFUNDED: {
      const p = event.payload as PaymentRefundedPayload;
      const message = `A refund of ${fmt(p.amount, p.currency)} for booking ${p.saleReference} has been recorded (refund ${p.paymentReference}).`;
      return { customerId: p.customerId, reference: p.saleReference, title: `Refund for booking ${p.saleReference}`, message, relatedType: 'payments', relatedId: p.paymentId };
    }
    default:
      return null;
  }
}

export function customerMessagesFor(event: StoredEvent): CustomerMessageDraft[] {
  switch (event.type) {
    case EVENT.PAYMENT_CONFIRMED: {
      const p = event.payload as PaymentPayload;
      return [
        {
          customerId: p.customerId,
          // A receipt, not the thank-you: TG-05's thank-you is sent when the tickets are issued.
          type: NotificationType.PAYMENT_RECEIPT,
          body: `Payment received: ${fmt(p.amount, p.currency)} for booking ${p.saleReference} (payment ${p.paymentReference}). Thank you!\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: `customer:${event.dedupeKey}`,
          relatedType: 'payments',
          relatedId: p.paymentId,
          createdBy: event.actorId,
          templateData: { reference: p.saleReference, payment_reference: p.paymentReference, amount: fmt(p.amount, p.currency) },
        },
      ];
    }
    case EVENT.SALE_TICKETS_ISSUED: {
      const p = event.payload as TicketsIssuedPayload;
      const flight = [p.airline, p.flightNo].filter(Boolean).join(' ');
      const when = p.departAt ? ` on ${dateOf(p.departAt)} at ${timeOf(p.departAt)} (Addis Ababa time)` : '';
      return [
        {
          customerId: p.customerId,
          type: NotificationType.THANK_YOU,
          body:
            `Thank you for booking with us! Your ticket${p.tickets > 1 ? 's' : ''} for booking ${p.saleReference}` +
            `${p.route ? ` (${p.route}${flight ? `, ${flight}` : ''})` : ''}${when} ${p.tickets > 1 ? 'have' : 'has'} been issued.` +
            `${p.pnr ? `\nPNR: ${p.pnr}` : ''}\n\nWe wish you a pleasant journey.\n\n${AGENCY_SIGNATURE}`,
          // once per sale (SAL-07 / TG-05)
          idempotencyKey: `thank-you:${p.saleId}`,
          relatedType: 'sales',
          relatedId: p.saleId,
          createdBy: event.actorId,
          templateData: {
            reference: p.saleReference,
            pnr: p.pnr ?? '',
            route: p.route,
            airline: p.airline,
            flight_no: p.flightNo,
            departure_date: dateOf(p.departAt),
            departure_time: timeOf(p.departAt),
          },
        },
      ];
    }
    case EVENT.SALE_CANCELLED:
    case EVENT.SALE_RESCHEDULED:
    case EVENT.PAYMENT_REFUNDED: {
      const { customerId, reference, message, relatedType, relatedId } = bookingUpdateFor(event)!;
      return [
        {
          customerId,
          type: NotificationType.BOOKING_UPDATE,
          body: `${message}\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: `customer:${event.dedupeKey}`,
          relatedType,
          relatedId,
          createdBy: event.actorId,
          templateData: { reference, message },
        },
      ];
    }
    case EVENT.PAYMENT_REMINDER_UPCOMING: {
      const p = event.payload as PaymentOverduePayload;
      return [
        {
          customerId: p.customerId,
          type: NotificationType.PAYMENT_REMINDER,
          body:
            `Upcoming payment reminder: a balance of ${fmt(p.outstanding, p.currency)} for booking ${p.saleReference} ` +
            `is due on ${p.dueDate}. Please arrange your payment before the due date.\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: upcomingReminderKey(p.saleId, p.dueDate),
          buttons: paymentButtons(p.saleId),
          templateData: { reference: p.saleReference, amount: fmt(p.outstanding, p.currency), due_date: p.dueDate },
          relatedType: 'sales',
          relatedId: p.saleId,
          createdBy: null,
        },
      ];
    }
    case EVENT.PAYMENT_OVERDUE: {
      const p = event.payload as PaymentOverduePayload;
      return [
        {
          customerId: p.customerId,
          type: NotificationType.PAYMENT_REMINDER,
          body:
            `Reminder: a balance of ${fmt(p.outstanding, p.currency)} for booking ${p.saleReference} was due on ${p.dueDate}. ` +
            `Please complete your payment, or contact us if you have already paid.\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: reminderKey(p.saleId, p.sequence),
          buttons: paymentButtons(p.saleId),
          templateData: { reference: p.saleReference, amount: fmt(p.outstanding, p.currency), due_date: p.dueDate },
          relatedType: 'sales',
          relatedId: p.saleId,
          createdBy: null,
        },
      ];
    }
    case EVENT.SALE_DEPARTURE_REMINDER: {
      const p = event.payload as DepartureReminderPayload;
      const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Addis_Ababa' }).format(new Date(p.departAt));
      return [
        {
          customerId: p.customerId,
          type: NotificationType.PRE_DEPARTURE_REMINDER,
          body: `Travel reminder: your flight ${p.route} for booking ${p.saleReference} departs on ${when} (Addis Ababa time). Please arrive at the airport in good time with your passport and ticket.\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: departureReminderKey(p.saleId, p.hoursBefore, new Date(p.departAt).getTime()),
          relatedType: 'sales',
          relatedId: p.saleId,
          createdBy: null,
          templateData: {
            reference: p.saleReference,
            route: p.route,
            airline: p.airline ?? '',
            flight_no: p.flightNo ?? '',
            pnr: p.pnr ?? '',
            departure_date: dateOf(p.departAt),
            departure_time: timeOf(p.departAt),
          },
        },
      ];
    }
    case EVENT.SUPPORT_CASE_CREATED: {
      const p = event.payload as SupportCasePayload;
      return [
        {
          customerId: p.customerId,
          type: NotificationType.SUPPORT_CONFIRMATION,
          // Case number only, never the subject: a case opened by staff may carry an internal subject.
          body: `We have received your support request ${p.caseNumber}. Our support team will attend to your request shortly.\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: `tg:support_created:${p.caseId}`,
          relatedType: 'support_cases',
          relatedId: p.caseId,
          createdBy: p.createdBy,
          templateData: { case_number: p.caseNumber },
        },
      ];
    }
    case EVENT.SUPPORT_CASE_RESPONSE_ADDED: {
      const p = event.payload as SupportCaseResponsePayload;
      if (p.isCustomerReply) return [];
      return [
        {
          customerId: p.customerId,
          type: NotificationType.SUPPORT_RESPONSE,
          body: `Update on your support request ${p.caseNumber}:\n\n${p.response}\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: `tg:support_response:${p.commentId}`,
          relatedType: 'support_cases',
          relatedId: p.caseId,
          createdBy: p.authorId,
          templateData: supportText(p.caseNumber, p.response),
        },
      ];
    }
    case EVENT.SUPPORT_CASE_STATUS_CHANGED: {
      const p = event.payload as SupportCaseStatusChangedPayload;
      if (p.newStatus === 'WAITING_FOR_CUSTOMER') {
        return [
          {
            customerId: p.customerId,
            type: NotificationType.SUPPORT_RESPONSE,
            body: `Your support request ${p.caseNumber} is waiting for your input. ${p.reason ? `Details: ${p.reason}` : 'Please reply to this chat.'}\n\n${AGENCY_SIGNATURE}`,
            templateData: supportText(p.caseNumber, `Your support request ${p.caseNumber} is waiting for your input. ${p.reason ? `Details: ${p.reason}` : 'Please reply to this chat.'}`),
            // one per change: a case can wait for the customer several times, each time for something else
            idempotencyKey: `customer:${event.dedupeKey}`,
            relatedType: 'support_cases',
            relatedId: p.caseId,
            createdBy: null,
          },
        ];
      }
      return [];
    }
    case EVENT.SUPPORT_CASE_RESOLVED: {
      const p = event.payload as SupportCasePayload;
      return [
        {
          customerId: p.customerId,
          type: NotificationType.SUPPORT_RESPONSE,
          body: `Your support request ${p.caseNumber} has been resolved. If the problem continues, reply to this chat and we will reopen it.\n\n${AGENCY_SIGNATURE}`,
          templateData: supportText(p.caseNumber, `Your support request ${p.caseNumber} has been resolved. If the problem continues, reply to this chat and we will reopen it.`),
          buttons: resolvedButtons(p.caseId),
          idempotencyKey: `customer:${event.dedupeKey}`,
          relatedType: 'support_cases',
          relatedId: p.caseId,
          createdBy: event.actorId,
        },
      ];
    }
    default:
      return [];
  }
}
