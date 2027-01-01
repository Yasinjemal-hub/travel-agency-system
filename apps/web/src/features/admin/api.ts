import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CURRENCIES_KEY } from '@/features/shared/currencies';
import { apiFetch } from '@/lib/api';

export type TemplateType =
  | 'PRICE_RESPONSE'
  | 'THANK_YOU'
  | 'PRE_DEPARTURE_REMINDER'
  | 'SUPPORT_RESPONSE'
  | 'BROADCAST'
  | 'PAYMENT_RECEIPT'
  | 'PAYMENT_REMINDER'
  | 'BOOKING_UPDATE'
  | 'SUPPORT_CONFIRMATION';

export interface MessageTemplate {
  id: string;
  type: TemplateType;
  name: string;
  body: string;
  isActive: boolean;
  parseMode: 'HTML' | 'TEXT';
  updatedAt: string;
}

/** What each message type is, in staff words (TPL-01). */
export const TEMPLATE_TYPE_LABELS: Record<string, string> = {
  PRICE_RESPONSE: 'Price & availability response',
  THANK_YOU: 'Thank-you (tickets issued)',
  PRE_DEPARTURE_REMINDER: 'Pre-departure reminder',
  SUPPORT_RESPONSE: 'Support case update',
  BROADCAST: 'Announcement / promotion',
  PAYMENT_RECEIPT: 'Payment receipt',
  PAYMENT_REMINDER: 'Payment reminder',
  BOOKING_UPDATE: 'Booking update (cancelled, flight change, refund)',
  SUPPORT_CONFIRMATION: 'Support request received',
};

export interface BankAccount {
  bankName: string;
  accountName: string;
  accountNumber: string;
  currency: string;
}

export interface AgencySettings {
  agencyName: string;
  agencyPhone: string;
  agencyLogoUrl: string;
  defaultCurrency: string;
  currencies: string[];
  bankAccounts: BankAccount[];
  timezone: string;
  inquiryOverdueHours: number;
  reminderIntervalsHours: number[];
  departureRemindersEnabled: boolean;
  thankYouEnabled: boolean;
  paymentReceiptsEnabled: boolean;
  paymentRemindersEnabled: boolean;
  supportConfirmationsEnabled: boolean;
  inquiryFollowUpsEnabled: boolean;
  bookingUpdatesEnabled: boolean;
  telegramSelfRegistrationEnabled: boolean;
  websiteInquiriesEnabled: boolean;
  supportEscalationHours: { LOW: number; MEDIUM: number; HIGH: number; URGENT: number };
  supportAutoCloseDays: number;
  travelCompletedAfterDays: number;
  telegram?: { botUsername: string | null; botTokenMasked: string | null; mode: string; note: string };
}

const keys = {
  templates: ['templates'] as const,
  placeholders: ['templates', 'placeholders', 'by-type'] as const,
  settings: ['settings'] as const,
};

export const useTemplates = () => useQuery({ queryKey: keys.templates, queryFn: ({ signal }) => apiFetch<MessageTemplate[]>('/templates', { signal }) });

export const usePlaceholders = () =>
  useQuery({ queryKey: keys.placeholders, queryFn: ({ signal }) => apiFetch<Record<string, string[]>>('/templates/placeholders/by-type', { signal }), staleTime: Infinity });

export const useSaveTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: Record<string, unknown> }) =>
      id ? apiFetch<MessageTemplate>(`/templates/${id}`, { method: 'PATCH', body }) : apiFetch<MessageTemplate>('/templates', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.templates }),
  });
};

export const useDeleteTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<unknown>(`/templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.templates }),
  });
};

/** TPL-03: the server renders with the same function real messages use. */
export const previewTemplate = (body: { type: TemplateType; customBody: string; parseMode: 'HTML' | 'TEXT' }) =>
  apiFetch<{ parseMode: string; rendered: string }>('/templates/preview', { method: 'POST', body });

export interface SupportCategory {
  id: string;
  name: string;
  isActive: boolean;
  cases: number;
  isDefault: boolean;
}
export const useAllCategories = () =>
  useQuery({ queryKey: ['support', 'categories', 'all'], queryFn: ({ signal }) => apiFetch<{ data: SupportCategory[] }>('/support-cases/categories/all', { signal }) });
export const useSaveCategory = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: string; name?: string; isActive?: boolean }) =>
      apiFetch<{ id: string; name: string }>(`/support-cases/categories${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support'] }),
  });
};

export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: ({ signal }) => apiFetch<AgencySettings>('/settings', { signal }) });

export const useSaveSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<AgencySettings>) => apiFetch<AgencySettings>('/settings', { method: 'PATCH', body }),
    onSuccess: (data) => {
      qc.setQueryData(keys.settings, data);
      return qc.invalidateQueries({ queryKey: CURRENCIES_KEY });
    },
  });
};
