import { UserRole } from '@prisma/client';

export type PermissionAction = 'CREATE' | 'READ' | 'UPDATE' | 'DELETE' | 'EXECUTE';

export type ResourceArea =
  | 'CUSTOMERS'
  | 'INQUIRIES'
  | 'SALES'
  | 'PAYMENTS'
  | 'AIRPORTS'
  | 'SUPPORT'
  | 'TELEGRAM_SEND'
  | 'BROADCASTS'
  | 'TEMPLATES_SETTINGS'
  | 'REPORTS'
  | 'USERS_AUDIT';

/**
 * Table 3.8a – Permission matrix
 * C = CREATE, R = READ, U = UPDATE, D = DELETE/DEACTIVATE
 */
export const PERMISSION_MATRIX: Record<
  UserRole,
  Partial<Record<ResourceArea, PermissionAction[]>>
> = {
  ADMIN: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    SALES: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    PAYMENTS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    AIRPORTS: ['CREATE', 'READ', 'UPDATE'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    TELEGRAM_SEND: ['EXECUTE'],
    BROADCASTS: ['EXECUTE'],
    TEMPLATES_SETTINGS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    REPORTS: ['READ'],
    USERS_AUDIT: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
  },
  MANAGER: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE'],
    SALES: ['CREATE', 'READ', 'UPDATE'],
    PAYMENTS: ['READ'],
    AIRPORTS: ['READ'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE'],
    TELEGRAM_SEND: ['EXECUTE'],
    BROADCASTS: ['EXECUTE'],
    TEMPLATES_SETTINGS: ['READ'],
    REPORTS: ['READ'],
    USERS_AUDIT: ['READ'], // read audit only
  },
  SALES_AGENT: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE'], // own / unassigned
    SALES: ['CREATE', 'READ', 'UPDATE'],     // own
    PAYMENTS: ['CREATE', 'READ'],
    AIRPORTS: ['READ'],
    SUPPORT: ['CREATE', 'READ'],
    TELEGRAM_SEND: ['EXECUTE'],
    BROADCASTS: [],
    TEMPLATES_SETTINGS: [],
    REPORTS: ['READ'], // own activity
    USERS_AUDIT: [],
  },
  SUPPORT_AGENT: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['READ'],
    SALES: ['READ'],
    PAYMENTS: ['READ'],
    AIRPORTS: ['READ'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE'], // assigned / unassigned
    TELEGRAM_SEND: ['EXECUTE'],
    BROADCASTS: [],
    TEMPLATES_SETTINGS: [],
    REPORTS: ['READ'], // support reports
    USERS_AUDIT: [],
  },
  FINANCE_OFFICER: {
    CUSTOMERS: ['READ'],
    INQUIRIES: ['READ'],
    SALES: ['READ'],
    PAYMENTS: ['CREATE', 'READ', 'UPDATE'],
    AIRPORTS: ['READ'],
    SUPPORT: ['READ'],
    TELEGRAM_SEND: [],
    BROADCASTS: [],
    TEMPLATES_SETTINGS: [],
    REPORTS: ['READ'], // financial reports
    USERS_AUDIT: [],
  },
};

export function hasPermission(
  role: UserRole,
  area: ResourceArea,
  action: PermissionAction,
): boolean {
  const permissions = PERMISSION_MATRIX[role]?.[area];
  if (!permissions) return false;
  return permissions.includes(action);
}

