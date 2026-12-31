import { describe, expect, it } from 'vitest';
import { countryOf, fullPhone, splitPhone } from './phone';

describe('phone number with a country code (TC-INQ-001)', () => {
  it.each([
    ['ET', '0911 223 344', '+251911223344'],
    ['ET', '911223344', '+251911223344'],
    ['ET', '251911223344', '+251911223344'],
    ['AE', '050 123 4567', '+971501234567'],
    ['IT', '06 1234567', '+39061234567'],
    ['ET', '+44 20 7946 0000', '+44 20 7946 0000'], // typed in full: kept, whatever country is chosen
    ['ET', '', ''],
    ['ET', 'call me', 'call me'], // still refused by the form
  ])('%s + "%s" is saved as "%s"', (country, text, saved) => expect(fullPhone(country, text)).toBe(saved));

  it('follows a number typed with + or 00', () => {
    expect(countryOf('+971 50')).toBe('AE');
    expect(countryOf('0044 20')).toBe('GB');
    expect(countryOf('+1 202')).toBe('US');
    expect(countryOf('+1 416', 'CA')).toBe('CA');
    expect(countryOf('+998 1')).toBeUndefined();
    expect(countryOf('0911')).toBeUndefined();
  });

  it('a stored number comes back the same', () => {
    expect(splitPhone('+251911223344')).toEqual({ country: 'ET', text: '911223344' });
    for (const n of ['+251911223344', '+971501234567', '+39061234567', '+12025550123', '+998901234567', '']) {
      const { country, text } = splitPhone(n);
      expect(fullPhone(country, text)).toBe(n);
    }
  });
});
