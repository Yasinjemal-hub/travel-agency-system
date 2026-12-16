import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FieldValues, Path, PathValue, UseFormReturn } from 'react-hook-form';
import { apiFetch } from '@/lib/api';

export const CURRENCIES_KEY = ['settings', 'currencies'] as const;

/** Puts the agency's default currency (Settings) in a new record's currency field, unless the user already changed it. */
export function useDefaultCurrency<T extends FieldValues>(form: UseFormReturn<T>, name: Path<T>, enabled = true) {
  const { data } = useQuery({
    queryKey: CURRENCIES_KEY,
    queryFn: ({ signal }) => apiFetch<{ defaultCurrency: string; currencies: string[] }>('/settings/currencies', { signal }),
    enabled,
    staleTime: 60_000,
  });
  const currency = data?.defaultCurrency;
  useEffect(() => {
    if (enabled && currency && !form.getFieldState(name).isDirty) form.resetField(name, { defaultValue: currency as PathValue<T, Path<T>> });
  }, [enabled, currency, form, name]);
}
