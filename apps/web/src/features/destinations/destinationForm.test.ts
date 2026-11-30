import { describe, expect, it } from 'vitest';
import { destinationSchema, toCreatePayload, toUpdatePayload, type DestinationFormValues } from './destinationForm';

const base: DestinationFormValues = { name: 'Bole International', iataCode: 'add', icaoCode: '', city: 'Addis Ababa', country: 'Ethiopia', countryCode: '', timezone: '' };

describe('destination form', () => {
  it('normalises a lower-case, padded IATA code to upper case', () => {
    const r = destinationSchema.safeParse({ ...base, iataCode: ' add ' });
    expect(r.success && r.data.iataCode).toBe('ADD');
  });

  it('rejects an IATA code that is not exactly 3 letters', () => {
    for (const bad of ['AD', 'ADDA', 'A1D', '']) {
      const r = destinationSchema.safeParse({ ...base, iataCode: bad });
      expect([bad, r.success]).toEqual([bad, false]);
    }
  });

  it('optional codes: empty is fine, otherwise ICAO is 4 letters/digits and country code 2 letters (upper-cased)', () => {
    const r = destinationSchema.safeParse({ ...base, icaoCode: 'haab', countryCode: 'et' });
    expect(r.success && [r.data.icaoCode, r.data.countryCode]).toEqual(['HAAB', 'ET']);
    expect(destinationSchema.safeParse({ ...base, icaoCode: 'HAA' }).success).toBe(false);
    expect(destinationSchema.safeParse({ ...base, countryCode: 'ETH' }).success).toBe(false);
  });

  it('requires name, city and country', () => {
    const r = destinationSchema.safeParse({ ...base, name: ' ', city: '', country: '' });
    expect(r.success ? [] : r.error.issues.map((i) => i.path[0]).sort()).toEqual(['city', 'country', 'name']);
  });

  it('create omits empty optional fields; edit sends null to clear them', () => {
    const v = destinationSchema.parse(base);
    expect(toCreatePayload(v)).toEqual({ name: 'Bole International', iataCode: 'ADD', city: 'Addis Ababa', country: 'Ethiopia' });
    expect(toUpdatePayload(v)).toEqual({ name: 'Bole International', iataCode: 'ADD', city: 'Addis Ababa', country: 'Ethiopia', icaoCode: null, countryCode: null, timezone: null });
  });
});
