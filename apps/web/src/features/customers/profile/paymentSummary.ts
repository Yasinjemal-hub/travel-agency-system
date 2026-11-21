import type { CustomerDetail, PaymentSummaryRow } from '../types';

export interface PaymentLine extends PaymentSummaryRow {
  saleReference: string;
}

/** Every payment on the sales the profile returned, newest first. */
export function paymentLines(c: Pick<CustomerDetail, 'sales'>): PaymentLine[] {
  return c.sales
    .flatMap((s) => (s.payments ?? []).map((p) => ({ ...p, saleReference: s.reference })))
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
}

/**
 * Total amount spent, per currency (amounts in different currencies are never added together).
 * Only CONFIRMED rows count: pending, failed and cancelled money was not received. Refund rows are negative, so a
 * confirmed refund reduces the total.
 */
export function totalSpentByCurrency(lines: PaymentSummaryRow[]): Array<{ currency: string; amount: number }> {
  const totals = new Map<string, number>();
  for (const p of lines) {
    if (p.status !== 'CONFIRMED') continue;
    const cents = Math.round(Number(p.amount) * 100);
    if (!Number.isFinite(cents)) continue;
    totals.set(p.currency, (totals.get(p.currency) ?? 0) + cents);
  }
  return [...totals].map(([currency, cents]) => ({ currency, amount: cents / 100 })).sort((a, b) => a.currency.localeCompare(b.currency));
}

export const formatAmount = (amount: number, currency: string) =>
  `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)} ${currency}`;
