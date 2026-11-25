import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api';
import {
  fromCustomer,
  getDuplicatePhone,
  parseValidationErrors,
  toCreatePayload,
  toUpdatePayload,
} from './customerForm';

describe('payload mapping', () => {
  it('create: trims and omits empty optional fields', () => {
    expect(toCreatePayload({ fullName: '  Abebe  ', phone: ' 0911223344 ', email: '  ', notes: null, gender: 'Male' })).toEqual({
      fullName: 'Abebe',
      phone: '0911223344',
      gender: 'Male',
    });
  });

  it('update: cleared text fields become null so they are really cleared', () => {
    const p = toUpdatePayload({ fullName: 'A', phone: '+251911223344', email: '', address: ' Bole ' });
    expect(p.email).toBeNull();
    expect(p.address).toBe('Bole');
    expect(p.notes).toBeNull();
  });

  it('update: an empty passport number is left out (the API fails on passportNo: null), a typed one is sent', () => {
    expect(toUpdatePayload({ fullName: 'A', phone: '+251911223344', passportNo: '' })).not.toHaveProperty('passportNo');
    expect(toUpdatePayload({ fullName: 'A', phone: '+251911223344', passportNo: null })).not.toHaveProperty('passportNo');
    expect(toUpdatePayload({ fullName: 'A', phone: '+251911223344', passportNo: ' EP123 ' }).passportNo).toBe('EP123');
  });

  it('fromCustomer keeps date-only values for the date pickers', () => {
    const v = fromCustomer({
      id: '1', fullName: 'A', phone: '+2519', email: null, gender: null, dateOfBirth: '1990-05-15T00:00:00.000Z',
      nationality: null, passportNo: null, passportExpiry: null, address: null, notes: null, isActive: true,
      createdAt: '', updatedAt: '',
    });
    expect(v.dateOfBirth).toBe('1990-05-15');
    expect(v.passportExpiry).toBeNull();
  });
});

describe('server errors', () => {
  const dup = new ApiError(409, 'DUPLICATE_PHONE', 'A customer with phone number +251911223344 already exists (Abebe)', {
    existingCustomerId: 'abc-123',
    existingCustomer: { id: 'abc-123', fullName: 'Abebe Bikila' },
  });

  it('extracts the existing customer from a duplicate-phone conflict', () => {
    expect(getDuplicatePhone(dup)).toEqual({ existingCustomerId: 'abc-123', existingCustomerName: 'Abebe Bikila' });
  });

  it('ignores other errors', () => {
    expect(getDuplicatePhone(new ApiError(409, 'OTHER', 'x', { existingCustomerId: 'a' }))).toBeNull();
    expect(getDuplicatePhone(new ApiError(500, 'DUPLICATE_PHONE', 'x'))).toBeNull();
    expect(getDuplicatePhone(new Error('x'))).toBeNull();
  });

  it('maps validation messages onto form fields', () => {
    const err = new ApiError(400, 'VALIDATION_ERROR', 'm', {
      validationErrors: [
        'Phone number must be valid in E.164 format (e.g. +251911223344) (CUS-02)',
        'Invalid email address',
        'dateOfBirth must be a valid ISO 8601 date string',
        'something unexpected',
      ],
    });
    const { fieldErrors, general } = parseValidationErrors(err);
    expect(fieldErrors.map((f) => f.name).sort()).toEqual(['dateOfBirth', 'email', 'phone']);
    expect(general).toEqual(['something unexpected']);
  });

  it('returns nothing for non-400 errors', () => {
    expect(parseValidationErrors(new ApiError(500, 'X', 'boom'))).toEqual({ fieldErrors: [], general: [] });
  });
});

describe('customerFormSchema (same rules as before the redesign)', () => {
  it('requires a full name and a valid phone; e-mail is optional but must look right', async () => {
    const { customerFormSchema } = await import('./customerForm');
    const ok = { fullName: 'Abebe Bikila', phone: '+251 911 223344' };
    expect(customerFormSchema.safeParse(ok).success).toBe(true);
    expect(customerFormSchema.safeParse({ ...ok, email: '' }).success).toBe(true);
    const issues = (v: object) => { const r = customerFormSchema.safeParse(v); return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])); };
    expect(issues({ ...ok, fullName: '  ' })).toEqual({ fullName: 'Full name is required' });
    expect(issues({ ...ok, phone: '' })).toEqual({ phone: 'Phone number is required' });
    expect(issues({ ...ok, phone: 'call me' })).toEqual({ phone: 'Enter a valid phone number' });
    expect(issues({ ...ok, email: 'not-an-email' })).toEqual({ email: 'Enter a valid email address' });
  });
});
