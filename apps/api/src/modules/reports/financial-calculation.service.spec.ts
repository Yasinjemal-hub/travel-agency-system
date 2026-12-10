import { Test, TestingModule } from '@nestjs/testing';
import { PaymentStatus, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FinancialCalculationService } from './financial-calculation.service';

const D = Prisma.Decimal;

describe('FinancialCalculationService', () => {
  let service: FinancialCalculationService;
  let mockPrisma: any;

  beforeEach(async () => {
    mockPrisma = {
      sale: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      payment: {
        findMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinancialCalculationService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<FinancialCalculationService>(FinancialCalculationService);
  });

  it('returns empty object when no sales match filters', async () => {
    mockPrisma.sale.findMany.mockResolvedValue([]);

    const result = await service.getFinancialSummary({ currency: 'USD' });

    expect(result).toEqual({});
    expect(mockPrisma.payment.findMany).not.toHaveBeenCalled();
  });

  it('filters sales by date range and agent and aggregates financials', async () => {
    mockPrisma.sale.findMany.mockResolvedValue([
      {
        id: 's-10',
        reference: 'SAL-2026-00010',
        currency: 'ETB',
        amountDue: new D('50000.00'),
        ticketStatus: TicketStatus.PAID,
        saleDate: new Date('2026-11-01'),
        salesAgentId: 'agent-1',
        customerId: 'cust-1',
      },
      {
        id: 's-11',
        reference: 'SAL-2026-00011',
        currency: 'ETB',
        amountDue: new D('30000.00'),
        ticketStatus: TicketStatus.RESERVED,
        saleDate: new Date('2026-11-05'),
        salesAgentId: 'agent-1',
        customerId: 'cust-2',
      },
    ]);

    mockPrisma.payment.findMany.mockResolvedValue([
      {
        id: 'p-10',
        paymentReference: 'PAY-2026-00010',
        saleId: 's-10',
        currency: 'ETB',
        amount: new D('50000.00'),
        status: PaymentStatus.CONFIRMED,
        isRefund: false,
        refundOfId: null,
        paidAt: new Date('2026-11-01'),
        method: 'BANK_TRANSFER',
      },
    ]);

    const result = await service.getFormattedFinancialSummary({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      salesAgentId: 'agent-1',
    });

    expect(mockPrisma.sale.findMany).toHaveBeenCalledWith({
      where: {
        saleDate: {
          gte: new Date('2026-11-01'),
          lte: new Date('2026-11-30'),
        },
        salesAgentId: 'agent-1',
      },
      select: expect.any(Object),
    });

    expect(result['ETB']).toBeDefined();
    expect(result['ETB'].validSalesCount).toBe(2);
    expect(result['ETB'].validSalesAmount).toBe('80000.00');
    expect(result['ETB'].netCollectedAmount).toBe('50000.00');
    expect(result['ETB'].totalOutstandingAmount).toBe('30000.00');
    expect(result['ETB'].fullyPaidCount).toBe(1);
    expect(result['ETB'].unpaidCount).toBe(1);
  });

  it('gets detailed breakdown for a single sale', async () => {
    mockPrisma.sale.findUnique.mockResolvedValue({
      id: 'sale-99',
      reference: 'SAL-99',
      currency: 'ETB',
      amountDue: new D('120000.00'),
      ticketStatus: TicketStatus.PAYMENT_PENDING,
    });

    mockPrisma.payment.findMany.mockResolvedValue([
      {
        id: 'pay-99',
        paymentReference: 'PAY-99',
        saleId: 'sale-99',
        currency: 'ETB',
        amount: new D('70000.00'),
        status: PaymentStatus.CONFIRMED,
        isRefund: false,
      },
    ]);

    const breakdown = await service.getSaleBreakdown('sale-99');

    expect(breakdown.category).toBe('PARTIALLY_PAID');
    expect(breakdown.amountDue.toFixed(2)).toBe('120000.00');
    expect(breakdown.netPaid.toFixed(2)).toBe('70000.00');
    expect(breakdown.outstanding.toFixed(2)).toBe('50000.00');
  });
});
