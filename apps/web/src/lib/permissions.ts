/**
 * UI-side copy of the CUSTOMERS rows of the backend permission matrix
 * (apps/api/src/common/constants/permissions.matrix.ts). It only decides which
 * actions to show; the backend still enforces every request.
 * permissions.test.ts fails if the two drift apart.
 */
export type Role = 'ADMIN' | 'MANAGER' | 'SALES_AGENT' | 'SUPPORT_AGENT' | 'FINANCE_OFFICER';
export type Action = 'CREATE' | 'READ' | 'UPDATE' | 'DELETE';

export const CUSTOMER_PERMISSIONS: Record<Role, readonly Action[]> = {
  ADMIN: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
  MANAGER: ['CREATE', 'READ', 'UPDATE'],
  SALES_AGENT: ['CREATE', 'READ', 'UPDATE'],
  SUPPORT_AGENT: ['CREATE', 'READ', 'UPDATE'],
  FINANCE_OFFICER: ['READ'],
};

export function canCustomers(role: Role | undefined | null, action: Action): boolean {
  return !!role && (CUSTOMER_PERMISSIONS[role]?.includes(action) ?? false);
}
