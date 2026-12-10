/**
 * UI-side copy of the backend permission matrix (apps/api/src/common/constants/permissions.matrix.ts) for the areas
 * the staff screens use. It only decides which actions to show; the backend still enforces every request.
 * permissions.test.ts fails if the two drift apart.
 */
export type Role = 'ADMIN' | 'MANAGER' | 'SALES_AGENT' | 'SUPPORT_AGENT' | 'FINANCE_OFFICER';
export type Action = 'CREATE' | 'READ' | 'UPDATE' | 'DELETE' | 'EXECUTE';
export type Area = 'CUSTOMERS' | 'INQUIRIES' | 'SALES' | 'PAYMENTS' | 'SUPPORT' | 'CONVERSATIONS' | 'TELEGRAM_SEND' | 'USERS_AUDIT' | 'AIRPORTS' | 'TEMPLATES_SETTINGS' | 'BROADCASTS' | 'INTEGRATIONS';

export const PERMISSIONS: Record<Role, Record<Area, readonly Action[]>> = {
  ADMIN: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    SALES: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    PAYMENTS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    CONVERSATIONS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    TELEGRAM_SEND: ['EXECUTE'],
    USERS_AUDIT: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    AIRPORTS: ['CREATE', 'READ', 'UPDATE'],
    TEMPLATES_SETTINGS: ['CREATE', 'READ', 'UPDATE', 'DELETE'],
    BROADCASTS: ['EXECUTE'],
    INTEGRATIONS: ['READ', 'UPDATE'],
  },
  MANAGER: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE'],
    SALES: ['CREATE', 'READ', 'UPDATE'],
    PAYMENTS: ['READ'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE'],
    CONVERSATIONS: ['CREATE', 'READ', 'UPDATE'],
    TELEGRAM_SEND: ['EXECUTE'],
    USERS_AUDIT: ['READ'],
    AIRPORTS: ['READ'],
    TEMPLATES_SETTINGS: ['READ'],
    BROADCASTS: ['EXECUTE'],
    INTEGRATIONS: ['READ', 'UPDATE'],
  },
  SALES_AGENT: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['CREATE', 'READ', 'UPDATE'],
    SALES: ['CREATE', 'READ', 'UPDATE'],
    PAYMENTS: ['CREATE', 'READ'],
    SUPPORT: ['CREATE', 'READ'],
    CONVERSATIONS: ['CREATE', 'READ', 'UPDATE'],
    TELEGRAM_SEND: ['EXECUTE'],
    USERS_AUDIT: [],
    AIRPORTS: ['READ'],
    TEMPLATES_SETTINGS: [],
    BROADCASTS: [],
    INTEGRATIONS: [],
  },
  SUPPORT_AGENT: {
    CUSTOMERS: ['CREATE', 'READ', 'UPDATE'],
    INQUIRIES: ['READ'],
    SALES: ['READ'],
    PAYMENTS: ['READ'],
    SUPPORT: ['CREATE', 'READ', 'UPDATE'],
    CONVERSATIONS: ['CREATE', 'READ', 'UPDATE'],
    TELEGRAM_SEND: ['EXECUTE'],
    USERS_AUDIT: [],
    AIRPORTS: ['READ'],
    TEMPLATES_SETTINGS: [],
    BROADCASTS: [],
    INTEGRATIONS: [],
  },
  FINANCE_OFFICER: {
    CUSTOMERS: ['READ'],
    INQUIRIES: ['READ'],
    SALES: ['READ'],
    PAYMENTS: ['CREATE', 'READ', 'UPDATE'],
    SUPPORT: ['READ'],
    CONVERSATIONS: ['READ'],
    TELEGRAM_SEND: [],
    USERS_AUDIT: [],
    AIRPORTS: ['READ'],
    TEMPLATES_SETTINGS: [],
    BROADCASTS: [],
    INTEGRATIONS: [],
  },
};

export function can(role: Role | undefined | null, area: Area, action: Action): boolean {
  return !!role && (PERMISSIONS[role]?.[area]?.includes(action) ?? false);
}

/** Kept for the customer screens. */
export const CUSTOMER_PERMISSIONS: Record<Role, readonly Action[]> = Object.fromEntries(
  (Object.keys(PERMISSIONS) as Role[]).map((r) => [r, PERMISSIONS[r].CUSTOMERS]),
) as Record<Role, readonly Action[]>;

export function canCustomers(role: Role | undefined | null, action: Action): boolean {
  return can(role, 'CUSTOMERS', action);
}

/** Who may own inquiries and sales, and who may be assigned support cases (mirrors the API's checks). */
export const SALES_ROLES: readonly Role[] = ['SALES_AGENT', 'MANAGER'];
export const SUPPORT_ASSIGNEE_ROLES: readonly Role[] = ['SUPPORT_AGENT', 'MANAGER', 'ADMIN'];
/** Who can be a customer's account agent (mirrors CUSTOMER_AGENT_ROLES in the API). */
export const CUSTOMER_AGENT_ROLES: readonly Role[] = ['SALES_AGENT', 'SUPPORT_AGENT', 'MANAGER'];
/** Sales and support agents claim / release their own customers; admins and managers assign anyone. */
export const isCustomerAgentRole = (role: Role | undefined | null) => role === 'SALES_AGENT' || role === 'SUPPORT_AGENT';
/** E-mailing a customer: admins and managers always; agents only their own customers (the API enforces the same rule). */
export const canEmailCustomer = (role: Role | undefined | null, userId: string | undefined, assignedAgentId: string | null | undefined) =>
  role === 'ADMIN' || role === 'MANAGER' || (isCustomerAgentRole(role) && !!userId && assignedAgentId === userId);

/** Managers and administrators may reopen closed / cancelled records and work anyone's inquiry. */
export const isManagerial = (role: Role | undefined | null) => role === 'ADMIN' || role === 'MANAGER';
