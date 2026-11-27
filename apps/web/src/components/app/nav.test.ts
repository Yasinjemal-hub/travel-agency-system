import { describe, expect, it } from 'vitest';
import { visibleNav } from './nav';

const WORK = ['/customers', '/inquiries', '/sales', '/support', '/inbox'];

describe('visibleNav', () => {
  it('every staff role sees the five Work items in this order', () => {
    for (const role of ['ADMIN', 'MANAGER', 'SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'] as const) {
      const work = visibleNav(role).find((g) => g.label === 'Work');
      expect([role, work?.items.map((i) => i.to)]).toEqual([role, WORK]);
    }
  });

  it('does not return groups that have nothing to show', () => {
    for (const g of visibleNav('ADMIN')) expect(g.items.length).toBeGreaterThan(0);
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
