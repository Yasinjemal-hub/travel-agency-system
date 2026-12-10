import { Prisma } from '@prisma/client';
import { addCurrencyTotal, currencyList, currencyListText, CurrencyTotals, primaryCurrency } from './reports.service';

/** SAL-10: totals in different currencies are kept apart, never added together or overwritten. */
describe('per-currency report totals', () => {
  it('keeps every currency of one entity (the old Map overwrote all but the last)', () => {
    const map = new Map<string, CurrencyTotals>();
    addCurrencyTotal(map, 'c1', 'ETB', 3, new Prisma.Decimal('1200.50'), new Date('2026-01-01'));
    addCurrencyTotal(map, 'c1', 'USD', 1, new Prisma.Decimal('300'), new Date('2026-03-01'));
    const t = map.get('c1')!;
    expect(t.count).toBe(4);
    expect(t.last).toEqual(new Date('2026-03-01'));
    expect(currencyList(t)).toEqual([
      { currency: 'ETB', count: 3, total: '1200.50' },
      { currency: 'USD', count: 1, total: '300.00' },
    ]);
    expect(currencyListText(currencyList(t))).toBe('1200.50 ETB; 300.00 USD');
  });

  it('headline currency is the one with most bookings, never a mixed sum', () => {
    const map = new Map<string, CurrencyTotals>();
    addCurrencyTotal(map, 'a', 'USD', 5, new Prisma.Decimal(500), null);
    addCurrencyTotal(map, 'a', 'ETB', 2, new Prisma.Decimal(90000), null);
    const p = primaryCurrency(map.get('a')!)!;
    expect(p.currency).toBe('USD');
    expect(p.total.toString()).toBe('500');
  });

  it('ties prefer ETB; a null amount counts as zero', () => {
    const map = new Map<string, CurrencyTotals>();
    addCurrencyTotal(map, 'a', 'USD', 1, null, null);
    addCurrencyTotal(map, 'a', 'ETB', 1, undefined, null);
    expect(primaryCurrency(map.get('a')!)!.currency).toBe('ETB');
    expect(currencyList(map.get('a')!)[1].total).toBe('0.00');
  });
});
