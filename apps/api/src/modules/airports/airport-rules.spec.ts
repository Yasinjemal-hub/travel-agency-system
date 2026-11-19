import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { UserRole } from '@prisma/client';
import { cleanCode, cleanText, emptyToNull, escapeLike, isValidTimezone, normalizeSearchTerm } from './airport-rules';
import { CreateAirportDto, UpdateAirportDto } from './dto/airport.dto';

const base = { name: '  Bole   International  Airport ', iataCode: ' add ', city: ' Addis  Ababa', country: 'Ethiopia' };
const errorsOf = (cls: any, plain: object) =>
  validateSync(plainToInstance(cls, plain) as object, { whitelist: true, forbidNonWhitelisted: true }).flatMap((e) => Object.keys(e.constraints ?? {}).map(() => e.property));

describe('airport rules', () => {
  it('normalises text and codes', () => {
    expect(cleanText('  a   b ')).toBe('a b');
    expect(cleanCode(' haab ')).toBe('HAAB');
    expect(emptyToNull('  ')).toBeNull();
    expect(emptyToNull('x')).toBe('x');
  });

  it('normalises search terms: trims, collapses, strips accents, empty -> null', () => {
    expect(normalizeSearchTerm('  Addis   Ababa ')).toBe('Addis Ababa');
    expect(normalizeSearchTerm('Zürich')).toBe('Zurich');
    expect(normalizeSearchTerm('   ')).toBeNull();
    expect(normalizeSearchTerm(undefined)).toBeNull();
  });

  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLike('100%_x')).toBe('100\\%\\_x');
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('plain')).toBe('plain');
  });

  it('validates IANA time zones', () => {
    expect(isValidTimezone('Africa/Addis_Ababa')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
  });

  describe('CreateAirportDto', () => {
    it('accepts a valid airport and normalises it', () => {
      const dto = plainToInstance(CreateAirportDto, { ...base, icaoCode: 'haab', countryCode: 'et', timezone: 'Africa/Addis_Ababa' });
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto).toMatchObject({ name: 'Bole International Airport', iataCode: 'ADD', icaoCode: 'HAAB', city: 'Addis Ababa', countryCode: 'ET' });
    });
    it('treats blank optional fields as not supplied', () => {
      const dto = plainToInstance(CreateAirportDto, { ...base, icaoCode: '', countryCode: '', timezone: '' });
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto.icaoCode).toBeNull();
    });
    it.each(['AD', 'ADDI', 'A1D', '', 'ÄDD'])('rejects IATA code %p', (iataCode) => {
      expect(errorsOf(CreateAirportDto, { ...base, iataCode })).toContain('iataCode');
    });
    it.each(['HAA', 'HAABX', 'HA-B'])('rejects ICAO code %p', (icaoCode) => {
      expect(errorsOf(CreateAirportDto, { ...base, icaoCode })).toContain('icaoCode');
    });
    it('rejects bad country code, timezone, missing and over-long fields', () => {
      expect(errorsOf(CreateAirportDto, { ...base, countryCode: 'ETH' })).toContain('countryCode');
      expect(errorsOf(CreateAirportDto, { ...base, timezone: 'Nowhere/Land' })).toContain('timezone');
      expect(errorsOf(CreateAirportDto, { ...base, name: '   ' })).toContain('name');
      expect(errorsOf(CreateAirportDto, { ...base, city: 'x'.repeat(256) })).toContain('city');
      expect(errorsOf(CreateAirportDto, { name: 'X' })).toEqual(expect.arrayContaining(['iataCode', 'city', 'country']));
    });
    it('rejects unknown properties (e.g. client-supplied id)', () => {
      expect(errorsOf(CreateAirportDto, { ...base, id: 'x' })).toContain('id');
    });
  });

  it('UpdateAirportDto is fully optional but still validates what is sent', () => {
    expect(errorsOf(UpdateAirportDto, {})).toHaveLength(0);
    expect(errorsOf(UpdateAirportDto, { iataCode: 'toolong' })).toContain('iataCode');
  });

  it('permission matrix: only administrators write; every role reads', () => {
    for (const role of Object.values(UserRole)) expect(hasPermission(role, 'AIRPORTS', 'READ')).toBe(true);
    expect(hasPermission(UserRole.ADMIN, 'AIRPORTS', 'CREATE')).toBe(true);
    expect(hasPermission(UserRole.ADMIN, 'AIRPORTS', 'UPDATE')).toBe(true);
    for (const role of Object.values(UserRole).filter((r) => r !== UserRole.ADMIN)) {
      expect(hasPermission(role, 'AIRPORTS', 'CREATE')).toBe(false);
      expect(hasPermission(role, 'AIRPORTS', 'UPDATE')).toBe(false);
    }
  });
});
