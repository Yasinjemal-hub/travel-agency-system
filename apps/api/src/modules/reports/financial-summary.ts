import { PaymentStatus, Prisma, TicketStatus } from '@prisma/client';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;

export interface FinancialSaleItem {
  id: string;
  reference: string;
  currency: string;
  amountDue: Prisma.Decimal.Value;
  ticketStatus: TicketStatus;
  saleDate?: Date | string | null;
  salesAgentId?: string | null;
  customerId?: string | null;
}

export interface FinancialPaymentItem {
  id: string;
  paymentReference: string;
  saleId: string;
  currency: string;
  amount: Prisma.Decimal.Value;
  status: PaymentStatus;
  isRefund: boolean;
  refundOfId?: string | null;
  paidAt?: Date | string | null;
  method?: string | null;
}

export type FinancialSaleCategory = 'UNPAID' | 'PARTIALLY_PAID' | 'FULLY_PAID' | 'CANCELLED';

export interface SaleFinancialBreakdown {
  saleId: string;
  reference: string;
  currency: string;
  ticketStatus: TicketStatus;
  category: FinancialSaleCategory;
  amountDue: Dec;
  grossReceived: Dec;
  refunded: Dec;
  netPaid: Dec;
  pending: Dec;
  outstanding: Dec;
}

export interface CurrencyFinancialSummary {
  currency: string;

  // 1. Total sales & valid sales
  totalSalesCount: number;
  totalSalesAmount: Dec;
  validSalesCount: number;
  validSalesAmount: Dec;

  // 2. Successfully collected payments
  grossCollectedAmount: Dec;
  totalRefundedAmount: Dec;
  netCollectedAmount: Dec;

  // 3. Outstanding balances on valid sales
  totalOutstandingAmount: Dec;

  // 4. Partially paid sales
  partiallyPaidCount: number;
  partiallyPaidAmountDue: Dec;
  partiallyPaidNetPaid: Dec;
  partiallyPaidOutstanding: Dec;

  // 5. Fully paid sales
  fullyPaidCount: number;
  fullyPaidAmountDue: Dec;
  fullyPaidNetPaid: Dec;

  // 6. Unpaid sales
  unpaidCount: number;
  unpaidAmountDue: Dec;

  // 7. Cancelled sales
  cancelledCount: number;
  cancelledAmountDue: Dec;
  cancelledNetPaid: Dec;

  // 8. Refunded and reversed payments
  totalConfirmedPaymentsCount: number;
  totalRefundRowsCount: number;
  fullyRefundedPaymentsCount: number;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: Dec;
}

export interface FormattedCurrencyFinancialSummary {
  currency: string;
  totalSalesCount: number;
  totalSalesAmount: string;
  validSalesCount: number;
  validSalesAmount: string;
  grossCollectedAmount: string;
  totalRefundedAmount: string;
  netCollectedAmount: string;
  totalOutstandingAmount: string;
  partiallyPaidCount: number;
  partiallyPaidAmountDue: string;
  partiallyPaidNetPaid: string;
  partiallyPaidOutstanding: string;
  fullyPaidCount: number;
  fullyPaidAmountDue: string;
  fullyPaidNetPaid: string;
  unpaidCount: number;
  unpaidAmountDue: string;
  cancelledCount: number;
  cancelledAmountDue: string;
  cancelledNetPaid: string;
  totalConfirmedPaymentsCount: number;
  totalRefundRowsCount: number;
  fullyRefundedPaymentsCount: number;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: string;
}

export const DecZero = () => new D(0);

export function toMoney(v: Prisma.Decimal.Value | null | undefined): string {
  if (v === null || v === undefined) return '0.00';
  return new D(v).toFixed(2);
}

/**
 * Calculates financial breakdown for a single sale with its associated payments.
 */
export function calculateSaleFinancialBreakdown(
  sale: FinancialSaleItem,
  payments: FinancialPaymentItem[],
): SaleFinancialBreakdown {
  const amountDue = new D(sale.amountDue);
  let grossReceived = DecZero();
  let refunded = DecZero();
  let pending = DecZero();

  for (const p of payments) {
    if (p.saleId !== sale.id) continue;
    const amount = new D(p.amount);

    if (p.isRefund) {
      if (p.status === PaymentStatus.CONFIRMED) {
        // Refund rows in the ledger are negative numbers (e.g. -500.00); negate to positive magnitude
        refunded = refunded.add(amount.isNegative() ? amount.neg() : amount);
      }
    } else {
      if (p.status === PaymentStatus.CONFIRMED || p.status === PaymentStatus.REFUNDED) {
        grossReceived = grossReceived.add(amount);
      } else if (p.status === PaymentStatus.PENDING) {
        pending = pending.add(amount);
      }
    }
  }

  const netPaid = grossReceived.sub(refunded);
  const isClosed = sale.ticketStatus === TicketStatus.CANCELLED || sale.ticketStatus === TicketStatus.REFUNDED;

  let category: FinancialSaleCategory;
  let outstanding: Dec;

  if (isClosed) {
    category = 'CANCELLED';
    // Cancelled and refunded bookings void remaining receivable debt
    outstanding = DecZero();
  } else if (netPaid.lte(0)) {
    category = 'UNPAID';
    outstanding = amountDue;
  } else if (netPaid.lt(amountDue)) {
    category = 'PARTIALLY_PAID';
    outstanding = amountDue.sub(netPaid);
  } else {
    category = 'FULLY_PAID';
    outstanding = DecZero();
  }

  return {
    saleId: sale.id,
    reference: sale.reference,
    currency: sale.currency,
    ticketStatus: sale.ticketStatus,
    category,
    amountDue,
    grossReceived,
    refunded,
    netPaid,
    pending,
    outstanding,
  };
}

/**
 * Aggregates financial items strictly by currency, avoiding any cross-currency summation.
 */
export function aggregateFinancials(
  sales: FinancialSaleItem[],
  payments: FinancialPaymentItem[],
): Record<string, CurrencyFinancialSummary> {
  const summaries: Record<string, CurrencyFinancialSummary> = {};

  const ensureCurrency = (cur: string): CurrencyFinancialSummary => {
    if (!summaries[cur]) {
      summaries[cur] = {
        currency: cur,
        totalSalesCount: 0,
        totalSalesAmount: DecZero(),
        validSalesCount: 0,
        validSalesAmount: DecZero(),
        grossCollectedAmount: DecZero(),
        totalRefundedAmount: DecZero(),
        netCollectedAmount: DecZero(),
        totalOutstandingAmount: DecZero(),
        partiallyPaidCount: 0,
        partiallyPaidAmountDue: DecZero(),
        partiallyPaidNetPaid: DecZero(),
        partiallyPaidOutstanding: DecZero(),
        fullyPaidCount: 0,
        fullyPaidAmountDue: DecZero(),
        fullyPaidNetPaid: DecZero(),
        unpaidCount: 0,
        unpaidAmountDue: DecZero(),
        cancelledCount: 0,
        cancelledAmountDue: DecZero(),
        cancelledNetPaid: DecZero(),
        totalConfirmedPaymentsCount: 0,
        totalRefundRowsCount: 0,
        fullyRefundedPaymentsCount: 0,
        pendingPaymentsCount: 0,
        pendingPaymentsAmount: DecZero(),
      };
    }
    return summaries[cur];
  };

  // Group payments by saleId for quick lookup
  const paymentsBySale = new Map<string, FinancialPaymentItem[]>();
  for (const p of payments) {
    const list = paymentsBySale.get(p.saleId) || [];
    list.push(p);
    paymentsBySale.set(p.saleId, list);

    const s = ensureCurrency(p.currency);
    const amt = new D(p.amount);

    if (p.isRefund) {
      if (p.status === PaymentStatus.CONFIRMED) {
        s.totalRefundRowsCount++;
        const posRefund = amt.isNegative() ? amt.neg() : amt;
        s.totalRefundedAmount = s.totalRefundedAmount.add(posRefund);
      }
    } else {
      if (p.status === PaymentStatus.CONFIRMED) {
        s.totalConfirmedPaymentsCount++;
        s.grossCollectedAmount = s.grossCollectedAmount.add(amt);
      } else if (p.status === PaymentStatus.REFUNDED) {
        // Was confirmed and later fully reversed by a refund row
        s.totalConfirmedPaymentsCount++;
        s.fullyRefundedPaymentsCount++;
        s.grossCollectedAmount = s.grossCollectedAmount.add(amt);
      } else if (p.status === PaymentStatus.PENDING) {
        s.pendingPaymentsCount++;
        s.pendingPaymentsAmount = s.pendingPaymentsAmount.add(amt);
      }
    }
  }

  // Calculate net collected = grossCollected - totalRefunded
  for (const cur of Object.keys(summaries)) {
    summaries[cur].netCollectedAmount = summaries[cur].grossCollectedAmount.sub(summaries[cur].totalRefundedAmount);
  }

  // Process sales
  for (const sale of sales) {
    const s = ensureCurrency(sale.currency);
    const salePayments = paymentsBySale.get(sale.id) || [];
    const breakdown = calculateSaleFinancialBreakdown(sale, salePayments);

    s.totalSalesCount++;
    s.totalSalesAmount = s.totalSalesAmount.add(breakdown.amountDue);

    if (breakdown.category === 'CANCELLED') {
      s.cancelledCount++;
      s.cancelledAmountDue = s.cancelledAmountDue.add(breakdown.amountDue);
      s.cancelledNetPaid = s.cancelledNetPaid.add(breakdown.netPaid);
    } else {
      s.validSalesCount++;
      s.validSalesAmount = s.validSalesAmount.add(breakdown.amountDue);
      s.totalOutstandingAmount = s.totalOutstandingAmount.add(breakdown.outstanding);

      if (breakdown.category === 'UNPAID') {
        s.unpaidCount++;
        s.unpaidAmountDue = s.unpaidAmountDue.add(breakdown.amountDue);
      } else if (breakdown.category === 'PARTIALLY_PAID') {
        s.partiallyPaidCount++;
        s.partiallyPaidAmountDue = s.partiallyPaidAmountDue.add(breakdown.amountDue);
        s.partiallyPaidNetPaid = s.partiallyPaidNetPaid.add(breakdown.netPaid);
        s.partiallyPaidOutstanding = s.partiallyPaidOutstanding.add(breakdown.outstanding);
      } else if (breakdown.category === 'FULLY_PAID') {
        s.fullyPaidCount++;
        s.fullyPaidAmountDue = s.fullyPaidAmountDue.add(breakdown.amountDue);
        s.fullyPaidNetPaid = s.fullyPaidNetPaid.add(breakdown.netPaid);
      }
    }
  }

  return summaries;
}

/**
 * Formats a CurrencyFinancialSummary into strings with 2 decimal places.
 */
export function formatCurrencyFinancialSummary(
  summary: CurrencyFinancialSummary,
): FormattedCurrencyFinancialSummary {
  return {
    currency: summary.currency,
    totalSalesCount: summary.totalSalesCount,
    totalSalesAmount: toMoney(summary.totalSalesAmount),
    validSalesCount: summary.validSalesCount,
    validSalesAmount: toMoney(summary.validSalesAmount),
    grossCollectedAmount: toMoney(summary.grossCollectedAmount),
    totalRefundedAmount: toMoney(summary.totalRefundedAmount),
    netCollectedAmount: toMoney(summary.netCollectedAmount),
    totalOutstandingAmount: toMoney(summary.totalOutstandingAmount),
    partiallyPaidCount: summary.partiallyPaidCount,
    partiallyPaidAmountDue: toMoney(summary.partiallyPaidAmountDue),
    partiallyPaidNetPaid: toMoney(summary.partiallyPaidNetPaid),
    partiallyPaidOutstanding: toMoney(summary.partiallyPaidOutstanding),
    fullyPaidCount: summary.fullyPaidCount,
    fullyPaidAmountDue: toMoney(summary.fullyPaidAmountDue),
    fullyPaidNetPaid: toMoney(summary.fullyPaidNetPaid),
    unpaidCount: summary.unpaidCount,
    unpaidAmountDue: toMoney(summary.unpaidAmountDue),
    cancelledCount: summary.cancelledCount,
    cancelledAmountDue: toMoney(summary.cancelledAmountDue),
    cancelledNetPaid: toMoney(summary.cancelledNetPaid),
    totalConfirmedPaymentsCount: summary.totalConfirmedPaymentsCount,
    totalRefundRowsCount: summary.totalRefundRowsCount,
    fullyRefundedPaymentsCount: summary.fullyRefundedPaymentsCount,
    pendingPaymentsCount: summary.pendingPaymentsCount,
    pendingPaymentsAmount: toMoney(summary.pendingPaymentsAmount),
  };
}
