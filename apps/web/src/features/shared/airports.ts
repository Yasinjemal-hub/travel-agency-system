import type { ComboOption } from '@/components/app/AsyncCombobox';

/** The part of GET /airports and GET /airports/search the picker shows. */
export interface AirportChoice {
  iataCode: string;
  city: string;
  name: string;
  country: string;
}

export const airportLabel = (a: AirportChoice) => `${a.iataCode} · ${a.city}, ${a.country} (${a.name})`;

/** INQ-02: the airports found, plus the typed code itself when it is a valid code the list does not have. */
export function airportOptions(found: readonly AirportChoice[], term: string): ComboOption[] {
  const options = found.map((a) => ({ value: a.iataCode, label: airportLabel(a) }));
  const code = term.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code) && !options.some((o) => o.value === code)) options.push({ value: code, label: `${code} · use this code (not in the list)` });
  return options;
}
