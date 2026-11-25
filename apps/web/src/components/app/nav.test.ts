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
});
