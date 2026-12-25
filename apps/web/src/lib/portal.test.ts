import { describe, expect, it } from 'vitest';
import { loginTab, portalFlag } from './portal';

describe('customer portal switch (SRS: customers never log in)', () => {
  it('is closed unless switched on explicitly', () => {
    expect(portalFlag(undefined)).toBe(false);
    expect(portalFlag('')).toBe(false);
    expect(portalFlag('false')).toBe(false);
    expect(portalFlag('true')).toBe(true);
  });

  it('the login page is staff-only while the portal is closed', () => {
    expect(loginTab('/login', '', false)).toBe('staff');
    expect(loginTab('/login', '?tab=customer', false)).toBe('staff');
  });

  it('while open, the customer tab is first unless staff is asked for', () => {
    expect(loginTab('/login', '', true)).toBe('customer');
    expect(loginTab('/login', '?tab=staff', true)).toBe('staff');
    expect(loginTab('/staff/new', '', true)).toBe('staff');
  });
});
