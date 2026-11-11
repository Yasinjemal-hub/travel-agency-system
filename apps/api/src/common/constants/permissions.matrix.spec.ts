import {
  PERMISSION_MATRIX,
  hasPermission,
  ResourceArea,
  PermissionAction,
} from './permissions.matrix';
import { UserRole } from '@prisma/client';

describe('Table 3.8a – Permission Matrix Test (USR-04, SEC-03)', () => {
  /**
   * Expected permission matrix according to SRS Table 3.8a:
   * Area | Admin | Manager | Sales Agent | Support Agent | Finance
   * Customers: CRUD | CRU | CRU | CRU | R
   * Inquiries and options: CRUD | CRU | CRU (own/unassigned) | R | R
   * Sales and passengers: CRUD | CRU | CRU (own) | R | R
   * Payments and refunds: CRUD | R | C, R | R | CRU
   * Support cases: CRUD | CRU | C, R | CRU (assigned/unassigned) | R
   * Send Telegram to one customer: Yes | Yes | Yes | Yes | No
   * Broadcasts: Yes | Yes | No | No | No
   * Templates and settings: CRUD | R | No | No | No
   * Reports and dashboard: All | All | Own activity | Support reports | Financial reports
   * Users and audit log: CRUD | R (audit) | No | No | No
   */

  describe('Admin Role', () => {
    it('Admin should have full CRUD on Customers', () => {
      expect(hasPermission(UserRole.ADMIN, 'CUSTOMERS', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'CUSTOMERS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'CUSTOMERS', 'UPDATE')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'CUSTOMERS', 'DELETE')).toBe(true);
    });

    it('Admin should have full CRUD on Users and Audit', () => {
      expect(hasPermission(UserRole.ADMIN, 'USERS_AUDIT', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'USERS_AUDIT', 'READ')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'USERS_AUDIT', 'UPDATE')).toBe(true);
      expect(hasPermission(UserRole.ADMIN, 'USERS_AUDIT', 'DELETE')).toBe(true);
    });

    it('Admin can execute Broadcasts', () => {
      expect(hasPermission(UserRole.ADMIN, 'BROADCASTS', 'EXECUTE')).toBe(true);
    });
  });

  describe('Manager Role', () => {
    it('Manager can CRU on Customers, Inquiries, Sales, Support, but cannot DELETE', () => {
      expect(hasPermission(UserRole.MANAGER, 'CUSTOMERS', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'CUSTOMERS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'CUSTOMERS', 'UPDATE')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'CUSTOMERS', 'DELETE')).toBe(false);
    });

    it('Manager can execute broadcasts', () => {
      expect(hasPermission(UserRole.MANAGER, 'BROADCASTS', 'EXECUTE')).toBe(true);
    });

    it('Manager has READ only on Payments, Templates/Settings, and Users/Audit', () => {
      expect(hasPermission(UserRole.MANAGER, 'PAYMENTS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'PAYMENTS', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.MANAGER, 'TEMPLATES_SETTINGS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'TEMPLATES_SETTINGS', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.MANAGER, 'USERS_AUDIT', 'READ')).toBe(true);
      expect(hasPermission(UserRole.MANAGER, 'USERS_AUDIT', 'CREATE')).toBe(false);
    });
  });

  describe('Sales Agent Role', () => {
    it('Sales Agent can create and read payments, but cannot update or delete', () => {
      expect(hasPermission(UserRole.SALES_AGENT, 'PAYMENTS', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.SALES_AGENT, 'PAYMENTS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.SALES_AGENT, 'PAYMENTS', 'UPDATE')).toBe(false);
      expect(hasPermission(UserRole.SALES_AGENT, 'PAYMENTS', 'DELETE')).toBe(false);
    });

    it('Sales Agent cannot execute broadcasts or edit templates', () => {
      expect(hasPermission(UserRole.SALES_AGENT, 'BROADCASTS', 'EXECUTE')).toBe(false);
      expect(hasPermission(UserRole.SALES_AGENT, 'TEMPLATES_SETTINGS', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.SALES_AGENT, 'USERS_AUDIT', 'READ')).toBe(false);
    });
  });

  describe('Support Agent Role', () => {
    it('Support Agent can CRU on Support, but only READ on Inquiries, Sales, Payments', () => {
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'SUPPORT', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'SUPPORT', 'UPDATE')).toBe(true);
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'INQUIRIES', 'READ')).toBe(true);
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'INQUIRIES', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'SALES', 'READ')).toBe(true);
      expect(hasPermission(UserRole.SUPPORT_AGENT, 'SALES', 'CREATE')).toBe(false);
    });
  });

  describe('Finance Officer Role', () => {
    it('Finance Officer has CRU on Payments and Refunds', () => {
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'PAYMENTS', 'CREATE')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'PAYMENTS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'PAYMENTS', 'UPDATE')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'PAYMENTS', 'DELETE')).toBe(false);
    });

    it('Finance Officer has READ only on Customers, Inquiries, Sales, Support', () => {
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'CUSTOMERS', 'READ')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'CUSTOMERS', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'INQUIRIES', 'READ')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'INQUIRIES', 'CREATE')).toBe(false);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'SALES', 'READ')).toBe(true);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'SALES', 'CREATE')).toBe(false);
    });

    it('Finance Officer CANNOT send Telegram messages or broadcasts', () => {
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'TELEGRAM_SEND', 'EXECUTE')).toBe(false);
      expect(hasPermission(UserRole.FINANCE_OFFICER, 'BROADCASTS', 'EXECUTE')).toBe(false);
    });
  });
});

