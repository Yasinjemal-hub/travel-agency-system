// ─── Enums & Types from SRS §1-4 ───

export enum UserRole {
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  SALES_AGENT = 'SALES_AGENT',
  SUPPORT_AGENT = 'SUPPORT_AGENT',
  FINANCE_OFFICER = 'FINANCE_OFFICER',
}

export enum InquiryStatus {
  NEW = 'NEW',
  ASSIGNED = 'ASSIGNED',
  IN_PROGRESS = 'IN_PROGRESS',
  PRICE_CONFIRMED = 'PRICE_CONFIRMED',
  RESPONSE_SENT = 'RESPONSE_SENT',
  CONVERTED_TO_SALE = 'CONVERTED_TO_SALE',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

export enum TicketStatus {
  RESERVED = 'RESERVED',
  PAYMENT_PENDING = 'PAYMENT_PENDING',
  PAID = 'PAID',
  TICKET_ISSUED = 'TICKET_ISSUED',
  TRAVEL_COMPLETED = 'TRAVEL_COMPLETED',
  CANCELLED = 'CANCELLED',
  REFUNDED = 'REFUNDED',
}

export enum PaymentStatus {
  UNPAID = 'UNPAID',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  OVERPAID = 'OVERPAID',
}

export enum CaseStatus {
  NEW = 'NEW',
  ASSIGNED = 'ASSIGNED',
  IN_PROGRESS = 'IN_PROGRESS',
  WAITING_FOR_CUSTOMER = 'WAITING_FOR_CUSTOMER',
  RESOLVED = 'RESOLVED',
  CLOSED = 'CLOSED',
}

export enum CasePriority {
  LOW = 'LOW',
  NORMAL = 'NORMAL',
  HIGH = 'HIGH',
  URGENT = 'URGENT',
}

export enum NotificationType {
  PRICE_RESPONSE = 'PRICE_RESPONSE',
  THANK_YOU = 'THANK_YOU',
  PRE_DEPARTURE_REMINDER = 'PRE_DEPARTURE_REMINDER',
  SUPPORT_RESPONSE = 'SUPPORT_RESPONSE',
  BROADCAST = 'BROADCAST',
  PAYMENT_RECEIPT = 'PAYMENT_RECEIPT',
  BOOKING_UPDATE = 'BOOKING_UPDATE',
}

export enum NotificationStatus {
  QUEUED = 'QUEUED',
  SENDING = 'SENDING',
  SENT = 'SENT',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
  SKIPPED = 'SKIPPED',
}

export interface ApiPaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    fields?: Record<string, any>;
  };
}

