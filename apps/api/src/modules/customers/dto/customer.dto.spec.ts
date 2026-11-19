import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  CustomerFilterDto,
  normalizePhone,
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
