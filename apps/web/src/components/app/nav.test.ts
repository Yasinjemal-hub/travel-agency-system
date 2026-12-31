import { describe, expect, it } from 'vitest';
import { isActiveItem, visibleNav } from './nav';

const WORK = ['/customers', '/inquiries', '/sales', '/support', '/inbox'];

describe('visibleNav', () => {
  it('every staff role sees the five Work items in this order, and those who register customers also see Telegram contacts', () => {
    for (const role of ['ADMIN', 'MANAGER', 'SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'] as const) {
      const work = visibleNav(role).find((g) => g.label === 'Work');
      expect([role, work?.items.map((i) => i.to)]).toEqual([role, role === 'FINANCE_OFFICER' ? WORK : [...WORK, '/telegram-contacts']]);
    }
  });

  it('does not return groups that have nothing to show', () => {
    for (const g of visibleNav('ADMIN')) expect(g.items.length).toBeGreaterThan(0);
  });

  it('only Reports folds into one row, for every role', () => {
    for (const role of ['ADMIN', 'MANAGER', 'SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'] as const) {
      expect([role, visibleNav(role).filter((g) => g.foldIcon).map((g) => g.label)]).toEqual([role, ['Reports']]);
    }
  });

  it('knows which item the page belongs to', () => {
    expect(['/', '/analytics', '/analytics/overview', '/analytics/financial'].map((p) => isActiveItem('/analytics', p))).toEqual([true, true, true, false]);
    expect(['/reports/sales', '/reports/sales/x', '/reports/sales-by-airline'].map((p) => isActiveItem('/reports/sales', p))).toEqual([true, true, false]);
  });

  it('shows nothing without a signed-in role', () => {
    expect(visibleNav(undefined)).toEqual([]);
  });

  it('ADMIN and MANAGER see all groups including System Audit Logs', () => {
    for (const role of ['ADMIN', 'MANAGER'] as const) {
      const groups = visibleNav(role).map((g) => g.label);
      expect(groups).toContain('Analytics');
      expect(groups).toContain('Work');
      expect(groups).toContain('Reports');
      expect(groups).toContain('System');
    }
  });

  it('FINANCE_OFFICER sees Financial Analytics but never Audit Logs', () => {
    const nav = visibleNav('FINANCE_OFFICER');
    const analytics = nav.find((g) => g.label === 'Analytics');
    expect(analytics?.items.map((i) => i.to)).toContain('/analytics/financial');
    expect(analytics?.items.map((i) => i.to)).not.toContain('/analytics/sales-performance');
    const system = nav.find((g) => g.label === 'System');
    expect(system).toBeUndefined();
  });

  it('SUPPORT_AGENT has restricted financial views and no Audit Logs', () => {
    const nav = visibleNav('SUPPORT_AGENT');
    const analytics = nav.find((g) => g.label === 'Analytics');
    expect(analytics?.items.map((i) => i.to)).toEqual(['/analytics']);
    const reports = nav.find((g) => g.label === 'Reports');
    expect(reports?.items.map((i) => i.to)).not.toContain('/reports/revenue');
    expect(reports?.items.map((i) => i.to)).not.toContain('/reports/agents');
    expect(nav.find((g) => g.label === 'System')).toBeUndefined();
  });
});

const allLinks = (role: Parameters<typeof visibleNav>[0]) => visibleNav(role).flatMap((g) => g.items.map((i) => i.to));

describe('People and Admin menu groups', () => {
  it('Staff (/staff) shows for ADMIN and MANAGER only, under People', () => {
    for (const role of ['ADMIN', 'MANAGER'] as const) {
      const people = visibleNav(role).find((g) => g.label === 'People');
      expect([role, people?.items.map((i) => i.to)]).toEqual([role, ['/staff']]);
    }
    for (const role of ['SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'] as const) {
      expect([role, allLinks(role).includes('/staff')]).toEqual([role, false]);
    }
  });

  it('Admin group: everyone sees Destinations; templates for admin + manager (read); Settings for admin only (USR-05)', () => {
    const expected = {
      ADMIN: ['/destinations', '/admin/templates', '/admin/settings'],
      MANAGER: ['/destinations', '/admin/templates'],
      SALES_AGENT: ['/destinations'],
      SUPPORT_AGENT: ['/destinations'],
      FINANCE_OFFICER: ['/destinations'],
    } as const;
    for (const role of Object.keys(expected) as Array<keyof typeof expected>) {
      const admin = visibleNav(role).find((g) => g.label === 'Admin');
      expect([role, admin?.items.map((i) => i.to)]).toEqual([role, expected[role]]);
    }
  });
});
