import type { MissingFlight } from './flights';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { PaymentMethod, PaymentStatus, TicketStatus } from '../../lib/workflow';
import type { HistoryEntry } from '../shared/records';

interface Person {
  id: string;
  name: string;
}

export interface SaleListItem {
  id: string;
  reference: string;
  pnr: string | null;
  ticketStatus: TicketStatus;
  paymentDueDate: string | null;
  saleDate: string;
  amountDue: string;
  currency: string;
  createdAt: string;
  customer: { id: string; fullName: string; phone: string };
  salesAgent: Person | null;
  inquiry: { id: string; reference: string } | null;
  _count: { segments: number; passengers: number };
}

export interface Segment {
  id: string;
  sequence: number;
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  travelClass: string;
}

export type PassengerType = 'adult' | 'child' | 'infant';
export type Gender = 'M' | 'F' | 'X';

export interface Passenger {
  id: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  fullName: string;
  passengerType: PassengerType;
  nationality: string | null;
  ticketNumber: string | null;
  hasPassport: boolean;
  version: number;
  dateOfBirth: string | null;
  gender: Gender | null;
  passportNumber: string | null; // masked for most roles
  passportExpiryDate: string | null;
}

export interface SaleDetail extends Omit<SaleListItem, '_count' | 'salesAgent' | 'customer' | 'inquiry'> {
  customerId: string;
  subtotal: string;
  serviceFee: string;
  discount: string;
  discountReason: string | null;
  taxRate: string;
  taxAmount: string;
  notes: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  version: number;
  salesAgentId: string | null;
  customer: { id: string; fullName: string; phone: string; email: string | null; isActive: boolean };
  salesAgent: (Person & { email: string; role: string }) | null;
  inquiry: { id: string; reference: string; status: string } | null;
  segments: Segment[];
  passengers: Passenger[];
  /** People the price covers (sale made from an inquiry); null when there is no such number. */
  expectedPassengers: number | null;
  /** The flight a return or multi-city trip (from an inquiry) still lacks; null when complete. */
  missingFlight: MissingFlight | null;
  isEditable: boolean;
}

/** How many travellers still have to be added before tickets can be issued. */
export const missingPassengers = (s: Pick<SaleDetail, 'expectedPassengers' | 'passengers'>) => Math.max(0, (s.expectedPassengers ?? 0) - s.passengers.length);

export interface Payment {
  id: string;
  paymentReference: string;
  amount: string;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  isRefund: boolean;
  refundOfId: string | null;
  transactionReference: string | null;
  channel: string | null;
  paidAt: string;
  receivedBy: Person | null;
  confirmedAt: string | null;
  confirmedBy: Person | null;
  reason: string | null;
  note: string | null;
  createdAt: string;
}

export interface Balance {
  currency: string;
  amountDue: string;
  received: string;
  refunded: string;
  netPaid: string;
  pending: string;
  outstanding: string;
  available: string;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID' | string;
}

export interface SaleListParams {
  q?: string;
  status?: TicketStatus;
  salesAgentId?: string; // user id or "me"
  saleDateFrom?: string;
  saleDateTo?: string;
  issuedFrom?: string;
  issuedTo?: string;
  confirmed?: 'true';
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface SegmentInput {
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  travelClass: string;
}

export interface PassengerInput {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  passengerType: PassengerType;
  dateOfBirth?: string | null;
  gender?: Gender | null;
  nationality?: string | null;
  passportNumber?: string | null;
  passportExpiryDate?: string | null;
  confirmDuplicate?: boolean;
}

export interface CreateSalePayload {
  customerId: string;
  salesAgentId?: string;
  saleDate?: string;
  paymentDueDate?: string;
  pnr?: string;
  subtotal: number;
  serviceFee?: number;
  discount?: number;
  discountReason?: string;
  taxRate?: number;
  currency?: string;
  notes?: string;
  segments: SegmentInput[];
}

export interface UpdateSalePayload {
  version: number;
  notes?: string | null;
  pnr?: string | null;
  paymentDueDate?: string | null;
  salesAgentId?: string;
  serviceFee?: number;
  discount?: number;
  discountReason?: string;
}

const keys = {
  all: ['sales'] as const,
  list: (p: SaleListParams) => ['sales', 'list', p] as const,
  detail: (id: string) => ['sales', 'detail', id] as const,
  payments: (id: string) => ['sales', 'payments', id] as const,
  history: (id: string) => ['sales', 'history', id] as const,
};

export const useSales = (params: SaleListParams) =>
  useQuery({
    queryKey: keys.list(params),
    queryFn: ({ signal }) =>
      apiFetch<{ data: SaleListItem[]; total: number; page: number; pageSize: number; totalsByCurrency: { currency: string; count: number; amountDue: string }[] }>(
        '/sales',
        { query: { ...params }, signal },
      ),
    placeholderData: keepPreviousData,
  });

export const useSale = (id: string | undefined) =>
  useQuery({
    queryKey: keys.detail(id ?? ''),
    queryFn: ({ signal }) => apiFetch<SaleDetail>(`/sales/${id}`, { signal }),
    enabled: !!id,
    retry: (n, e) => (e as { status?: number }).status !== 404 && n < 2,
  });

export const useSalePayments = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.payments(id),
    queryFn: ({ signal }) => apiFetch<{ balance: Balance; data: Payment[] }>(`/sales/${id}/payments`, { signal }),
    enabled: !!id && enabled,
  });

export const useSaleHistory = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.history(id),
    queryFn: ({ signal }) => apiFetch<{ data: HistoryEntry[] }>(`/sales/${id}/history`, { signal }),
    enabled: !!id && enabled,
  });

/** Anything that changes a sale or its money refreshes sales, inquiries and customers (their records show sales). */
function useSaleMutation<TBody, TResult = unknown>(fn: (body: TBody) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const k of [['sales'], ['inquiries'], ['customers'], ['reports'], ['analytics'], ['dashboard']]) qc.invalidateQueries({ queryKey: k });
    },
    // A refused save is often a stale copy (another person changed the sale): reload it so the next try uses fresh data.
    onError: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export const useCreateSale = () => useSaleMutation((body: CreateSalePayload) => apiFetch<SaleDetail>('/sales', { method: 'POST', body }));
export const useUpdateSale = (id: string) => useSaleMutation((body: UpdateSalePayload) => apiFetch<SaleDetail>(`/sales/${id}`, { method: 'PATCH', body }));
export interface PaymentDetails {
  text: string;
  canSendViaTelegram: boolean;
  message: string;
}
/** CR-004. Always read again: the amount and the accounts may have changed since. */
export const usePaymentDetails = (id: string) =>
  useQuery({ queryKey: ['sales', id, 'payment-details'], queryFn: ({ signal }) => apiFetch<PaymentDetails>(`/sales/${id}/payment-details`, { signal }), staleTime: 0, gcTime: 0, retry: false });
export const useSendPaymentDetails = (id: string) =>
  useSaleMutation(() => apiFetch<{ alreadySent: boolean; message: string }>(`/sales/${id}/payment-details`, { method: 'POST' }));
export const useSaleStatus = (id: string) =>
  useSaleMutation((body: { status: TicketStatus; version: number; reason?: string }) => apiFetch(`/sales/${id}/status`, { method: 'PATCH', body }));
export const useRescheduleSale = (id: string) =>
  useSaleMutation((body: { version: number; reason: string; segments: SegmentInput[] }) => apiFetch<SaleDetail>(`/sales/${id}/reschedule`, { method: 'POST', body }));
/** SAL-07: a Paid sale becomes Ticket issued with a 13-digit ticket number for every passenger. */
export const useIssueTickets = (id: string) =>
  useSaleMutation((body: { version: number; tickets: { passengerId: string; ticketNumber: string }[]; issuedAt?: string }) =>
    apiFetch<SaleDetail>(`/sales/${id}/issue-tickets`, { method: 'POST', body }),
  );
export const useAddPassenger = (saleId: string) =>
  useSaleMutation((body: PassengerInput) => apiFetch<Passenger>(`/sales/${saleId}/passengers`, { method: 'POST', body }));
export const useUpdatePassenger = () =>
  useSaleMutation(({ id, ...body }: PassengerInput & { id: string; version: number }) => apiFetch<Passenger>(`/passengers/${id}`, { method: 'PATCH', body }));
export const useRemovePassenger = () => useSaleMutation((id: string) => apiFetch(`/passengers/${id}`, { method: 'DELETE' }));
export const useRecordPayment = (saleId: string) =>
  useSaleMutation((body: { amount: number; method: PaymentMethod; currency?: string; transactionReference?: string; channel?: string; paidAt?: string; note?: string }) =>
    apiFetch<{ payment: Payment }>(`/sales/${saleId}/payments`, { method: 'POST', body }),
  );
export const usePaymentStatus = () =>
  useSaleMutation(({ id, ...body }: { id: string; status: 'CONFIRMED' | 'FAILED' | 'CANCELLED'; reason?: string }) =>
    apiFetch(`/payments/${id}/status`, { method: 'PATCH', body }),
  );
export const useRefund = () =>
  useSaleMutation(({ id, ...body }: { id: string; amount: number; reason: string; method?: PaymentMethod; transactionReference?: string; note?: string }) =>
    apiFetch(`/payments/${id}/refund`, { method: 'POST', body }),
  );

export const PASSENGER_TYPE_LABEL: Record<PassengerType, string> = { adult: 'Adult', child: 'Child', infant: 'Infant' };
export const GENDER_LABEL: Record<Gender, string> = { M: 'Male', F: 'Female', X: 'Unspecified' };
export const PAYMENT_STATE_LABEL: Record<string, { label: string; color: string }> = {
  UNPAID: { label: 'Unpaid', color: 'red' },
  PARTIALLY_PAID: { label: 'Partially paid', color: 'gold' },
  PAID: { label: 'Paid in full', color: 'green' },
  OVERPAID: { label: 'Overpaid', color: 'purple' },
};
