import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { InquiryStatus, TicketStatus } from '../../lib/workflow';
import type { HistoryEntry } from '../shared/records';
import type { DeliveryStatus } from '../messages/delivery';
import { optionsOnTheWay } from './optionsMessage';

export type TripType = 'ONE_WAY' | 'RETURN' | 'MULTI_CITY';
/** One planned flight of a multi-city trip; date is YYYY-MM-DD. */
export interface TripLeg {
  origin: string;
  destination: string;
  date: string;
}
export type TravelClass = 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS' | 'FIRST';

interface Person {
  id: string;
  name: string;
}

export interface InquiryListItem {
  id: string;
  reference: string;
  customerId: string;
  tripType: TripType;
  origin: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  /** Multi-city: every planned flight; null when not recorded. */
  legs: TripLeg[] | null;
  adults: number;
  children: number;
  infants: number;
  travelClass: TravelClass | null;
  channel: string;
  status: InquiryStatus;
  assignedTo: string | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  customer: { id: string; fullName: string; phone: string };
  agent: Person | null;
  sale: { id: string; reference: string } | null;
  _count: { options: number };
  passengerCount: number;
  isOverdue: boolean;
  isFollowUpDue: boolean;
}

export interface InquiryOption {
  id: string;
  airline: string;
  flightNumbers: string;
  departAt: string;
  arriveAt: string;
  stops: number;
  travelClass: string;
  fareAdult: string;
  fareChild: string | null;
  fareInfant: string | null;
  totalPrice: string;
  currency: string;
  baggage: string | null;
  conditions: string | null;
  expiresAt: string | null;
  selected: boolean;
  createdAt: string;
}

export interface InquiryDetail extends Omit<InquiryListItem, '_count' | 'agent' | 'sale' | 'customer'> {
  preferredAirline: string | null;
  notes: string | null;
  budget: string | null;
  budgetCurrency: string | null;
  respondedAt: string | null;
  updatedAt: string;
  agent: (Person & { email: string; role: string }) | null;
  creator: Person | null;
  options: InquiryOption[];
  sale: { id: string; reference: string; ticketStatus: TicketStatus; amountDue: string; currency: string } | null;
  customer: { id: string; fullName: string; phone: string; email: string | null; isActive: boolean; telegramChats: unknown[] };
  /** The latest options message sent through Telegram and what became of it. */
  optionsMessage: { status: DeliveryStatus; failureKind: string | null; createdAt: string; sentAt: string | null } | null;
  /** Left out by the API for support and finance: they read inquiries, but not the sales team's notes. */
  internalNotes?: { id: string; body: string; createdAt: string; author: Person | null }[];
}

export interface InquiryListParams {
  q?: string;
  status?: InquiryStatus;
  assignedTo?: string; // user id, "me" or "unassigned"
  followUpDue?: 'true';
  overdue?: 'true';
  awaiting?: 'true';
  createdFrom?: string;
  createdTo?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface InquiryPayload {
  customerId?: string;
  tripType?: TripType;
  origin?: string;
  destination?: string;
  travelDate?: string;
  returnDate?: string | null;
  legs?: TripLeg[] | null;
  adults?: number;
  children?: number;
  infants?: number;
  preferredAirline?: string | null;
  travelClass?: TravelClass;
  channel?: string;
  notes?: string | null;
  budget?: number | null;
  budgetCurrency?: string;
  nextFollowUpAt?: string | null;
  assignedTo?: string;
}

export interface OptionPayload {
  airline: string;
  flightNumbers: string;
  departAt: string;
  arriveAt: string;
  stops: number;
  travelClass: string;
  fareAdult: number;
  fareChild?: number;
  fareInfant?: number;
  overrideTotalPrice?: number;
  overrideReason?: string;
  currency?: string;
  baggage?: string;
  conditions?: string;
  expiresAt?: string;
}

export interface OptionsPreview {
  renderedText: string;
  canSendViaTelegram: boolean;
  customerName: string;
  message?: string;
}

const keys = {
  all: ['inquiries'] as const,
  list: (p: InquiryListParams) => ['inquiries', 'list', p] as const,
  detail: (id: string) => ['inquiries', 'detail', id] as const,
  history: (id: string) => ['inquiries', 'history', id] as const,
};

export const useInquiries = (params: InquiryListParams) =>
  useQuery({
    queryKey: keys.list(params),
    queryFn: ({ signal }) =>
      apiFetch<{ data: InquiryListItem[]; total: number; page: number; pageSize: number }>('/inquiries', {
        query: { ...params },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

export const useInquiry = (id: string | undefined) =>
  useQuery({
    queryKey: keys.detail(id ?? ''),
    queryFn: ({ signal }) => apiFetch<InquiryDetail>(`/inquiries/${id}`, { signal }),
    enabled: !!id,
    // the status moves on by itself once Telegram has the message
    refetchInterval: (q) => (q.state.data && optionsOnTheWay(q.state.data) ? 5000 : false),
    retry: (n, e) => (e as { status?: number }).status !== 404 && n < 2,
  });

export const useInquiryHistory = (id: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: keys.history(id ?? ''),
    queryFn: ({ signal }) => apiFetch<{ data: HistoryEntry[] }>(`/inquiries/${id}/history`, { signal }),
    enabled: !!id && enabled,
  });

export const useOptionsPreview = (id: string, optionIds: string[]) =>
  useQuery({
    queryKey: ['inquiries', 'preview', id, optionIds],
    queryFn: ({ signal }) => apiFetch<OptionsPreview>(`/inquiries/${id}/preview-options`, { query: { optionIds: optionIds.join(',') }, signal }),
    enabled: optionIds.length > 0,
    retry: false,
    staleTime: 0,
  });

/** Every inquiry action refreshes the inquiry everywhere (lists, detail, history) and the customer's record. */
function useInquiryMutation<TBody, TResult = unknown>(fn: (body: TBody) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });
}

export const useCreateInquiry = () =>
  useInquiryMutation((body: InquiryPayload) => apiFetch<InquiryDetail>('/inquiries', { method: 'POST', body }));
export const useUpdateInquiry = (id: string) =>
  useInquiryMutation((body: InquiryPayload) => apiFetch<InquiryDetail>(`/inquiries/${id}`, { method: 'PATCH', body }));
/** No assignee = assign to the caller ("assign to me"). */
export const useAssignInquiry = (id: string) =>
  useInquiryMutation((assignedTo: string | undefined) =>
    apiFetch(`/inquiries/${id}/assign`, { method: 'PATCH', body: assignedTo ? { assignedTo } : {} }),
  );
export const useInquiryStatus = (id: string) =>
  useInquiryMutation((body: { status: InquiryStatus; reason?: string }) => apiFetch(`/inquiries/${id}/status`, { method: 'PATCH', body }));
export const useAddOption = (id: string) =>
  useInquiryMutation((body: OptionPayload) => apiFetch(`/inquiries/${id}/options`, { method: 'POST', body }));
export const useUpdateOption = (id: string, optionId: string) =>
  useInquiryMutation((body: OptionPayload) => apiFetch(`/inquiries/${id}/options/${optionId}`, { method: 'PATCH', body }));
export const useRemoveOption = (id: string) =>
  useInquiryMutation((optionId: string) => apiFetch(`/inquiries/${id}/options/${optionId}`, { method: 'DELETE' }));
export const useAddInquiryNote = (id: string) =>
  useInquiryMutation((body: string) => apiFetch(`/inquiries/${id}/notes`, { method: 'POST', body: { body } }));
export const useSendOptions = (id: string) =>
  useInquiryMutation((optionIds: string[]) => apiFetch<{ message: string; alreadyQueued?: boolean }>(`/inquiries/${id}/send-options`, { method: 'POST', body: { optionIds } }));

export const useConvertInquiry = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { optionId: string; serviceFee?: number; paymentDueDate?: string }) =>
      apiFetch<{ message: string; sale: { id: string; reference: string } }>(`/inquiries/${id}/convert`, { method: 'POST', body }),
    onSuccess: () => {
      for (const k of [['inquiries'], ['sales'], ['customers']]) qc.invalidateQueries({ queryKey: k });
    },
  });
};

export const TRIP_TYPE_LABEL: Record<TripType, string> = { ONE_WAY: 'One way', RETURN: 'Return', MULTI_CITY: 'Multi-city' };
export const TRAVEL_CLASS_LABEL: Record<TravelClass, string> = {
  ECONOMY: 'Economy',
  PREMIUM_ECONOMY: 'Premium economy',
  BUSINESS: 'Business',
  FIRST: 'First',
};

/** "2 adults, 1 child" */
export function travellers(i: { adults: number; children: number; infants: number }): string {
  const p = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);
  return [p(i.adults, 'adult', 'adults'), p(i.children, 'child', 'children'), p(i.infants, 'infant', 'infants')].filter(Boolean).join(', ');
}
