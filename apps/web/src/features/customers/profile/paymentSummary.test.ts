import { describe, expect, it } from 'vitest';
import { formatAmount, paymentLines, totalSpentByCurrency } from './paymentSummary';
import type { PaymentSummaryRow } from '../types';

const p = (over: Partial<PaymentSummaryRow>): PaymentSummaryRow => ({ id: 'x', paymentReference: 'PAY-1', amount: '100.00', currency: 'ETB', method: 'CASH', status: 'CONFIRMED', isRefund: false, paidAt: '2026-11-01T00:00:00Z', ...over });

describe('total spent', () => {
  it('counts only confirmed payments', () => {
    expect(totalSpentByCurrency([p({ amount: '100.10' }), p({ amount: '50', status: 'PENDING' }), p({ amount: '70', status: 'FAILED' }), p({ amount: '9', status: 'CANCELLED' })])).toEqual([{ currency: 'ETB', amount: 100.1 }]);
  });
  it('subtracts confirmed refunds (negative rows) and never mixes currencies', () => {
    const out = totalSpentByCurrency([p({ amount: '300' }), p({ amount: '-100', isRefund: true }), p({ amount: '20', currency: 'USD' })]);
    expect(out).toEqual([{ currency: 'ETB', amount: 200 }, { currency: 'USD', amount: 20 }]);
  });
  it('avoids floating point drift', () => {
    expect(totalSpentByCurrency([p({ amount: '0.1' }), p({ amount: '0.2' })])).toEqual([{ currency: 'ETB', amount: 0.3 }]);
  });
  it('is empty with no payments', () => {
    expect(totalSpentByCurrency([])).toEqual([]);
  });
});

describe('payment lines and formatting', () => {
  it('flattens sales and sorts newest first, keeping the sale reference', () => {
    const c = { sales: [{ reference: 'SAL-1', payments: [p({ id: 'a', paidAt: '2026-11-01T00:00:00Z' })] }, { reference: 'SAL-2', payments: [p({ id: 'b', paidAt: '2026-11-05T00:00:00Z' })] }, { reference: 'SAL-3' }] } as any;
    expect(paymentLines(c).map((l) => `${l.id}:${l.saleReference}`)).toEqual(['b:SAL-2', 'a:SAL-1']);
  });
  it('formats money', () => {
    expect(formatAmount(15000.5, 'ETB')).toBe('15,000.50 ETB');
  });
});
