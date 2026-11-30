import { z } from 'zod';

/** An airport / destination as GET /airports returns it. */
export interface Destination {
  id: string;
  name: string;
  iataCode: string;
  icaoCode: string | null;
  city: string;
  country: string;
  countryCode: string | null;
  timezone: string | null;
  isActive: boolean;
}

const text = (msg: string) => z.string().trim().min(1, msg).max(255);
/** Optional code: blank → '', otherwise upper-cased and checked against the API's pattern. */
const optionalCode = (re: RegExp, msg: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => v === '' || re.test(v), msg);

export const destinationSchema = z.object({
  name: text('Enter the airport name'),
  iataCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z]{3}$/.test(v), 'Exactly 3 letters, e.g. ADD'),
  icaoCode: optionalCode(/^[A-Z0-9]{4}$/, 'Exactly 4 letters or digits, e.g. HAAB'),
  city: text('Enter the city'),
  country: text('Enter the country'),
  countryCode: optionalCode(/^[A-Z]{2}$/, '2 letters, e.g. ET'),
  timezone: z.string().trim(),
});

export type DestinationFormValues = z.input<typeof destinationSchema>;
export type DestinationValues = z.output<typeof destinationSchema>;

export const emptyDestination: DestinationFormValues = { name: '', iataCode: '', icaoCode: '', city: '', country: '', countryCode: '', timezone: '' };

export const fromDestination = (d: Destination): DestinationFormValues => ({
  name: d.name,
  iataCode: d.iataCode,
  icaoCode: d.icaoCode ?? '',
  city: d.city,
  country: d.country,
  countryCode: d.countryCode ?? '',
  timezone: d.timezone ?? '',
});

const OPTIONAL = ['icaoCode', 'countryCode', 'timezone'] as const;

/** POST /airports: blank optional fields are left out. */
export function toCreatePayload(v: DestinationValues) {
  const out: Record<string, string> = { name: v.name, iataCode: v.iataCode, city: v.city, country: v.country };
  for (const k of OPTIONAL) if (v[k]) out[k] = v[k];
  return out;
}

/** PATCH /airports/:id: blank optional fields are sent as null, which clears them. */
export function toUpdatePayload(v: DestinationValues) {
  const out: Record<string, string | null> = { name: v.name, iataCode: v.iataCode, city: v.city, country: v.country };
  for (const k of OPTIONAL) out[k] = v[k] || null;
  return out;
}
