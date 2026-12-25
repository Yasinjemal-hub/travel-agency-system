import type { TripLeg, TripType } from '../inquiries/api';
/** Shapes returned by /api/v1/customers (see apps/api customers.service.ts). */
export interface TelegramChatSummary {
  chatId: string;
  username: string | null;
  status: string; // active | blocked | opted_out
  linkedAt: string | null;
}

/** The staff member who looks after a customer (account agent). */
export interface AgentSummary {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface Customer {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  nationality: string | null;
  passportNo: string | null;
  /** SEC-09: this role may not see passport data. */
  passportHidden?: boolean;
  passportExpiry: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  /** The customer turned e-mail notifications off (portal preference). */
  emailOptOut?: boolean;
  assignedAgentId?: string | null;
  assignedAgent?: AgentSummary | null;
  createdAt: string;
  updatedAt: string;
}

export type CustomerType = 'VIP' | 'REGULAR';

export interface CustomerListItem extends Customer {
  /** Derived by the API from the sales count (VIP at `vipMinSales` or more); not stored. */
  customerType: CustomerType;
  telegramChats: TelegramChatSummary[];
  _count: { inquiries: number; sales: number; supportCases: number };
}

export interface CustomerList {
  data: CustomerListItem[];
  total: number;
  page: number;
  pageSize: number;
  vipMinSales?: number;
}

export interface PaymentSummaryRow {
  id: string;
  paymentReference: string;
  amount: string;
  currency: string;
  method: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
  isRefund: boolean;
  paidAt: string;
}

export interface CustomerDetail extends Customer {
  telegramChats: TelegramChatSummary[];
  telegramStatus: { isLinked: boolean; username?: string | null; chatId?: string };
  inquiries: Array<{
    id: string;
    reference: string;
    origin: string;
    destination: string;
    tripType?: TripType;
    legs?: TripLeg[] | null;
    travelDate: string;
    status: string;
    createdAt: string;
  }>;
  sales: Array<{
    id: string;
    reference: string;
    ticketStatus: string;
    amountDue: string;
    currency: string;
    createdAt: string;
    segments: Array<{ id: string; origin: string; destination: string; departAt: string }>;
    /** Returned with each sale by GET /customers/:id. Amounts are decimal strings; refunds are negative. */
    payments?: PaymentSummaryRow[];
  }>;
  supportCases: Array<{
    id: string;
    reference: string;
    subject: string;
    priority: string;
    status: string;
    createdAt: string;
  }>;
  notifications: Array<{ id: string; type: string; status: string; createdAt: string; sentAt: string | null }>;
}

export type SortField = 'createdAt' | 'updatedAt' | 'fullName' | 'email' | 'phone';

export interface CustomerListParams {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: string; // field[:asc|desc]
  hasTelegram?: 'true' | 'false';
  hasUpcomingTravel?: 'true' | 'false';
  isActive?: 'true' | 'false'; // true = active only, false = deactivated only
  nationality?: string; // shown as "Country"
  customerType?: CustomerType;
  createdFrom?: string; // YYYY-MM-DD
  createdTo?: string; // YYYY-MM-DD
  assignedAgentId?: string; // user id, "me" or "unassigned"
}

/** Payload for POST /customers. Optional fields are omitted when empty. */
export interface CreateCustomerPayload {
  fullName: string;
  phone: string;
  email?: string;
  gender?: string;
  dateOfBirth?: string;
  nationality?: string;
  passportNo?: string;
  passportExpiry?: string;
  address?: string;
  notes?: string;
}

/** Payload for PATCH /customers/:id. Cleared text fields are sent as null. */
export type UpdateCustomerPayload = {
  [K in keyof CreateCustomerPayload]?: CreateCustomerPayload[K] | null;
} & { isActive?: boolean };

/** DELETE /customers/:id (administrators only; 409 CUSTOMER_HAS_SALES when sales exist). */
export interface DeleteCustomerResult {
  message: string;
  id: string;
}

// ─── Profile history feeds (GET /customers/:id/timeline | telegram-messages | travel-history) ───

export interface HistoryPage<T> {
  items: T[];
  /** ISO timestamp to pass as `before` for the next (older) page; null when there is no more. */
  nextBefore: string | null;
}

export interface TimelineItem {
  type:
    | 'INQUIRY'
    | 'SALE'
    | 'SUPPORT_CASE'
    | 'NOTIFICATION'
    | 'TELEGRAM_INCOMING'
    | 'TELEGRAM_LINKED'
    | 'CUSTOMER_CREATED'
    | 'AUDIT';
  data: Record<string, any>;
  timestamp: string;
}

export interface TelegramMessage {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  text: string;
  status: string | null;
  type: string | null;
  timestamp: string;
}

export interface TravelSegment {
  id: string;
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  travelClass: string;
  sale: { id: string; reference: string; ticketStatus: string; pnr: string | null };
}

export interface TravelHistory {
  upcoming: TravelSegment[];
  past: TravelSegment[];
}
