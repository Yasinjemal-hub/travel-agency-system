import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import { toApiParams } from './listParams';
import dayjs from 'dayjs';
import { eatDayStart } from '../../lib/format';
import type {
  AgentSummary,
  CreateCustomerPayload,
  Customer,
  CustomerDetail,
  CustomerList,
  CustomerListParams,
  DeleteCustomerResult,
  HistoryPage,
  TelegramMessage,
  TimelineItem,
  TravelHistory,
  UpdateCustomerPayload,
} from './types';

export const customerKeys = {
  all: ['customers'] as const,
  list: (p: CustomerListParams) => ['customers', 'list', p] as const,
  detail: (id: string) => ['customers', 'detail', id] as const,
};

export const useCustomers = (params: CustomerListParams) =>
  useQuery({
    queryKey: customerKeys.list(params),
    queryFn: ({ signal }) =>
      apiFetch<CustomerList>('/customers', { query: toApiParams(params) as Record<string, string | number | undefined>, signal }),
    placeholderData: keepPreviousData, // keep the old page visible while the next one loads
  });

export const useCustomer = (id: string | undefined) =>
  useQuery({
    queryKey: customerKeys.detail(id ?? ''),
    queryFn: ({ signal }) => apiFetch<CustomerDetail>(`/customers/${id}`, { signal }),
    enabled: !!id,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });

export const useCreateCustomer = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCustomerPayload) => apiFetch<Customer>('/customers', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

export const useUpdateCustomer = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateCustomerPayload) => apiFetch<Customer>(`/customers/${id}`, { method: 'PATCH', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

// ─── Profile tabs (loaded lazily, only when the tab is opened) ───

export const useTravelHistory = (id: string | undefined, enabled = true) =>
  useQuery({
    queryKey: [...customerKeys.detail(id ?? ''), 'travel'] as const,
    queryFn: ({ signal }) => apiFetch<TravelHistory>(`/customers/${id}/travel-history`, { signal }),
    enabled: !!id && enabled,
  });

/** Cursor-paged feed: each page asks for items older than the previous page's last item. */
function useHistoryFeed<T>(id: string | undefined, path: 'timeline' | 'telegram-messages', enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...customerKeys.detail(id ?? ''), path] as const,
    queryFn: ({ pageParam, signal }) =>
      apiFetch<HistoryPage<T>>(`/customers/${id}/${path}`, {
        query: { limit: 25, before: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!id && enabled,
  });
}

export const useTimeline = (id: string | undefined, enabled = true) => useHistoryFeed<TimelineItem>(id, 'timeline', enabled);
export const useTelegramMessages = (id: string | undefined, enabled = true) =>
  useHistoryFeed<TelegramMessage>(id, 'telegram-messages', enabled);

// ─── Lifecycle (CUS-06 deactivate / reactivate / permanent delete) ───

/** Deactivate (soft delete) or reactivate. Needs UPDATE; history is kept. */
export const useSetCustomerActive = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (isActive: boolean) =>
      apiFetch<Customer>(`/customers/${id}/status`, { method: 'PATCH', body: { isActive } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

/**
 * Assign / reassign / release the account agent. `undefined` = assign me, `null` = unassign.
 * Admin/Manager: anyone; Sales/Support agent: claim an unassigned customer or release their own (the API enforces it).
 */
export const useAssignCustomerAgent = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assignedAgentId: string | null | undefined) =>
      apiFetch<{ id: string; assignedAgent: AgentSummary | null }>(`/customers/${id}/assign-agent`, {
        method: 'PATCH',
        body: assignedAgentId === undefined ? {} : { assignedAgentId },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

/** Telegram message to this customer (SRS 5.2); it continues or opens a chat. */
export const useSendTelegram = (customerId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { message: string; clientTempId: string }) => apiFetch<{ conversationId: string }>('/notifications/send', { method: 'POST', body: { customerId, ...body } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: customerKeys.all });
      qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
};

/** E-mail the customer (queued; appears in the timeline). Admin/Manager: anyone; agents: their own customers. */
export const useSendCustomerEmail = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { subject: string; message: string }) =>
      apiFetch<{ status: 'QUEUED' | 'SKIPPED' | 'DUPLICATE'; notification: { id: string; status: string } | null }>(`/customers/${id}/email`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

/** Permanent delete. Needs DELETE (administrator only). */
export const useDeleteCustomer = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<DeleteCustomerResult>(`/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
};

/**
 * Headline numbers for the customers page. Each one is a real server-side count (a list request for one row, read for
 * its `total`), so they stay correct no matter how many pages there are; nothing is estimated from the visible page.
 */
export const useCustomerStats = () =>
  useQuery({
    queryKey: [...customerKeys.all, 'stats'] as const,
    queryFn: async ({ signal }) => {
      const count = (query: Record<string, string>) => apiFetch<CustomerList>('/customers', { query: { pageSize: 1, ...query }, signal });
      const monthStart = eatDayStart(dayjs().format('YYYY-MM-01'));
      const [total, active, fresh, vip] = await Promise.all([
        count({}),
        count({ isActive: 'true' }),
        count({ createdFrom: monthStart }),
        count({ customerType: 'VIP' }),
      ]);
      return { total: total.total, active: active.total, newThisMonth: fresh.total, vip: vip.total, vipMinSales: vip.vipMinSales ?? 3 };
    },
    staleTime: 30_000,
  });
