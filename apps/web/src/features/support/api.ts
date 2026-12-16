import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { CasePriority, CaseStatus } from '../../lib/workflow';
import type { HistoryEntry } from '../shared/records';

export interface CaseListItem {
  id: string;
  caseNumber: string;
  customerId: string;
  saleId: string | null;
  categoryId: string | null;
  priority: CasePriority;
  subject: string;
  description: string;
  channel: string;
  status: CaseStatus;
  assignedTo: string | null;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  resolution: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; fullName: string; phone: string };
  category: { id: string; name: string } | null;
  assignee: { id: string; name: string; role: string } | null;
  escalatedAt: string | null;
  escalationReason: string | null;
  escalatee: { id: string; name: string } | null;
  sale: { id: string; reference: string } | null;
  resolutionTimeMinutes: number | null;
  firstResponseMinutes: number | null;
}

export interface CaseComment {
  id: string;
  body: string;
  isInternal: boolean;
  sentViaTelegram: boolean;
  createdBy: string | null; // null = written by the customer in the portal
  createdAt: string;
}

export interface CaseDetail extends CaseListItem {
  comments: CaseComment[];
}

export interface CaseListParams {
  q?: string;
  status?: CaseStatus;
  priority?: CasePriority;
  categoryId?: string;
  assignedTo?: string; // user id, "me" or "unassigned"
  open?: 'true' | 'false';
  escalated?: 'true';
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface CasePayload {
  customerId?: string;
  subject?: string;
  description?: string;
  priority?: CasePriority;
  categoryId?: string;
  saleId?: string | null;
  channel?: string;
  assignedTo?: string;
}

const keys = {
  all: ['support'] as const,
  list: (p: CaseListParams) => ['support', 'list', p] as const,
  detail: (id: string) => ['support', 'detail', id] as const,
  history: (id: string) => ['support', 'history', id] as const,
};

export const useCases = (params: CaseListParams) =>
  useQuery({
    queryKey: keys.list(params),
    queryFn: ({ signal }) => apiFetch<{ data: CaseListItem[]; total: number; page: number; pageSize: number }>('/support-cases', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });

export const useCase = (id: string | undefined) =>
  useQuery({
    queryKey: keys.detail(id ?? ''),
    queryFn: ({ signal }) => apiFetch<CaseDetail>(`/support-cases/${id}`, { signal }),
    enabled: !!id,
    retry: (n, e) => (e as { status?: number }).status !== 404 && n < 2,
  });

export const useCaseHistory = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.history(id),
    queryFn: ({ signal }) => apiFetch<{ data: HistoryEntry[] }>(`/support-cases/${id}/history`, { signal }),
    enabled: !!id && enabled,
  });

export const useCategories = () =>
  useQuery({
    queryKey: ['support', 'categories'],
    queryFn: ({ signal }) => apiFetch<{ data: { id: string; name: string }[] }>('/support-cases/categories', { signal }),
    // an administrator may have just added one, in another tab or on another computer
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

/** Sales of one customer, to link a case to a booking. */
export const useCustomerSales = (customerId: string | undefined) =>
  useQuery({
    queryKey: ['sales', 'list', { customerId, pageSize: 50 }],
    queryFn: ({ signal }) => apiFetch<{ data: { id: string; reference: string; saleDate: string }[] }>('/sales', { query: { customerId, pageSize: 50 }, signal }),
    enabled: !!customerId,
  });

function useCaseMutation<TBody, TResult = unknown>(fn: (body: TBody) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });
}

export const useCreateCase = () => useCaseMutation((body: CasePayload) => apiFetch<CaseDetail>('/support-cases', { method: 'POST', body }));
export const useUpdateCase = (id: string) => useCaseMutation((body: CasePayload) => apiFetch<CaseDetail>(`/support-cases/${id}`, { method: 'PATCH', body }));
/** No assignee = take the case yourself. */
export const useAssignCase = (id: string) =>
  useCaseMutation((assignedTo: string | undefined) => apiFetch(`/support-cases/${id}/assign`, { method: 'PATCH', body: assignedTo ? { assignedTo } : {} }));
export const useCaseStatus = (id: string) =>
  useCaseMutation((body: { status: CaseStatus; reason?: string; resolution?: string }) => apiFetch(`/support-cases/${id}/status`, { method: 'PATCH', body }));
/** SUP-05 */
export const useEscalationTargets = () =>
  useQuery({
    queryKey: ['support', 'escalation-targets'],
    queryFn: ({ signal }) => apiFetch<{ data: { id: string; name: string; role: string }[] }>('/support-cases/escalation-targets', { signal }),
  });
export const useEscalateCase = (id: string) =>
  useCaseMutation((body: { escalatedTo: string; reason: string }) => apiFetch(`/support-cases/${id}/escalate`, { method: 'POST', body }));
export const useAddCaseNote = (id: string) =>
  useCaseMutation((body: { body: string; isInternal: boolean }) => apiFetch(`/support-cases/${id}/notes`, { method: 'POST', body }));

/** "95" → "1 h 35 min" */
export function minutesLabel(m: number | null | undefined): string {
  if (m === null || m === undefined) return '—';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${Math.round(h / 24)} days`;
}
