import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { StaffCreateValues, StaffEditValues, StaffUser } from './staffForm';

// Every key starts with 'staff', so a change here also refreshes the staff pickers (features/shared/records.tsx).
export const staffKeys = {
  all: ['staff'] as const,
  list: ['staff', 'admin-list'] as const,
  detail: (id: string) => ['staff', 'detail', id] as const,
};

/** Every staff account (GET /users pages through 100 at a time; agencies have tens, not thousands). */
export const useAllStaff = (enabled = true) =>
  useQuery({
    queryKey: staffKeys.list,
    queryFn: async ({ signal }) => {
      const all: StaffUser[] = [];
      for (let page = 1; page <= 50; page++) {
        const r = await apiFetch<{ data: StaffUser[]; total: number }>('/users', { query: { page, pageSize: 100 }, signal });
        all.push(...r.data);
        if (all.length >= r.total || r.data.length === 0) break;
      }
      return all;
    },
    enabled,
  });

export const useStaffMember = (id: string | undefined) =>
  useQuery({
    queryKey: staffKeys.detail(id ?? ''),
    queryFn: ({ signal }) => apiFetch<StaffUser>(`/users/${id}`, { signal }),
    enabled: !!id,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });

export const useCreateStaff = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: StaffCreateValues) => apiFetch<StaffUser>('/users', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.all }),
  });
};

export const useUpdateStaff = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<StaffEditValues> & { isActive?: boolean }) => apiFetch<StaffUser>(`/users/${id}`, { method: 'PATCH', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.all }),
  });
};

export const useResetStaffPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (temporaryPassword: string) => apiFetch<unknown>(`/users/${id}/reset-password`, { method: 'POST', body: { temporaryPassword } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.all }),
  });
};
