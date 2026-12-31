/**
 * Domain events: facts that happened in a business module, recorded in the same transaction as the change.
 * Names follow `entity.action`, like the audit actions and the `payment.confirmed:<id>` notification keys.
 *
 * Payloads carry ids and display facts only (references, amounts). Never copy contact details, passport data
 * or internal notes into an event: payloads are stored, logged and may feed customer-facing messages.
 */
export const EVENT = {
  CUSTOMER_CREATED: 'customer.created',
  /** CR-002: somebody without a profile wrote to the bot for the first time. */
  TELEGRAM_CONTACT_CREATED: 'telegram_contact.created',
  INQUIRY_CREATED: 'inquiry.created',
  INQUIRY_ASSIGNED: 'inquiry.assigned',
  INQUIRY_FOLLOW_UP_SCHEDULED: 'inquiry.follow_up_scheduled',
  INQUIRY_FOLLOW_UP_DUE: 'inquiry.follow_up_due',
  INQUIRY_OVERDUE: 'inquiry.overdue',
  /** 24 h after submission the inquiry is still unanswered and not converted: the customer gets one follow-up e-mail. */
  INQUIRY_CUSTOMER_FOLLOW_UP: 'inquiry.customer_follow_up',
  PAYMENT_REMINDER_UPCOMING: 'payment.reminder_upcoming',
  PAYMENT_OVERDUE: 'payment.overdue',
  SALE_DEPARTURE_REMINDER: 'sale.departure_reminder',
  /** TG-05: tickets were issued for a sale (once per sale): the customer gets the thank-you message. */
  SALE_TICKETS_ISSUED: 'sale.tickets_issued',
  CUSTOMER_MESSAGE_FAILED: 'customer_message.failed',
  SALE_CREATED: 'sale.created',
  SALE_CANCELLED: 'sale.cancelled',
  SALE_RESCHEDULED: 'sale.rescheduled',
  PAYMENT_REFUNDED: 'payment.refunded',
  PAYMENT_RECORDED: 'payment.recorded',
  PAYMENT_CONFIRMED: 'payment.confirmed',
  SUPPORT_CASE_CREATED: 'support_case.created',
  SUPPORT_CASE_ASSIGNED: 'support_case.assigned',
  SUPPORT_CASE_RESOLVED: 'support_case.resolved',
  SUPPORT_CASE_ESCALATED: 'support_case.escalated',
  SUPPORT_CASE_RESPONSE_ADDED: 'support_case.response_added',
  SUPPORT_CASE_STATUS_CHANGED: 'support_case.status_changed',
  SUPPORT_CASE_SLA_BREACHED: 'support_case.sla_breached',
  SUPPORT_CASE_UNASSIGNED: 'support_case.unassigned_alert',
} as const;

export type EventType = (typeof EVENT)[keyof typeof EVENT];

export interface CustomerCreatedPayload {
  customerId: string;
  createdBy: string | null;
}

export interface TelegramContactPayload {
  contactId: string;
}

export interface InquiryPayload {
  inquiryId: string;
  reference: string;
  customerId: string;
  origin: string;
  destination: string;
  assignedTo: string | null;
  createdBy: string | null;
  /** ISO time; only for the follow-up events. */
  nextFollowUpAt?: string | null;
}

export interface PaymentOverduePayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  salesAgentId: string | null;
  outstanding: string;
  currency: string;
  /** yyyy-mm-dd */
  dueDate: string;
  /** which reminder: 0 for upcoming, 1, 2 or 3 for overdue */
  sequence: number;
  isUpcoming?: boolean;
}

export interface DepartureReminderPayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  /** ISO time of the first departure this reminder was scheduled for; the delivery guard re-checks it. */
  departAt: string;
  route: string;
  /** hours before departure this reminder is for (e.g. 24) */
  hoursBefore: number;
  /** first segment, for the template (TG-06) */
  airline?: string;
  flightNo?: string;
  pnr?: string | null;
}

export interface TicketsIssuedPayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  pnr: string | null;
  /** first segment: ISO departure time, "ADD-DXB", airline, flight number */
  departAt: string | null;
  route: string;
  airline: string;
  flightNo: string;
  tickets: number;
}

export interface CustomerMessageFailedPayload {
  notificationId: string;
  messageType: string;
  customerId: string | null;
  relatedType: string | null;
  relatedId: string | null;
  createdBy: string | null;
  failureKind: string;
}

export interface SaleCreatedPayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  salesAgentId: string | null;
  amountDue: string;
  currency: string;
  source: 'direct' | 'inquiry';
}

export interface SaleCancelledPayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  /** "ADD-DXB" of the first flight */
  route: string;
}

export interface SaleRescheduledPayload {
  saleId: string;
  saleReference: string;
  customerId: string;
  flights: Array<{ airline: string; flightNo: string; origin: string; destination: string; departAt: string }>;
}

export interface PaymentRefundedPayload {
  paymentId: string;
  paymentReference: string;
  saleId: string;
  saleReference: string;
  customerId: string;
  /** positive */
  amount: string;
  currency: string;
}

export interface PaymentPayload {
  paymentId: string;
  paymentReference: string;
  saleId: string;
  saleReference: string;
  customerId: string;
  salesAgentId: string | null;
  receivedBy: string | null;
  amount: string;
  currency: string;
  method: string;
}

export interface SupportCasePayload {
  caseId: string;
  caseNumber: string;
  customerId: string;
  subject: string;
  priority: string;
  createdBy: string | null;
  assignedTo: string | null;
  previousAssignee?: string | null;
}

export interface SupportCaseResponsePayload extends SupportCasePayload {
  commentId: string;
  response: string;
  authorId: string | null;
  isCustomerReply: boolean;
}

export interface SupportCaseStatusChangedPayload extends SupportCasePayload {
  previousStatus: string;
  newStatus: string;
  reason?: string | null;
  resolution?: string | null;
}

export interface SupportCaseSlaBreachedPayload extends SupportCasePayload {
  elapsedHours: number;
  slaLimitHours: number;
  unresponded: boolean;
}

export interface SupportCaseEscalatedPayload extends SupportCasePayload {
  escalatedTo: string;
  automatic: boolean;
}

export interface SupportCaseUnassignedPayload extends SupportCasePayload {
  unassignedMinutes: number;
}

export interface EventPayloads {
  'customer.created': CustomerCreatedPayload;
  'telegram_contact.created': TelegramContactPayload;
  'inquiry.created': InquiryPayload;
  'inquiry.assigned': InquiryPayload;
  'inquiry.follow_up_scheduled': InquiryPayload;
  'inquiry.follow_up_due': InquiryPayload;
  'inquiry.customer_follow_up': InquiryPayload;
  'inquiry.overdue': InquiryPayload;
  'payment.overdue': PaymentOverduePayload;
  'payment.reminder_upcoming': PaymentOverduePayload;
  'sale.departure_reminder': DepartureReminderPayload;
  'sale.tickets_issued': TicketsIssuedPayload;
  'customer_message.failed': CustomerMessageFailedPayload;
  'sale.created': SaleCreatedPayload;
  'sale.cancelled': SaleCancelledPayload;
  'sale.rescheduled': SaleRescheduledPayload;
  'payment.refunded': PaymentRefundedPayload;
  'payment.recorded': PaymentPayload;
  'payment.confirmed': PaymentPayload;
  'support_case.created': SupportCasePayload;
  'support_case.assigned': SupportCasePayload;
  'support_case.resolved': SupportCasePayload;
  'support_case.escalated': SupportCaseEscalatedPayload;
  'support_case.response_added': SupportCaseResponsePayload;
  'support_case.status_changed': SupportCaseStatusChangedPayload;
  'support_case.sla_breached': SupportCaseSlaBreachedPayload;
  'support_case.unassigned_alert': SupportCaseUnassignedPayload;
}

/** A stored event as the dispatcher sees it. */
export interface StoredEvent<T extends EventType = EventType> {
  id: string;
  type: T;
  dedupeKey: string;
  aggregateType: string;
  aggregateId: string;
  actorId: string | null;
  payload: T extends keyof EventPayloads ? EventPayloads[T] : any;
}
