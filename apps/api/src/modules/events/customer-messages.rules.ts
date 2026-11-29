import { AGENCY_NAME } from '../integrations/telegram/telegram-templates';
import { NotificationType } from '@prisma/client';
import {
  DepartureReminderPayload,
  EVENT,
  PaymentOverduePayload,
  PaymentPayload,
  StoredEvent,
  SupportCasePayload,
  SupportCaseResponsePayload,
  SupportCaseStatusChangedPayload,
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
}

const fmt = (amount: string, currency: string) => `${amount} ${currency}`;

/** The notification key of reminder #n for a sale; the scheduler, the history and the delivery guard all derive it here. */
export const reminderKey = (saleId: string, sequence: number) => `payment-reminder:${saleId}:${sequence}`;
export const upcomingReminderKey = (saleId: string, dueDate: string) => `upcoming-payment:${saleId}:${dueDate}`;

/** The notification key of a pre-departure reminder; derived from the departure time so a changed flight gets a new one. */
export const departureReminderKey = (saleId: string, hoursBefore: number, departAtMs: number) =>
  `departure-reminder:${saleId}:${hoursBefore}:${departAtMs}`;

export function customerMessagesFor(event: StoredEvent): CustomerMessageDraft[] {
  switch (event.type) {
    case EVENT.PAYMENT_CONFIRMED: {
      const p = event.payload as PaymentPayload;
      return [
        {
          customerId: p.customerId,
          type: NotificationType.THANK_YOU,
          body: `Payment received: ${fmt(p.amount, p.currency)} for booking ${p.saleReference} (payment ${p.paymentReference}). Thank you!\n\n${AGENCY_SIGNATURE}`,
          idempotencyKey: `customer:${event.dedupeKey}`,
          relatedType: 'payments',
          relatedId: p.paymentId,
          createdBy: event.actorId,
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
            idempotencyKey: `tg:support_status:${p.caseId}:${p.newStatus}`,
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
