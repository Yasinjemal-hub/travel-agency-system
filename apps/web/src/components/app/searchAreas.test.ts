import { describe, expect, it } from 'vitest';
import { listUrl, searchAreas } from './searchAreas';

describe('header search', () => {
  it('searches every area the role may read', () => {
    expect(searchAreas('FINANCE_OFFICER', 'hana').map((a) => a.key)).toEqual(['customers', 'inquiries', 'sales', 'support']);
    expect(searchAreas(undefined, 'hana')).toEqual([]);
  });
  it('puts the area of a typed reference number first', () => {
    expect(searchAreas('ADMIN', 'inq-2026')[0].key).toBe('inquiries');
    expect(searchAreas('ADMIN', ' SAL-2026-00001 ')[0].key).toBe('sales');
    expect(searchAreas('ADMIN', 'SUP-1')[0].key).toBe('support');
  });
  it('opens the list page with the term, safely encoded', () => {
    const [customers] = searchAreas('ADMIN', 'a');
    expect(listUrl(customers, ' +251 9&x ')).toBe('/customers?q=%2B251%209%26x');
  });
});
