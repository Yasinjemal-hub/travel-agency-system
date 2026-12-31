import { UserNotificationType, UserRole } from '@prisma/client';
import { PublishInput } from '../notifications/notifications.service';
import {
  CustomerMessageFailedPayload,
  EVENT,
  InquiryPayload,
  PaymentOverduePayload,
  PaymentPayload,
  StoredEvent,
  SaleCreatedPayload,
  SupportCasePayload,
  SupportCaseResponsePayload,
  SupportCaseStatusChangedPayload,
  SupportCaseSlaBreachedPayload,
  SupportCaseUnassignedPayload,
} from './event-types';

/**
 * Who is told about which business event, and what they are told. Pure (no I/O), so it is unit-tested without a
 * database. The person who caused the event is never notified about their own action.
 *
 * Text uses references and amounts only; NotificationsService also scrubs e-mail addresses and phone numbers.
 */
type Rule = (e: StoredEvent<any>) => PublishInput[];

const ids = (...values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => !!v))];
const exclude = (e: StoredEvent<any>) => (e.actorId ? [e.actorId] : []);

const RULES: Record<string, Rule> = {
  [EVENT.CUSTOMER_CREATED]: (e: StoredEvent<'customer.created'>) => [
    {
      type: UserNotificationType.NEW_CUSTOMER,
      title: 'New customer registered',
      message: 'A new customer was registered. Open the customer record for details.',
      eventKey: e.dedupeKey,
      roles: [UserRole.MANAGER],
      excludeUserIds: exclude(e),
      customerId: e.payload.customerId,
      relatedType: 'customers',
      relatedId: e.payload.customerId,
    },
  ],

  [EVENT.TELEGRAM_CONTACT_CREATED]: (e: StoredEvent<'telegram_contact.created'>) => [
    {
      type: UserNotificationType.NEW_CUSTOMER,
      title: 'New Telegram contact',
      message: 'Somebody without a customer profile wrote to the Telegram bot. Open Telegram contacts to see who it is.',
      eventKey: e.dedupeKey,
      roles: [UserRole.ADMIN, UserRole.MANAGER],
      relatedType: 'telegram_contacts',
      relatedId: e.payload.contactId,
    },
  ],

  [EVENT.INQUIRY_CREATED]: (e: StoredEvent<'inquiry.created'>) => {
    const p: InquiryPayload = e.payload;
    return [
      {
        type: UserNotificationType.NEW_INQUIRY,
        title: `New inquiry ${p.reference}`,
        message: `${p.reference}: ${p.origin} to ${p.destination}`,
        eventKey: e.dedupeKey,
        // the owner if one was chosen, otherwise managers (who can assign it)
        ...(p.assignedTo ? { userIds: [p.assignedTo] } : { roles: [UserRole.MANAGER] }),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'inquiries',
        relatedId: p.inquiryId,
      },
    ];
  },

  [EVENT.INQUIRY_ASSIGNED]: (e: StoredEvent<'inquiry.assigned'>) => {
    const p: InquiryPayload = e.payload;
    return [
      {
        type: UserNotificationType.INQUIRY_ASSIGNED,
        title: `Inquiry assigned to you: ${p.reference}`,
        message: `${p.reference}: ${p.origin} to ${p.destination}`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'inquiries',
        relatedId: p.inquiryId,
      },
    ];
  },

  [EVENT.INQUIRY_FOLLOW_UP_SCHEDULED]: (e: StoredEvent<'inquiry.follow_up_scheduled'>) => {
    const p: InquiryPayload = e.payload;
    return [
      {
        type: UserNotificationType.INQUIRY_FOLLOW_UP,
        title: `Follow-up scheduled: ${p.reference}`,
        message: `${p.reference}: follow-up set for ${p.nextFollowUpAt ?? 'a later time'}`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'inquiries',
        relatedId: p.inquiryId,
      },
    ];
  },

  [EVENT.INQUIRY_FOLLOW_UP_DUE]: (e: StoredEvent<'inquiry.follow_up_due'>) => {
    const p: InquiryPayload = e.payload;
    return [
      {
        type: UserNotificationType.INQUIRY_FOLLOW_UP,
        title: `Follow-up due: ${p.reference}`,
        message: `${p.reference} (${p.origin} to ${p.destination}) is due for a follow-up with the customer.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo),
        customerId: p.customerId,
        relatedType: 'inquiries',
        relatedId: p.inquiryId,
      },
    ];
  },

  [EVENT.INQUIRY_OVERDUE]: (e: StoredEvent<'inquiry.overdue'>) => {
    const p = e.payload as InquiryPayload;
    return [
      {
        type: UserNotificationType.INQUIRY_FOLLOW_UP,
        title: `Inquiry overdue: ${p.reference}`,
        message: `${p.reference} (${p.origin} to ${p.destination}) has passed its response deadline or follow-up time.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo),
        roles: [UserRole.MANAGER],
        customerId: p.customerId,
        relatedType: 'inquiries',
        relatedId: p.inquiryId,
      },
    ];
  },

  [EVENT.PAYMENT_REMINDER_UPCOMING]: (e: StoredEvent<'payment.reminder_upcoming'>) => {
    const p = e.payload as PaymentOverduePayload;
    return [
      {
        type: UserNotificationType.PAYMENT_OVERDUE,
        title: `Upcoming payment due: ${p.saleReference}`,
        message: `${p.saleReference}: ${p.outstanding} ${p.currency} is due on ${p.dueDate}.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.salesAgentId),
        roles: [UserRole.FINANCE_OFFICER],
        customerId: p.customerId,
        relatedType: 'sales',
        relatedId: p.saleId,
      },
    ];
  },

  [EVENT.PAYMENT_OVERDUE]: (e: StoredEvent<'payment.overdue'>) => {
    const p: PaymentOverduePayload = e.payload;
    return [
      {
        type: UserNotificationType.PAYMENT_OVERDUE,
        title: `Payment overdue: ${p.saleReference}`,
        message: `${p.saleReference}: ${p.outstanding} ${p.currency} was due on ${p.dueDate}. Reminder ${p.sequence} of 3 is due to the customer; see the sale for its delivery status.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.salesAgentId),
        roles: [UserRole.FINANCE_OFFICER],
        customerId: p.customerId,
        relatedType: 'sales',
        relatedId: p.saleId,
      },
    ];
  },

  // Customer-only message (TG-06): staff do not need an inbox entry for every automatic reminder.
  [EVENT.SALE_DEPARTURE_REMINDER]: () => [],
  // the issuance itself is audited and visible on the sale; only the customer is messaged (TG-05)
  [EVENT.SALE_TICKETS_ISSUED]: () => [],

  // Customer-only: the owner already sees the inquiry as overdue in the list (INQ-08); a failed send is reported via CUSTOMER_MESSAGE_FAILED.
  [EVENT.INQUIRY_CUSTOMER_FOLLOW_UP]: () => [],

  [EVENT.CUSTOMER_MESSAGE_FAILED]: (e: StoredEvent<'customer_message.failed'>) => {
    const p: CustomerMessageFailedPayload = e.payload;
    return [
      {
        type: UserNotificationType.CUSTOMER_MESSAGE_FAILED,
        title: 'A message to a customer could not be delivered',
        message: `A ${p.messageType} message was not delivered (${p.failureKind}). Contact the customer another way.`,
        eventKey: e.dedupeKey,
        // whoever caused it, or managers when it was automatic
        ...(p.createdBy ? { userIds: [p.createdBy] } : { roles: [UserRole.MANAGER] }),
        customerId: p.customerId,
        relatedType: p.relatedType ?? undefined,
        relatedId: p.relatedId ?? undefined,
      },
    ];
  },

  [EVENT.SALE_CREATED]: (e: StoredEvent<'sale.created'>) => {
    const p: SaleCreatedPayload = e.payload;
    return [
      {
        type: UserNotificationType.NEW_SALE,
        title: `New sale ${p.saleReference}`,
        message: `Sale ${p.saleReference} was created for you: ${p.amountDue} ${p.currency} due.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.salesAgentId),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'sales',
        relatedId: p.saleId,
      },
    ];
  },

  [EVENT.PAYMENT_RECORDED]: (e: StoredEvent<'payment.recorded'>) => {
    const p: PaymentPayload = e.payload;
    return [
      {
        type: UserNotificationType.PAYMENT_RECEIVED,
        title: `Payment awaiting confirmation: ${p.paymentReference}`,
        message: `${p.paymentReference}: ${p.amount} ${p.currency} (${p.method}) was recorded for sale ${p.saleReference}. Please verify and confirm it.`,
        eventKey: e.dedupeKey,
        roles: [UserRole.FINANCE_OFFICER],
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'payments',
        relatedId: p.paymentId,
      },
    ];
  },

  [EVENT.PAYMENT_CONFIRMED]: (e: StoredEvent<'payment.confirmed'>) => {
    const p: PaymentPayload = e.payload;
    return [
      {
        type: UserNotificationType.PAYMENT_CONFIRMED,
        title: `Payment confirmed: ${p.paymentReference}`,
        message: `${p.paymentReference}: ${p.amount} ${p.currency} for sale ${p.saleReference} was confirmed.`,
        eventKey: e.dedupeKey,
        // the sale's agent and whoever recorded the payment
        userIds: ids(p.salesAgentId, p.receivedBy),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'payments',
        relatedId: p.paymentId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_CREATED]: (e: StoredEvent<'support_case.created'>) => {
    const p: SupportCasePayload = e.payload;
    const isHighPriority = p.priority === 'URGENT' || p.priority === 'HIGH';
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_CREATED,
        title: `${isHighPriority ? '[HIGH PRIORITY] ' : ''}New support case ${p.caseNumber}`,
        message: `${p.caseNumber} (${p.priority}): ${p.subject}`,
        eventKey: e.dedupeKey,
        // an owner already chosen is told; otherwise the people who can pick it up are
        ...(p.assignedTo ? { userIds: [p.assignedTo] } : { roles: [UserRole.SUPPORT_AGENT, UserRole.MANAGER] }),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_ASSIGNED]: (e: StoredEvent<'support_case.assigned'>) => {
    const p: SupportCasePayload = e.payload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_ASSIGNED,
        title: `Support case assigned to you: ${p.caseNumber}`,
        message: `${p.caseNumber} (${p.priority}): ${p.subject}`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_RESOLVED]: (e: StoredEvent<'support_case.resolved'>) => {
    const p: SupportCasePayload = e.payload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_RESOLVED,
        title: `Support case resolved: ${p.caseNumber}`,
        message: `${p.caseNumber} was resolved: ${p.subject}`,
        eventKey: e.dedupeKey,
        // whoever opened it (usually a sales agent) is told the outcome
        userIds: ids(p.createdBy),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_RESPONSE_ADDED]: (e: StoredEvent<'support_case.response_added'>) => {
    const p = e.payload as SupportCaseResponsePayload;
    if (p.isCustomerReply) {
      return [
        {
          type: UserNotificationType.SUPPORT_CASE_UPDATED,
          title: `Customer response: ${p.caseNumber}`,
          message: `${p.caseNumber}: Customer replied to the case.`,
          eventKey: e.dedupeKey,
          ...(p.assignedTo ? { userIds: [p.assignedTo] } : { roles: [UserRole.SUPPORT_AGENT, UserRole.MANAGER] }),
          customerId: p.customerId,
          relatedType: 'support_cases',
          relatedId: p.caseId,
        },
      ];
    }
    return [];
  },

  [EVENT.SUPPORT_CASE_STATUS_CHANGED]: (e: StoredEvent<'support_case.status_changed'>) => {
    const p = e.payload as SupportCaseStatusChangedPayload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_UPDATED,
        title: `Support case status: ${p.caseNumber}`,
        message: `${p.caseNumber} status changed from ${p.previousStatus} to ${p.newStatus}.`,
        eventKey: e.dedupeKey,
        userIds: ids(p.assignedTo, p.createdBy),
        excludeUserIds: exclude(e),
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  // Only the customer is told: staff made the change themselves.
  [EVENT.SALE_CANCELLED]: () => [],
  [EVENT.SALE_RESCHEDULED]: () => [],
  [EVENT.PAYMENT_REFUNDED]: () => [],

  // SUP-05: the target is told in the portal, whoever escalated (or the scheduler)
  [EVENT.SUPPORT_CASE_ESCALATED]: (e: StoredEvent<'support_case.escalated'>) => {
    const p = e.payload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_UPDATED,
        title: `Case escalated to you: ${p.caseNumber}`,
        message: `${p.caseNumber} (${p.priority}) ${p.automatic ? 'was not resolved in time and' : ''} needs your attention`.replace(/\s+/g, ' '),
        eventKey: e.dedupeKey,
        userIds: [p.escalatedTo],
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_SLA_BREACHED]: (e: StoredEvent<'support_case.sla_breached'>) => {
    const p = e.payload as SupportCaseSlaBreachedPayload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_UPDATED,
        title: `[SLA BREACH] Support case ${p.caseNumber} (${p.priority})`,
        message: `${p.caseNumber} exceeded response SLA (${p.elapsedHours.toFixed(1)}h elapsed vs ${p.slaLimitHours}h threshold).`,
        eventKey: e.dedupeKey,
        ...(p.assignedTo ? { userIds: [p.assignedTo] } : {}),
        roles: [UserRole.MANAGER],
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },

  [EVENT.SUPPORT_CASE_UNASSIGNED]: (e: StoredEvent<'support_case.unassigned_alert'>) => {
    const p = e.payload as SupportCaseUnassignedPayload;
    return [
      {
        type: UserNotificationType.SUPPORT_CASE_UPDATED,
        title: `[UNASSIGNED] Support case ${p.caseNumber}`,
        message: `${p.caseNumber} (${p.priority}) has remained unassigned for ${p.unassignedMinutes} minutes.`,
        eventKey: e.dedupeKey,
        roles: [UserRole.SUPPORT_AGENT, UserRole.MANAGER],
        customerId: p.customerId,
        relatedType: 'support_cases',
        relatedId: p.caseId,
      },
    ];
  },
};

export const KNOWN_EVENT_TYPES = Object.keys(RULES);

/** The notifications an event produces. Throws for a type nobody handles, so it surfaces as FAILED instead of vanishing. */
export function notificationsFor(event: StoredEvent): PublishInput[] {
  const rule = RULES[event.type];
  if (!rule) throw new Error(`No notification rule for event type "${event.type}"`);
  return rule(event);
}
