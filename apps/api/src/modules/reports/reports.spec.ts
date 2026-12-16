import { Test, TestingModule } from '@nestjs/testing';
import { InquiryStatus, PaymentStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ExportService } from './export.service';
import { StandardReportsService } from './standard-reports.service';

const D = Prisma.Decimal;

describe('Reports (Service & Controller)', () => {
  let controller: ReportsController;
  let service: ReportsService;
  let mockPrisma: any;

  beforeEach(async () => {
    mockPrisma = {
      customer: {
        findMany: jest.fn(),
        count: jest.fn(),
      },
      inquiry: {
        findMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      sale: {
        findMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      payment: {
        findMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      user: {
        findMany: jest.fn(),
        count: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [
        ReportsService,
        {
          provide: ExportService,
          useValue: {
            exportCustomers: jest.fn(),
            exportInquiries: jest.fn(),
            exportSales: jest.fn(),
            exportPayments: jest.fn(),
            exportRevenue: jest.fn(),
            exportAgents: jest.fn(),
          },
        },
        { provide: StandardReportsService, useValue: { build: jest.fn() } },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    controller = module.get<ReportsController>(ReportsController);
    service = module.get<ReportsService>(ReportsService);
  });

  describe('getCustomerReport', () => {
    it('returns paginated customer records enriched with inquiry and sales totals', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-1',
          fullName: 'Abebe Bikila',
          phone: '+251911223344',
          email: 'abebe@example.com',
          nationality: 'ETH',
          isActive: true,
          createdAt: new Date('2026-01-10'),
        },
      ]);
      mockPrisma.customer.count
        .mockResolvedValueOnce(1) // total
        .mockResolvedValueOnce(1) // active
        .mockResolvedValueOnce(0); // inactive

      mockPrisma.inquiry.groupBy.mockResolvedValue([
        { customerId: 'cust-1', _count: 3 },
      ]);
      mockPrisma.sale.groupBy.mockResolvedValue([
        { customerId: 'cust-1', currency: 'ETB', _count: 2, _sum: { amountDue: new D('85000.00') } },
      ]);

      const result = await service.getCustomerReport({ page: 1, pageSize: 10 });

      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({
        id: 'cust-1',
        fullName: 'Abebe Bikila',
        totalInquiries: 3,
        totalSales: 2,
        totalSpent: '85000.00',
        currency: 'ETB',
      });
      expect(result.summary).toEqual({
        totalCustomers: 1,
        activeCustomers: 1,
        inactiveCustomers: 0,
      });
    });

    it('handles empty customer results gracefully', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);
      mockPrisma.inquiry.groupBy.mockResolvedValue([]);
      mockPrisma.sale.groupBy.mockResolvedValue([]);

      const result = await service.getCustomerReport({ page: 1, pageSize: 10 });

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });
  });

  describe('getInquiryReport', () => {
    it('filters inquiries and groups status summaries', async () => {
      mockPrisma.inquiry.findMany.mockResolvedValue([
        {
          id: 'inq-1',
          reference: 'INQ-2026-00001',
          tripType: 'RETURN',
          origin: 'ADD',
          destination: 'DXB',
          travelDate: new Date('2026-12-01'),
          status: InquiryStatus.NEW,
          channel: 'TELEGRAM',
          budget: new D('45000.00'),
          budgetCurrency: 'ETB',
          createdAt: new Date('2026-11-20'),
          customer: { id: 'c1', fullName: 'Almaz Ayana', phone: '+251922334455' },
          agent: null,
        },
      ]);
      mockPrisma.inquiry.count.mockResolvedValue(1);
      mockPrisma.inquiry.groupBy.mockResolvedValue([
        { status: InquiryStatus.NEW, _count: 1 },
      ]);

      const result = await service.getInquiryReport({}, { id: 'admin-1', role: UserRole.ADMIN });

      expect(result.data).toHaveLength(1);
      expect(result.data[0].reference).toBe('INQ-2026-00001');
      expect(result.data[0].budget).toBe('45000.00');
      expect(result.summary?.byStatus[InquiryStatus.NEW]).toBe(1);
    });

    it('scopes assignedTo when actor is SALES_AGENT', async () => {
      mockPrisma.inquiry.findMany.mockResolvedValue([]);
      mockPrisma.inquiry.count.mockResolvedValue(0);
      mockPrisma.inquiry.groupBy.mockResolvedValue([]);

      await service.getInquiryReport(
        {},
        { id: 'agent-1', role: UserRole.SALES_AGENT },
      );

      expect(mockPrisma.inquiry.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ assignedTo: 'agent-1' }),
        skip: 0,
        take: 25,
        orderBy: expect.any(Object),
        select: expect.any(Object),
      });
    });
  });

  describe('getSalesReport', () => {
    it('returns sales with formatted monetary amounts and status totals', async () => {
      mockPrisma.sale.findMany.mockResolvedValue([
        {
          id: 's-1',
          reference: 'SAL-2026-00001',
          pnr: 'ET1234',
          ticketStatus: TicketStatus.PAID,
          saleDate: new Date('2026-11-15'),
          subtotal: new D('50000.00'),
          serviceFee: new D('2000.00'),
          discount: new D('1000.00'),
          taxAmount: new D('7650.00'),
          amountDue: new D('58650.00'),
          currency: 'ETB',
          createdAt: new Date('2026-11-15'),
          customer: { id: 'c1', fullName: 'Kenenisa Bekele' },
          salesAgent: { id: 'a1', name: 'Sara Sales' },
        },
      ]);
      mockPrisma.sale.count.mockResolvedValue(1);
      mockPrisma.sale.groupBy
        .mockResolvedValueOnce([{ ticketStatus: TicketStatus.PAID, _count: 1 }])
        .mockResolvedValueOnce([{ currency: 'ETB', _sum: { amountDue: new D('58650.00') } }]);

      const result = await service.getSalesReport({}, { id: 'admin-1', role: UserRole.ADMIN });

      expect(result.data[0].amountDue).toBe('58650.00');
      expect(result.data[0].taxAmount).toBe('7650.00');
      expect(result.summary?.totalAmountDue['ETB']).toBe('58650.00');
      expect(result.summary?.byStatus[TicketStatus.PAID]).toBe(1);
    });
  });

  describe('getPaymentReport', () => {
    it('aggregates payments and computes gross, refund, and net collected figures', async () => {
      mockPrisma.payment.findMany.mockResolvedValue([
        {
          id: 'p-1',
          paymentReference: 'PAY-2026-00001',
          amount: new D('50000.00'),
          currency: 'ETB',
          method: 'BANK_TRANSFER',
          status: PaymentStatus.CONFIRMED,
          channel: 'CBE',
          referenceNo: 'TXN123456',
          paidAt: new Date('2026-11-15'),
          isRefund: false,
          confirmedAt: new Date('2026-11-15'),
          sale: { id: 's-1', reference: 'SAL-2026-00001' },
        },
        {
          id: 'p-2-refund',
          paymentReference: 'PAY-2026-00002',
          amount: new D('-10000.00'),
          currency: 'ETB',
          method: 'BANK_TRANSFER',
          status: PaymentStatus.CONFIRMED,
          channel: 'CBE',
          referenceNo: 'TXN123457',
          paidAt: new Date('2026-11-16'),
          isRefund: true,
          confirmedAt: new Date('2026-11-16'),
          sale: { id: 's-1', reference: 'SAL-2026-00001' },
        },
      ]);
      mockPrisma.payment.count.mockResolvedValue(2);
      mockPrisma.payment.groupBy.mockResolvedValue([
        { currency: 'ETB', status: PaymentStatus.CONFIRMED, isRefund: false, _count: 1, _sum: { amount: new D('50000.00') } },
        { currency: 'ETB', status: PaymentStatus.CONFIRMED, isRefund: true, _count: 1, _sum: { amount: new D('-10000.00') } },
      ]);

      const result = await service.getPaymentReport({}, { id: 'admin-1', role: UserRole.ADMIN });

      expect(result.data).toHaveLength(2);
      expect(result.summary?.totalsByCurrency['ETB']).toEqual({
        totalPayments: 2,
        grossConfirmed: '50000.00',
        refunded: '10000.00',
        netCollected: '40000.00',
      });
    });
  });

  describe('getRevenueReport', () => {
    it('groups revenue by monthly intervals with booked vs net collected reconciliation', async () => {
      mockPrisma.sale.findMany.mockResolvedValue([
        {
          id: 's-1',
          saleDate: new Date('2026-11-10T12:00:00Z'),
          amountDue: new D('100000.00'),
          currency: 'ETB',
        },
      ]);

      mockPrisma.payment.findMany.mockResolvedValue([
        {
          saleId: 's-1',
          amount: new D('100000.00'),
          currency: 'ETB',
          isRefund: false,
          paidAt: new Date('2026-11-10T14:00:00Z'),
          status: PaymentStatus.CONFIRMED,
        },
      ]);

      const result = await service.getRevenueReport({ interval: 'month' }, { id: 'admin-1', role: UserRole.ADMIN });

      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toEqual({
        period: '2026-11',
        currency: 'ETB',
        salesCount: 1,
        bookedRevenue: '100000.00',
        collectedRevenue: '100000.00',
        refundedRevenue: '0.00',
        netRevenue: '100000.00',
        outstandingRevenue: '0.00',
      });
    });

    it('a refund shows as refunded money: owed again on an open booking, not owed on a closed one', async () => {
      const day = new Date('2026-11-10T12:00:00Z');
      const sale = (id: string, ticketStatus: string) => ({ id, saleDate: day, amountDue: new D(1000), currency: 'ETB', ticketStatus });
      const pay = (saleId: string, amount: number, isRefund = false) => ({ saleId, amount: new D(amount), currency: 'ETB', isRefund, paidAt: day, status: PaymentStatus.CONFIRMED });
      mockPrisma.sale.findMany.mockResolvedValue([sale('open', 'PAID'), sale('cancelled', 'CANCELLED'), sale('refunded', 'REFUNDED'), sale('overpaid', 'PAID'), sale('never-paid', 'CANCELLED')]);
      mockPrisma.payment.findMany.mockResolvedValue([pay('open', 1000), pay('open', -300, true), pay('cancelled', 1000), pay('cancelled', -800, true), pay('refunded', 1000), pay('refunded', -1000, true), pay('overpaid', 1500)]);

      const { data } = await service.getRevenueReport({ interval: 'month' }, { id: 'admin-1', role: UserRole.ADMIN });
      expect(data).toEqual([{ period: '2026-11', currency: 'ETB', salesCount: 2, bookedRevenue: '2000.00', collectedRevenue: '4500.00', refundedRevenue: '2100.00', netRevenue: '2400.00', outstandingRevenue: '300.00' }]);
    });
  });

  describe('getAgentPerformanceReport', () => {
    it('returns agent performance list with conversion rate and sales totals', async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 'agent-1', name: 'Sara Sales', email: 'sara@example.com' },
      ]);
      mockPrisma.user.count.mockResolvedValue(1);

      mockPrisma.inquiry.groupBy
        .mockResolvedValueOnce([{ assignedTo: 'agent-1', _count: 10 }])
        .mockResolvedValueOnce([{ assignedTo: 'agent-1', _count: 6 }]);

      mockPrisma.sale.groupBy.mockResolvedValue([
        { salesAgentId: 'agent-1', currency: 'ETB', _count: 6, _sum: { amountDue: new D('240000.00') } },
      ]);

      const result = await service.getAgentPerformanceReport({}, { id: 'admin-1', role: UserRole.ADMIN });

      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toEqual({
        agentId: 'agent-1',
        agentName: 'Sara Sales',
        email: 'sara@example.com',
        inquiriesAssigned: 10,
        inquiriesConverted: 6,
        conversionRatePercent: 60.0,
        salesCount: 6,
        totalSalesAmount: '240000.00',
        currency: 'ETB',
        totalsByCurrency: [{ currency: 'ETB', count: 6, total: '240000.00' }],
      });
    });
  });

  describe('ReportsController', () => {
    it('delegates report methods to service', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);
      mockPrisma.inquiry.groupBy.mockResolvedValue([]);
      mockPrisma.sale.groupBy.mockResolvedValue([]);

      const res = await controller.getCustomerReport({}, { id: 'admin-1', role: UserRole.ADMIN });
      expect(res.data).toEqual([]);
      expect(res.total).toBe(0);
    });
  });
});
