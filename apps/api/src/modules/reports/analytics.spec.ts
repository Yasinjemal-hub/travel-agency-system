import { Test, TestingModule } from '@nestjs/testing';
import { CasePriority, CaseStatus, InquiryStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { FinancialCalculationService } from './financial-calculation.service';

const D = Prisma.Decimal;

describe('Analytics (Service & Controller)', () => {
  let controller: AnalyticsController;
  let service: AnalyticsService;
  let mockPrisma: any;
  let mockFinancialService: any;

  beforeEach(async () => {
    mockPrisma = {
      customer: { count: jest.fn() },
      inquiry: {
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      sale: {
        count: jest.fn(),
        findMany: jest.fn(),
        groupBy: jest.fn(),
      },
      supportCase: {
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      user: {
        findMany: jest.fn(),
      },
    };

    mockFinancialService = {
      getFormattedFinancialSummary: jest.fn().mockResolvedValue({
        ETB: {
          currency: 'ETB',
          validSalesCount: 8,
          validSalesAmount: '1002350.00',
          netCollectedAmount: '889550.00',
          totalOutstandingAmount: '112800.00',
          fullyPaidCount: 4,
          unpaidCount: 4,
          partiallyPaidCount: 0,
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalyticsController],
      providers: [
        AnalyticsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: FinancialCalculationService, useValue: mockFinancialService },
      ],
    }).compile();

    controller = module.get<AnalyticsController>(AnalyticsController);
    service = module.get<AnalyticsService>(AnalyticsService);
  });

  describe('getGeneralStatistics', () => {
    it('aggregates customer, inquiry, and sale counts with conversion rate', async () => {
      mockPrisma.customer.count.mockResolvedValue(150);
      mockPrisma.inquiry.count
        .mockResolvedValueOnce(50) // total inquiries
        .mockResolvedValueOnce(20); // converted inquiries
      mockPrisma.sale.count
        .mockResolvedValueOnce(25) // total sales
        .mockResolvedValueOnce(22); // active sales

      const result = await service.getGeneralStatistics({});

      expect(result.totalCustomers).toBe(150);
      expect(result.totalInquiries).toBe(50);
      expect(result.totalSales).toBe(25);
      expect(result.activeSales).toBe(22);
      expect(result.conversionRatePercent).toBe(40); // 20 / 50 * 100
    });

    it('returns 0% conversion rate when inquiries count is 0', async () => {
      mockPrisma.customer.count.mockResolvedValue(10);
      mockPrisma.inquiry.count.mockResolvedValue(0);
      mockPrisma.sale.count.mockResolvedValue(0);

      const result = await service.getGeneralStatistics({});

      expect(result.conversionRatePercent).toBe(0);
    });
  });

  describe('getMonthlyPerformance', () => {
    it('groups sales by month and currency chronologically', async () => {
      mockPrisma.sale.findMany.mockResolvedValue([
        {
          saleDate: new Date('2026-10-15T10:00:00Z'),
          amountDue: new D('25000.00'),
          currency: 'ETB',
        },
        {
          saleDate: new Date('2026-10-20T10:00:00Z'),
          amountDue: new D('15000.00'),
          currency: 'ETB',
        },
        {
          saleDate: new Date('2026-11-05T10:00:00Z'),
          amountDue: new D('50000.00'),
          currency: 'ETB',
        },
      ]);

      const result = await service.getMonthlyPerformance({}, { id: 'admin-id', role: UserRole.ADMIN });

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        month: '2026-10',
        currency: 'ETB',
        salesCount: 2,
        totalAmountDue: '40000.00',
      });
      expect(result[1]).toEqual({
        month: '2026-11',
        currency: 'ETB',
        salesCount: 1,
        totalAmountDue: '50000.00',
      });
    });
  });

  describe('getInquiryConversions', () => {
    it('aggregates inquiry counts by status and computes conversion rate', async () => {
      mockPrisma.inquiry.groupBy.mockResolvedValue([
        { status: InquiryStatus.NEW, _count: 10 },
        { status: InquiryStatus.IN_PROGRESS, _count: 15 },
        { status: InquiryStatus.CONVERTED_TO_SALE, _count: 25 },
      ]);
      mockPrisma.inquiry.count.mockResolvedValue(50);

      const result = await service.getInquiryConversions({}, { id: 'admin-id', role: UserRole.ADMIN });

      expect(result.totalInquiries).toBe(50);
      expect(result.convertedInquiries).toBe(25);
      expect(result.conversionRatePercent).toBe(50.0);
      expect(result.byStatus[InquiryStatus.NEW]).toBe(10);
      expect(result.byStatus[InquiryStatus.IN_PROGRESS]).toBe(15);
      expect(result.byStatus[InquiryStatus.CONVERTED_TO_SALE]).toBe(25);
    });
  });

  describe('getAgentPerformance', () => {
    it('calculates performance per agent without N+1 queries', async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 'agent-1', name: 'Abebe Bikila' },
        { id: 'agent-2', name: 'Derartu Tulu' },
      ]);

      mockPrisma.inquiry.groupBy
        .mockResolvedValueOnce([
          { assignedTo: 'agent-1', _count: 20 },
          { assignedTo: 'agent-2', _count: 10 },
        ])
        .mockResolvedValueOnce([
          { assignedTo: 'agent-1', _count: 10 },
          { assignedTo: 'agent-2', _count: 4 },
        ]);

      mockPrisma.sale.groupBy.mockResolvedValue([
        { salesAgentId: 'agent-1', currency: 'ETB', _count: 10, _sum: { amountDue: new D('350000.00') } },
        { salesAgentId: 'agent-2', currency: 'ETB', _count: 4, _sum: { amountDue: new D('120000.00') } },
      ]);

      const result = await service.getAgentPerformance({}, { id: 'admin-id', role: UserRole.ADMIN });

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        agentId: 'agent-1',
        agentName: 'Abebe Bikila',
        inquiriesAssigned: 20,
        inquiriesConverted: 10,
        conversionRatePercent: 50.0,
        salesCount: 10,
        totalSalesAmount: '350000.00',
        currency: 'ETB',
      });
      expect(result[1]).toEqual({
        agentId: 'agent-2',
        agentName: 'Derartu Tulu',
        inquiriesAssigned: 10,
        inquiriesConverted: 4,
        conversionRatePercent: 40.0,
        salesCount: 4,
        totalSalesAmount: '120000.00',
        currency: 'ETB',
      });
    });

    it('enforces RBAC scoping when a SALES_AGENT calls', async () => {
      mockPrisma.user.findMany.mockResolvedValue([{ id: 'agent-1', name: 'Abebe Bikila' }]);
      mockPrisma.inquiry.groupBy
        .mockResolvedValueOnce([{ assignedTo: 'agent-1', _count: 5 }])
        .mockResolvedValueOnce([{ assignedTo: 'agent-1', _count: 2 }]);
      mockPrisma.sale.groupBy.mockResolvedValue([
        { salesAgentId: 'agent-1', currency: 'ETB', _count: 2, _sum: { amountDue: new D('70000.00') } },
      ]);

      const result = await service.getAgentPerformance(
        { salesAgentId: 'trying-to-spy-on-other-agent' },
        { id: 'agent-1', role: UserRole.SALES_AGENT },
      );

      // User search was strictly scoped to agent-1
      expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
        where: { id: 'agent-1', role: UserRole.SALES_AGENT, isActive: true },
        select: expect.any(Object),
        orderBy: expect.any(Object),
      });
      expect(result).toHaveLength(1);
      expect(result[0].agentId).toBe('agent-1');
    });
  });

  describe('getPendingSupport', () => {
    it('aggregates pending support cases by status and priority', async () => {
      mockPrisma.supportCase.groupBy
        .mockResolvedValueOnce([
          { status: CaseStatus.OPEN, _count: 4 },
          { status: CaseStatus.IN_PROGRESS, _count: 2 },
          { status: CaseStatus.WAITING_FOR_CUSTOMER, _count: 1 },
        ])
        .mockResolvedValueOnce([
          { priority: CasePriority.URGENT, _count: 1 },
          { priority: CasePriority.HIGH, _count: 2 },
          { priority: CasePriority.MEDIUM, _count: 4 },
        ]);
      mockPrisma.supportCase.count.mockResolvedValue(7);

      const result = await service.getPendingSupport({});

      expect(result.totalPendingCases).toBe(7);
      expect(result.byStatus[CaseStatus.OPEN]).toBe(4);
      expect(result.byStatus[CaseStatus.IN_PROGRESS]).toBe(2);
      expect(result.byPriority[CasePriority.URGENT]).toBe(1);
      expect(result.byPriority[CasePriority.MEDIUM]).toBe(4);
    });
  });

  describe('AnalyticsController', () => {
    it('delegates getDashboard to service', async () => {
      mockPrisma.customer.count.mockResolvedValue(10);
      mockPrisma.inquiry.count.mockResolvedValue(5);
      mockPrisma.sale.count.mockResolvedValue(4);
      mockPrisma.sale.findMany.mockResolvedValue([]);
      mockPrisma.inquiry.groupBy.mockResolvedValue([]);
      mockPrisma.user.findMany.mockResolvedValue([]);
      mockPrisma.supportCase.groupBy.mockResolvedValue([]);
      mockPrisma.supportCase.count.mockResolvedValue(0);

      const res = await controller.getDashboard({}, { id: 'admin-id', role: UserRole.ADMIN });

      expect(res).toBeDefined();
      expect(res.general).toBeDefined();
      expect(res.financials).toBeDefined();
      expect(res.monthlySales).toBeDefined();
      expect(res.inquiryConversions).toBeDefined();
      expect(res.agentPerformance).toBeDefined();
      expect(res.pendingSupport).toBeDefined();
    });

    it('delegates individual endpoints properly', async () => {
      mockPrisma.customer.count.mockResolvedValue(10);
      mockPrisma.inquiry.count.mockResolvedValue(5);
      mockPrisma.sale.count.mockResolvedValue(4);

      const gen = await controller.getGeneral({}, { id: 'admin-id', role: UserRole.ADMIN });
      expect(gen.totalCustomers).toBe(10);

      const fin = await controller.getFinancials({}, { id: 'admin-id', role: UserRole.ADMIN });
      expect(fin).toEqual(await mockFinancialService.getFormattedFinancialSummary());
    });
  });
});
