import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { ApiError } from './api';

/** The API's message for a failed request, or a fallback. */
export const errorText = (e: unknown, fallback = 'Something went wrong. Please try again.'): string =>
  e instanceof ApiError ? e.message : fallback;

/**
 * Puts each server validation message ("origin must be a 3-letter IATA code") under the form field it names (its
 * first word). Returns true when at least one message landed on a field of this form; the caller shows the rest
 * (or a toast) otherwise.
 */
export function applyApiErrors<T extends FieldValues>(form: Pick<UseFormReturn<T>, 'getValues' | 'setError'>, e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 400) return false;
  const messages = (e.fields as { validationErrors?: unknown } | undefined)?.validationErrors;
  if (!Array.isArray(messages)) return false;
  const known = new Set(Object.keys(form.getValues() ?? {}));
  let mapped = false;
  for (const m of messages) {
    if (typeof m !== 'string') continue;
    const field = m.split(/\s/, 1)[0];
    if (!known.has(field)) continue;
    form.setError(field as Path<T>, { type: 'server', message: m });
    mapped = true;
  }
  return mapped;
}
