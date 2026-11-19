import { describe, expect, it } from 'vitest';
import { PERMISSION_MATRIX } from '../../../api/src/common/constants/permissions.matrix';
import { CUSTOMER_PERMISSIONS, canCustomers, type Role } from './permissions';

describe('customer permissions', () => {
  it('matches the backend permission matrix exactly', () => {
    expect(Object.keys(CUSTOMER_PERMISSIONS).sort()).toEqual(Object.keys(PERMISSION_MATRIX).sort());
    for (const role of Object.keys(PERMISSION_MATRIX) as Role[]) {
      expect([...CUSTOMER_PERMISSIONS[role]].sort()).toEqual([...(PERMISSION_MATRIX[role].CUSTOMERS ?? [])].sort());
    }
  });

  it('hides create/update from read-only roles and handles a missing role', () => {
    expect(canCustomers('FINANCE_OFFICER', 'READ')).toBe(true);
    expect(canCustomers('FINANCE_OFFICER', 'CREATE')).toBe(false);
    expect(canCustomers('FINANCE_OFFICER', 'UPDATE')).toBe(false);
    expect(canCustomers('SALES_AGENT', 'CREATE')).toBe(true);
    expect(canCustomers(undefined, 'READ')).toBe(false);
  });
});
