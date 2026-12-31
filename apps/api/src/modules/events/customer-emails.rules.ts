import { customerPortalEnabled } from '../customer-portal/portal-config';
import { NotificationType } from '@prisma/client';
import type { EmailTemplateKey } from '../integrations/email/email-templates';
import { bookingUpdateFor, customerMessagesFor, departureReminderKey, reminderKey, upcomingReminderKey } from './customer-messages.rules';
import {
  CustomerCreatedPayload,
  DepartureReminderPayload,
  EVENT,
  InquiryPayload,
  PaymentOverduePayload,
  PaymentPayload,
  SaleCreatedPayload,
  StoredEvent,
  SupportCasePayload,
  SupportCaseResponsePayload,
  SupportCaseStatusChangedPayload,
  TicketsIssuedPayload,
} from './event-types';

/**
 * Which business events send an E-MAIL to the customer, and with which template. The data holds display facts only
 * (references, amounts, dates): never contact details, passport numbers, payment instrument details or internal notes.
 * The customer's name and the portal link are added when the message is queued.
 */
export interface CustomerEmailDraft {
  customerId: string;
  type: NotificationType;
  template: EmailTemplateKey;
  data: Record<string, unknown>;
  /** Unique per message: queueing the same e-mail twice is dropped by the database. */
  idempotencyKey: string;
  /** Where the "open the portal" button goes. */
  link?: 'login' | 'trips';
  relatedType: string;
  relatedId: string;
  createdBy: string | null;
}

const key = (k: string) => `email:${k}`.slice(0, 250);

/** The inquiry has had no answer yet, so the follow-up must not talk about options "we shared". */
export const UNANSWERED_FOLLOW_UP_MESSAGE =
  'Thank you for your patience. We have received your enquiry and our team is still working on it.\n' +
  'If your travel plans have changed, or you would like to add any details (dates, budget, preferred airline), please contact us and we will take it into account.';

export function customerEmailsFor(event: StoredEvent): CustomerEmailDraft[] {
  switch (event.type) {
    case EVENT.CUSTOMER_CREATED: {
      const p = event.payload as CustomerCreatedPayload;
      return [{ customerId: p.customerId, type: NotificationType.WELCOME, template: 'welcome', data: {}, link: 'login', idempotencyKey: key(event.dedupeKey), relatedType: 'customers', relatedId: p.customerId, createdBy: p.createdBy }];
    }
    case EVENT.INQUIRY_CREATED: {
      const p = event.payload as InquiryPayload;
      return [{ customerId: p.customerId, type: NotificationType.INQUIRY_CONFIRMATION, template: 'inquiry_confirmation', data: { reference: p.reference, origin: p.origin, destination: p.destination }, idempotencyKey: key(event.dedupeKey), relatedType: 'inquiries', relatedId: p.inquiryId, createdBy: p.createdBy }];
    }
    case EVENT.INQUIRY_CUSTOMER_FOLLOW_UP: {
      const p = event.payload as InquiryPayload;
      return [{ customerId: p.customerId, type: NotificationType.INQUIRY_FOLLOW_UP, template: 'inquiry_follow_up', data: { reference: p.reference, message: UNANSWERED_FOLLOW_UP_MESSAGE }, idempotencyKey: key(event.dedupeKey), relatedType: 'inquiries', relatedId: p.inquiryId, createdBy: null }];
    }
    case EVENT.SALE_CREATED: {
      const p = event.payload as SaleCreatedPayload;
      return [{ customerId: p.customerId, type: NotificationType.SALE_CONFIRMATION, template: 'sale_confirmation', data: { reference: p.saleReference, amount: p.amountDue, currency: p.currency }, link: 'trips', idempotencyKey: key(event.dedupeKey), relatedType: 'sales', relatedId: p.saleId, createdBy: event.actorId }];
    }
    case EVENT.PAYMENT_CONFIRMED: {
      const p = event.payload as PaymentPayload;
      return [{ customerId: p.customerId, type: NotificationType.PAYMENT_RECEIPT, template: 'payment_confirmation', data: { paymentReference: p.paymentReference, saleReference: p.saleReference, amount: p.amount, currency: p.currency }, idempotencyKey: key(`customer:${event.dedupeKey}`), relatedType: 'payments', relatedId: p.paymentId, createdBy: event.actorId }];
    }
    case EVENT.SALE_CANCELLED:
    case EVENT.SALE_RESCHEDULED:
    case EVENT.PAYMENT_REFUNDED: {
      const { customerId, title, message, relatedType, relatedId } = bookingUpdateFor(event)!;
      return [{ customerId, type: NotificationType.BOOKING_UPDATE, template: 'notice', data: { title, message }, link: 'trips', idempotencyKey: key(event.dedupeKey), relatedType, relatedId, createdBy: event.actorId }];
    }
    case EVENT.SALE_TICKETS_ISSUED: {
      // The same facts as the Telegram thank-you, for a customer who has only an e-mail address.
      const p = event.payload as TicketsIssuedPayload;
      const [m] = customerMessagesFor(event);
      const message = m.body.split('\n\n').slice(0, -1).join('\n'); // without the signature: the e-mail has its own
      return [{ customerId: p.customerId, type: NotificationType.THANK_YOU, template: 'notice', data: { title: `Tickets issued for booking ${p.saleReference}`, message }, link: 'trips', idempotencyKey: key(m.idempotencyKey), relatedType: 'sales', relatedId: p.saleId, createdBy: event.actorId }];
    }
    case EVENT.PAYMENT_REMINDER_UPCOMING: {
      const p = event.payload as PaymentOverduePayload;
      return [{ customerId: p.customerId, type: NotificationType.PAYMENT_REMINDER, template: 'payment_reminder', data: { saleReference: p.saleReference, outstanding: p.outstanding, currency: p.currency, dueDate: p.dueDate, isUpcoming: true }, idempotencyKey: key(upcomingReminderKey(p.saleId, p.dueDate)), relatedType: 'sales', relatedId: p.saleId, createdBy: null }];
    }
    case EVENT.PAYMENT_OVERDUE: {
      const p = event.payload as PaymentOverduePayload;
      return [{ customerId: p.customerId, type: NotificationType.PAYMENT_REMINDER, template: 'payment_reminder', data: { saleReference: p.saleReference, outstanding: p.outstanding, currency: p.currency, dueDate: p.dueDate }, idempotencyKey: key(reminderKey(p.saleId, p.sequence)), relatedType: 'sales', relatedId: p.saleId, createdBy: null }];
    }
    case EVENT.SALE_DEPARTURE_REMINDER: {
      const p = event.payload as DepartureReminderPayload;
      const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Addis_Ababa' }).format(new Date(p.departAt));
      return [
        {
          customerId: p.customerId,
          type: NotificationType.PRE_DEPARTURE_REMINDER,
          template: 'notice',
          data: { title: `Travel reminder: ${p.route}`, message: `Your flight ${p.route} for booking ${p.saleReference} departs on ${when} (Addis Ababa time).\nPlease arrive at the airport in good time with your passport and ticket.` },
          link: 'trips',
          idempotencyKey: key(departureReminderKey(p.saleId, p.hoursBefore, new Date(p.departAt).getTime())),
          relatedType: 'sales',
          relatedId: p.saleId,
          createdBy: null,
        },
      ];
    }
    case EVENT.SUPPORT_CASE_CREATED: {
      const p = event.payload as SupportCasePayload;
      // Case number only, never the subject: a case opened by staff may carry an internal subject.
      return [{ customerId: p.customerId, type: NotificationType.SUPPORT_CONFIRMATION, template: 'support_confirmation', data: { caseNumber: p.caseNumber }, idempotencyKey: key(event.dedupeKey), relatedType: 'support_cases', relatedId: p.caseId, createdBy: p.createdBy }];
    }
    case EVENT.SUPPORT_CASE_RESPONSE_ADDED: {
      const p = event.payload as SupportCaseResponsePayload;
      if (p.isCustomerReply) return [];
      return [
        {
          customerId: p.customerId,
          type: NotificationType.SUPPORT_RESPONSE,
          template: 'support_update',
          data: { caseNumber: p.caseNumber, update: p.response },
          idempotencyKey: key(`support_response:${p.commentId}`),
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
            template: 'support_update',
            data: {
              caseNumber: p.caseNumber,
              update: `Your support request is waiting for your input. ${p.reason ? `Details: ${p.reason}` : customerPortalEnabled() ? 'Please sign in to your customer portal or reply to this message.' : 'Please contact us with the details.'}`,
            },
            idempotencyKey: key(`customer:${event.dedupeKey}`),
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
      return [{ customerId: p.customerId, type: NotificationType.SUPPORT_RESPONSE, template: 'support_update', data: { caseNumber: p.caseNumber, update: 'Your support request has been resolved. If the problem continues, please contact us and we will reopen it.' }, idempotencyKey: key(`customer:${event.dedupeKey}`), relatedType: 'support_cases', relatedId: p.caseId, createdBy: event.actorId }];
    }
    default:
      return [];
  }
}
