import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  CustomerFilterDto,
  normalizePhone,
  HistoryQueryDto,
  isRealCalendarDate,
} from './customer.dto';

describe('normalizePhone (CUS-02)', () => {
  it.each([
    ['0911223344', '+251911223344'],
    ['0711223344', '+251711223344'],
    ['911223344', '+251911223344'],
    ['+251 91 122-33 44', '+251911223344'],
    ['(0911) 223 344', '+251911223344'],
    ['251911223344', '+251911223344'],
    ['+14155552671', '+14155552671'],
    ['971501234567', '+971501234567'], // UAE typed without "+" is NOT an Ethiopian number
    ['+2510911223344', '+251911223344'], // stray trunk zero after the country code
    ['2510911223344', '+251911223344'],
    ['+251 0911 223 344', '+251911223344'],
    ['00251911223344', '+251911223344'], // "00" international prefix
    ['0911.223.344', '+251911223344'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});

describe('Customer DTO validation', () => {
  const make = <T extends object>(cls: new () => T, plain: object) =>
    plainToInstance(cls, plain, { enableImplicitConversion: true });

  it('accepts a local number and transforms it to E.164', async () => {
    const dto = make(CreateCustomerDto, { fullName: 'A', phone: '0911223344' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.phone).toBe('+251911223344');
  });

  it('rejects missing name/phone', async () => {
    const errors = await validate(make(CreateCustomerDto, {}));
    expect(errors.map((e) => e.property).sort()).toEqual(['fullName', 'phone']);
  });

  it('rejects malformed phone and email', async () => {
    const errors = await validate(make(CreateCustomerDto, { fullName: 'A', phone: 'abc', email: 'nope' }));
    expect(errors.map((e) => e.property).sort()).toEqual(['email', 'phone']);
  });

  it('update DTO: all fields optional, phone still normalized', async () => {
    expect(await validate(make(UpdateCustomerDto, {}))).toHaveLength(0);
    const dto = make(UpdateCustomerDto, { phone: '0911223344' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.phone).toBe('+251911223344');
  });

  it('filter DTO carries pagination + filters in one object', async () => {
    const dto = make(CustomerFilterDto, { page: '2', pageSize: '10', hasTelegram: 'true', q: 'x' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({ page: 2, pageSize: 10, hasTelegram: 'true', q: 'x' });
  });

  it('filter DTO rejects out-of-range pageSize', async () => {
    const errors = await validate(make(CustomerFilterDto, { pageSize: '500' }));
    expect(errors[0].property).toBe('pageSize');
  });
});

describe('Customer DTO hardening (found in the independent review)', () => {
  const make = <T extends object>(cls: new () => T, plain: object) =>
    plainToInstance(cls, plain, { enableImplicitConversion: true });
  const props = async (cls: any, plain: object) =>
    (await validate(make(cls, plain), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  const ok = { fullName: 'Abebe', phone: '0911223344' };

  it('a non-string phone is a validation error, never an exception (an array used to crash with a 500)', async () => {
    expect(() => make(CreateCustomerDto, { ...ok, phone: ['0911223344'] })).not.toThrow();
    expect(await props(CreateCustomerDto, { ...ok, phone: ['0911223344'] })).toContain('phone');
    expect(await props(CreateCustomerDto, { ...ok, phone: { a: 1 } })).toContain('phone');
    expect(normalizePhone(['x'] as any)).toEqual(['x']);
  });

  it('names are trimmed and a blank name is rejected (create and update)', async () => {
    expect(await props(CreateCustomerDto, { ...ok, fullName: '     ' })).toContain('fullName');
    expect(await props(UpdateCustomerDto, { fullName: '     ' })).toContain('fullName');
    expect(await props(UpdateCustomerDto, { fullName: '' })).toContain('fullName');
    expect(make(CreateCustomerDto, { ...ok, fullName: '  Abebe  ' }).fullName).toBe('Abebe');
    expect(make(CreateCustomerDto, { ...ok, email: '  a@b.co ' }).email).toBe('a@b.co');
  });

  it.each([
    ['fullName', 256], ['email', 250], ['gender', 11], ['nationality', 101], ['passportNo', 51], ['address', 1001], ['notes', 5001],
  ])('%s longer than its column allows is a 400, not a database error (limit exceeded at %i chars)', async (field, len) => {
    const value = field === 'email' ? 'a'.repeat(len) + '@example.com' : 'x'.repeat(len);
    expect(await props(CreateCustomerDto, { ...ok, [field]: value })).toContain(field);
    expect(await props(UpdateCustomerDto, { [field]: value })).toContain(field);
  });

  it('values exactly at the limit are accepted', async () => {
    expect(await props(CreateCustomerDto, { fullName: 'x'.repeat(255), phone: '0911223344', gender: 'x'.repeat(10), nationality: 'x'.repeat(100), passportNo: 'x'.repeat(50) })).toEqual([]);
  });

  it.each(['2026-02-31', '2026-13-01', '2026-00-10', '2025-02-29', '2026-04-31', 'yesterday', '15/05/1990', '20260515'])(
    'rejects %s (not a real YYYY-MM-DD date; "2026-02-31" used to be silently stored as 3 March)',
    async (d) => {
      expect(await props(CreateCustomerDto, { ...ok, dateOfBirth: d })).toContain('dateOfBirth');
      expect(await props(CreateCustomerDto, { ...ok, passportExpiry: d })).toContain('passportExpiry');
      expect(await props(CustomerFilterDto, { createdFrom: d })).toContain('createdFrom');
      expect(await props(HistoryQueryDto, { before: d })).toContain('before');
    },
  );

  it('accepts real dates, including 29 February in a leap year and full timestamps', async () => {
    expect(await props(CreateCustomerDto, { ...ok, dateOfBirth: '2024-02-29', passportExpiry: '2032-12-31' })).toEqual([]);
    expect(await props(CustomerFilterDto, { createdFrom: '2026-01-01T00:00:00.000+03:00', createdTo: '2026-01-31' })).toEqual([]);
    expect(isRealCalendarDate('2026-05-15T10:20:30Z')).toBe(true);
  });

  it('a date of birth cannot be in the future, but a passport expiry may be', async () => {
    expect(await props(CreateCustomerDto, { ...ok, dateOfBirth: '2999-01-01' })).toContain('dateOfBirth');
    expect(await props(UpdateCustomerDto, { dateOfBirth: '2999-01-01' })).toContain('dateOfBirth');
    expect(await props(CreateCustomerDto, { ...ok, passportExpiry: '2999-01-01' })).toEqual([]);
  });

  it('createdBy, id and other unknown fields are rejected by the whitelist', async () => {
    for (const extra of [{ createdBy: 'x' }, { id: 'x' }, { createdAt: '2020-01-01' }, { isActive: true }]) {
      expect((await props(CreateCustomerDto, { ...ok, ...extra })).length).toBeGreaterThan(0);
    }
    expect(await props(UpdateCustomerDto, { createdBy: 'x' })).toContain('createdBy');
  });
});

describe('phone normalisation never produces a wrong-but-valid-looking number', () => {
  const props = async (plain: object) =>
    (await validate(plainToInstance(CreateCustomerDto, plain, { enableImplicitConversion: true }))).map((e) => e.property);

  it.each(['09112233445', '0911223', '091122334', '01112233445', '++251911223344', '251'])(
    'rejects %s instead of guessing (400)',
    async (phone) => {
      expect(await props({ fullName: 'A', phone })).toContain('phone');
    },
  );

  it('different spellings of one person’s number normalise to one value, so duplicates are detected', () => {
    const spellings = ['0911223344', '911223344', '+251911223344', '251911223344', '+2510911223344', '00251911223344', '(0911) 22-33-44'];
    expect(new Set(spellings.map(normalizePhone)).size).toBe(1);
  });
});
