import { PaymentStatus, Prisma, TicketStatus } from '@prisma/client';
import {
  aggregateFinancials,
  calculateSaleFinancialBreakdown,
  FinancialPaymentItem,
  FinancialSaleItem,
  formatCurrencyFinancialSummary,
} from './financial-summary';

const D = Prisma.Decimal;

describe('FinancialSummary Pure Calculation Engine', () => {
  describe('calculateSaleFinancialBreakdown', () => {
    it('correctly calculates an unpaid sale with no payments', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-1',
        reference: 'SAL-2026-00001',
        currency: 'ETB',
        amountDue: new D('50000.00'),
        ticketStatus: TicketStatus.RESERVED,
      };

      const result = calculateSaleFinancialBreakdown(sale, []);

      expect(result.category).toBe('UNPAID');
      expect(result.amountDue.toFixed(2)).toBe('50000.00');
      expect(result.grossReceived.toFixed(2)).toBe('0.00');
      expect(result.refunded.toFixed(2)).toBe('0.00');
      expect(result.netPaid.toFixed(2)).toBe('0.00');
      expect(result.outstanding.toFixed(2)).toBe('50000.00');
    });

    it('correctly calculates a partially paid sale with pending and confirmed payments', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-2',
        reference: 'SAL-2026-00002',
        currency: 'ETB',
        amountDue: new D('100000.00'),
        ticketStatus: TicketStatus.PAYMENT_PENDING,
      };

      const payments: FinancialPaymentItem[] = [
        {
          id: 'pay-1',
          paymentReference: 'PAY-2026-00001',
          saleId: 'sale-2',
          currency: 'ETB',
          amount: new D('40000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
        {
          id: 'pay-2',
          paymentReference: 'PAY-2026-00002',
          saleId: 'sale-2',
          currency: 'ETB',
          amount: new D('20000.00'),
          status: PaymentStatus.PENDING,
          isRefund: false,
        },
      ];

      const result = calculateSaleFinancialBreakdown(sale, payments);

      expect(result.category).toBe('PARTIALLY_PAID');
      expect(result.amountDue.toFixed(2)).toBe('100000.00');
      expect(result.grossReceived.toFixed(2)).toBe('40000.00'); // only confirmed counts
      expect(result.netPaid.toFixed(2)).toBe('40000.00');
      expect(result.pending.toFixed(2)).toBe('20000.00');
      expect(result.outstanding.toFixed(2)).toBe('60000.00'); // 100k - 40k
    });

    it('correctly calculates a fully paid sale', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-3',
        reference: 'SAL-2026-00003',
        currency: 'ETB',
        amountDue: new D('75000.50'),
        ticketStatus: TicketStatus.PAID,
      };

      const payments: FinancialPaymentItem[] = [
        {
          id: 'pay-3',
          paymentReference: 'PAY-2026-00003',
          saleId: 'sale-3',
          currency: 'ETB',
          amount: new D('75000.50'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
      ];

      const result = calculateSaleFinancialBreakdown(sale, payments);

      expect(result.category).toBe('FULLY_PAID');
      expect(result.amountDue.toFixed(2)).toBe('75000.50');
      expect(result.netPaid.toFixed(2)).toBe('75000.50');
      expect(result.outstanding.toFixed(2)).toBe('0.00');
    });

    it('correctly handles a sale with a partial refund', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-4',
        reference: 'SAL-2026-00004',
        currency: 'ETB',
        amountDue: new D('80000.00'),
        ticketStatus: TicketStatus.PAYMENT_PENDING,
      };

      const payments: FinancialPaymentItem[] = [
        {
          id: 'pay-4',
          paymentReference: 'PAY-2026-00004',
          saleId: 'sale-4',
          currency: 'ETB',
          amount: new D('80000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
        {
          id: 'pay-5-refund',
          paymentReference: 'PAY-2026-00005',
          saleId: 'sale-4',
          currency: 'ETB',
          amount: new D('-30000.00'), // negative row
          status: PaymentStatus.CONFIRMED,
          isRefund: true,
          refundOfId: 'pay-4',
        },
      ];

      const result = calculateSaleFinancialBreakdown(sale, payments);

      expect(result.category).toBe('PARTIALLY_PAID');
      expect(result.grossReceived.toFixed(2)).toBe('80000.00');
      expect(result.refunded.toFixed(2)).toBe('30000.00');
      expect(result.netPaid.toFixed(2)).toBe('50000.00');
      expect(result.outstanding.toFixed(2)).toBe('30000.00');
    });

    it('correctly handles a 100% fully refunded payment', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-5',
        reference: 'SAL-2026-00005',
        currency: 'ETB',
        amountDue: new D('60000.00'),
        ticketStatus: TicketStatus.REFUNDED,
      };

      const payments: FinancialPaymentItem[] = [
        {
          id: 'pay-6',
          paymentReference: 'PAY-2026-00006',
          saleId: 'sale-5',
          currency: 'ETB',
          amount: new D('60000.00'),
          status: PaymentStatus.REFUNDED, // marked REFUNDED once 100% reversed
          isRefund: false,
        },
        {
          id: 'pay-7-refund',
          paymentReference: 'PAY-2026-00007',
          saleId: 'sale-5',
          currency: 'ETB',
          amount: new D('-60000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: true,
          refundOfId: 'pay-6',
        },
      ];

      const result = calculateSaleFinancialBreakdown(sale, payments);

      expect(result.category).toBe('CANCELLED'); // a refunded booking is closed: nothing is owed on it
      expect(result.grossReceived.toFixed(2)).toBe('60000.00');
      expect(result.refunded.toFixed(2)).toBe('60000.00');
      expect(result.netPaid.toFixed(2)).toBe('0.00');
      expect(result.outstanding.toFixed(2)).toBe('0.00');
    });

    it('voids outstanding balance on a cancelled sale', () => {
      const sale: FinancialSaleItem = {
        id: 'sale-6',
        reference: 'SAL-2026-00006',
        currency: 'ETB',
        amountDue: new D('90000.00'),
        ticketStatus: TicketStatus.CANCELLED,
      };

      const payments: FinancialPaymentItem[] = [
        {
          id: 'pay-8',
          paymentReference: 'PAY-2026-00008',
          saleId: 'sale-6',
          currency: 'ETB',
          amount: new D('10000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
      ];

      const result = calculateSaleFinancialBreakdown(sale, payments);

      expect(result.category).toBe('CANCELLED');
      expect(result.outstanding.toFixed(2)).toBe('0.00'); // no receivable debt on cancelled booking
      expect(result.netPaid.toFixed(2)).toBe('10000.00');
    });
  });

  describe('aggregateFinancials', () => {
    it('accurately groups and aggregates figures across all 8 criteria', () => {
      const sales: FinancialSaleItem[] = [
        // 1. Unpaid sale (50,000)
        {
          id: 's1',
          reference: 'SAL-01',
          currency: 'ETB',
          amountDue: new D('50000.00'),
          ticketStatus: TicketStatus.RESERVED,
        },
        // 2. Partially paid sale (100,000 due, 40,000 paid, 60,000 outstanding)
        {
          id: 's2',
          reference: 'SAL-02',
          currency: 'ETB',
          amountDue: new D('100000.00'),
          ticketStatus: TicketStatus.PAYMENT_PENDING,
        },
        // 3. Fully paid sale (80,000 due, 80,000 paid)
        {
          id: 's3',
          reference: 'SAL-03',
          currency: 'ETB',
          amountDue: new D('80000.00'),
          ticketStatus: TicketStatus.PAID,
        },
        // 4. Cancelled sale (30,000 due, 0 paid)
        {
          id: 's4',
          reference: 'SAL-04',
          currency: 'ETB',
          amountDue: new D('30000.00'),
          ticketStatus: TicketStatus.CANCELLED,
        },
      ];

      const payments: FinancialPaymentItem[] = [
        // Paid on s2
        {
          id: 'p1',
          paymentReference: 'PAY-01',
          saleId: 's2',
          currency: 'ETB',
          amount: new D('40000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
        // Paid on s3
        {
          id: 'p2',
          paymentReference: 'PAY-02',
          saleId: 's3',
          currency: 'ETB',
          amount: new D('80000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
        // Pending on s1
        {
          id: 'p3',
          paymentReference: 'PAY-03',
          saleId: 's1',
          currency: 'ETB',
          amount: new D('15000.00'),
          status: PaymentStatus.PENDING,
          isRefund: false,
        },
      ];

      const result = aggregateFinancials(sales, payments);
      const etb = result['ETB'];

      // 1. Total valid sales (s1, s2, s3 = 230,000. Total sales including cancelled = 260,000)
      expect(etb.totalSalesCount).toBe(4);
      expect(etb.totalSalesAmount.toFixed(2)).toBe('260000.00');
      expect(etb.validSalesCount).toBe(3);
      expect(etb.validSalesAmount.toFixed(2)).toBe('230000.00');

      // 2. Successfully collected payments (p1 + p2 = 120,000)
      expect(etb.grossCollectedAmount.toFixed(2)).toBe('120000.00');
      expect(etb.totalRefundedAmount.toFixed(2)).toBe('0.00');
      expect(etb.netCollectedAmount.toFixed(2)).toBe('120000.00');

      // 3. Outstanding balances (s1: 50,000 + s2: 60,000 = 110,000)
      expect(etb.totalOutstandingAmount.toFixed(2)).toBe('110000.00');

      // 4. Partially paid sales
      expect(etb.partiallyPaidCount).toBe(1);
      expect(etb.partiallyPaidAmountDue.toFixed(2)).toBe('100000.00');
      expect(etb.partiallyPaidNetPaid.toFixed(2)).toBe('40000.00');
      expect(etb.partiallyPaidOutstanding.toFixed(2)).toBe('60000.00');

      // 5. Fully paid sales
      expect(etb.fullyPaidCount).toBe(1);
      expect(etb.fullyPaidAmountDue.toFixed(2)).toBe('80000.00');
      expect(etb.fullyPaidNetPaid.toFixed(2)).toBe('80000.00');

      // 6. Unpaid sales
      expect(etb.unpaidCount).toBe(1);
      expect(etb.unpaidAmountDue.toFixed(2)).toBe('50000.00');

      // 7. Cancelled sales
      expect(etb.cancelledCount).toBe(1);
      expect(etb.cancelledAmountDue.toFixed(2)).toBe('30000.00');

      // 8. Pending & payment row counts
      expect(etb.totalConfirmedPaymentsCount).toBe(2);
      expect(etb.pendingPaymentsCount).toBe(1);
      expect(etb.pendingPaymentsAmount.toFixed(2)).toBe('15000.00');
    });

    it('strictly isolates currencies without mixing', () => {
      const sales: FinancialSaleItem[] = [
        {
          id: 's-etb',
          reference: 'SAL-ETB',
          currency: 'ETB',
          amountDue: new D('50000.00'),
          ticketStatus: TicketStatus.PAID,
        },
        {
          id: 's-usd',
          reference: 'SAL-USD',
          currency: 'USD',
          amountDue: new D('1200.00'),
          ticketStatus: TicketStatus.PAID,
        },
      ];

      const payments: FinancialPaymentItem[] = [
        {
          id: 'p-etb',
          paymentReference: 'PAY-ETB',
          saleId: 's-etb',
          currency: 'ETB',
          amount: new D('50000.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
        {
          id: 'p-usd',
          paymentReference: 'PAY-USD',
          saleId: 's-usd',
          currency: 'USD',
          amount: new D('1200.00'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
      ];

      const result = aggregateFinancials(sales, payments);

      expect(Object.keys(result).sort()).toEqual(['ETB', 'USD']);

      expect(result['ETB'].validSalesAmount.toFixed(2)).toBe('50000.00');
      expect(result['ETB'].netCollectedAmount.toFixed(2)).toBe('50000.00');

      expect(result['USD'].validSalesAmount.toFixed(2)).toBe('1200.00');
      expect(result['USD'].netCollectedAmount.toFixed(2)).toBe('1200.00');
    });

    it('formats results to 2 decimal places properly', () => {
      const sales: FinancialSaleItem[] = [
        {
          id: 's1',
          reference: 'SAL-01',
          currency: 'USD',
          amountDue: new D('199.99'),
          ticketStatus: TicketStatus.PAID,
        },
      ];
      const payments: FinancialPaymentItem[] = [
        {
          id: 'p1',
          paymentReference: 'PAY-01',
          saleId: 's1',
          currency: 'USD',
          amount: new D('199.99'),
          status: PaymentStatus.CONFIRMED,
          isRefund: false,
        },
      ];

      const summary = aggregateFinancials(sales, payments)['USD'];
      const formatted = formatCurrencyFinancialSummary(summary);

      expect(formatted.validSalesAmount).toBe('199.99');
      expect(formatted.netCollectedAmount).toBe('199.99');
      expect(formatted.totalOutstandingAmount).toBe('0.00');
    });
  });
});
