import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { Destination } from './destinationForm';

export interface DestinationListParams {
  page: number;
  pageSize: number;
  q?: string;
  /** Administrators only: undefined = all, otherwise filter by status. Other roles always get active ones. */
  isActive?: boolean;
}

export const destinationKeys = {
  all: ['airports'] as const,
  list: (p: DestinationListParams) => ['airports', 'list', p] as const,
};

export const useDestinations = (p: DestinationListParams) =>
  useQuery({
    queryKey: destinationKeys.list(p),
    queryFn: ({ signal }) =>
      apiFetch<{ data: Destination[]; total: number; page: number; pageSize: number }>('/airports', {
        query: { page: p.page, pageSize: p.pageSize, q: p.q, isActive: p.isActive === undefined ? undefined : String(p.isActive) },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

export const useCreateDestination = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch<Destination>('/airports', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: destinationKeys.all }),
  });
};

export const useUpdateDestination = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => apiFetch<Destination>(`/airports/${id}`, { method: 'PATCH', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: destinationKeys.all }),
  });
};

export const useSetDestinationStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => apiFetch<Destination>(`/airports/${id}/status`, { method: 'PATCH', body: { isActive } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: destinationKeys.all }),
  });
};
