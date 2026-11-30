import { describe, expect, it } from 'vitest';
import { PERMISSION_MATRIX } from '../../../api/src/common/constants/permissions.matrix';
import { CUSTOMER_PERMISSIONS, PERMISSIONS, can, canCustomers, type Area, type Role } from './permissions';

describe('customer permissions', () => {
  it('matches the backend permission matrix exactly', () => {
    expect(Object.keys(CUSTOMER_PERMISSIONS).sort()).toEqual(Object.keys(PERMISSION_MATRIX).sort());
    for (const role of Object.keys(PERMISSION_MATRIX) as Role[]) {
      expect([...CUSTOMER_PERMISSIONS[role]].sort()).toEqual([...(PERMISSION_MATRIX[role].CUSTOMERS ?? [])].sort());
    }
  });

  it('every area the staff screens use matches the backend permission matrix exactly', () => {
    for (const role of Object.keys(PERMISSION_MATRIX) as Role[]) {
      for (const area of Object.keys(PERMISSIONS[role]) as Area[]) {
        expect([role, area, [...PERMISSIONS[role][area]].sort()]).toEqual([role, area, [...(PERMISSION_MATRIX[role][area] ?? [])].sort()]);
      }
    }
  });

  it('can() answers per area and role', () => {
    expect(can('FINANCE_OFFICER', 'PAYMENTS', 'UPDATE')).toBe(true);
    expect(can('SALES_AGENT', 'PAYMENTS', 'UPDATE')).toBe(false);
    expect(can('SUPPORT_AGENT', 'SALES', 'UPDATE')).toBe(false);
    expect(can('MANAGER', 'USERS_AUDIT', 'READ')).toBe(true);
    expect(can(null, 'SUPPORT', 'READ')).toBe(false);
  });

  it('hides create/update from read-only roles and handles a missing role', () => {
    expect(canCustomers('FINANCE_OFFICER', 'READ')).toBe(true);
    expect(canCustomers('FINANCE_OFFICER', 'CREATE')).toBe(false);
    expect(canCustomers('FINANCE_OFFICER', 'UPDATE')).toBe(false);
    expect(canCustomers('SALES_AGENT', 'CREATE')).toBe(true);
    expect(canCustomers(undefined, 'READ')).toBe(false);
  });
});

describe('destinations (AIRPORTS) permissions', () => {
  it('every role has an AIRPORTS entry that matches the backend matrix', () => {
    for (const role of Object.keys(PERMISSION_MATRIX) as Role[]) {
      const ui = (PERMISSIONS[role] as Record<string, readonly string[]>).AIRPORTS;
      expect([role, ui && [...ui].sort()]).toEqual([role, [...(PERMISSION_MATRIX[role].AIRPORTS ?? [])].sort()]);
    }
  });

  it('only ADMIN may add or edit destinations; everyone reads them', () => {
    expect(can('ADMIN', 'AIRPORTS' as Area, 'CREATE')).toBe(true);
    expect(can('ADMIN', 'AIRPORTS' as Area, 'UPDATE')).toBe(true);
    for (const role of ['MANAGER', 'SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'] as const) {
      expect([role, can(role, 'AIRPORTS' as Area, 'READ'), can(role, 'AIRPORTS' as Area, 'UPDATE')]).toEqual([role, true, false]);
    }
  });
});
