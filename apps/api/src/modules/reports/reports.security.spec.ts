import { ExecutionContext, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RateLimitGuard, resetRateLimits } from '../../common/rate-limit/rate-limit.guard';
import { ReportsService } from './reports.service';
import { sanitizeCellValue, sanitizeFilename } from './exporters/formula-sanitizer';

describe('Advanced Security Improvements (Phase 5, Step 7)', () => {
  describe('Cross-Agent Data Access Restrictions', () => {
    let service: ReportsService;
    let mockPrisma: any;

    const salesAgentActor = {
      id: 'a0000000-0000-0000-0000-000000000001',
      role: UserRole.SALES_AGENT,
    };

    const otherAgentId = 'a0000000-0000-0000-0000-000000000099';

    beforeEach(async () => {
      mockPrisma = {
        inquiry: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        sale: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        payment: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        customer: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        user: { findMany: jest.fn(), count: jest.fn() },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ReportsService,
          { provide: PrismaService, useValue: mockPrisma },
        ],
      }).compile();

      service = module.get<ReportsService>(ReportsService);
    });

    it('rejects cross-agent inquiry report query with ForbiddenException', async () => {
      await expect(
        service.getInquiryReport({ salesAgentId: otherAgentId }, salesAgentActor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects cross-agent sales report query with ForbiddenException', async () => {
      await expect(
        service.getSalesReport({ salesAgentId: otherAgentId }, salesAgentActor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects cross-agent payment report query with ForbiddenException', async () => {
      await expect(
        service.getPaymentReport({ salesAgentId: otherAgentId }, salesAgentActor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects cross-agent revenue report query with ForbiddenException', async () => {
      await expect(
        service.getRevenueReport({ salesAgentId: otherAgentId }, salesAgentActor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects cross-agent performance report query with ForbiddenException', async () => {
      await expect(
        service.getAgentPerformanceReport({ salesAgentId: otherAgentId }, salesAgentActor),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Role-Based Report Access Restrictions', () => {
    let service: ReportsService;
    let mockPrisma: any;

    const supportAgentActor = {
      id: 's0000000-0000-0000-0000-000000000001',
      role: UserRole.SUPPORT_AGENT,
    };

    const financeOfficerActor = {
      id: 'f0000000-0000-0000-0000-000000000001',
      role: UserRole.FINANCE_OFFICER,
    };

    beforeEach(async () => {
      mockPrisma = {
        inquiry: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        sale: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        payment: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        customer: { findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
        user: { findMany: jest.fn(), count: jest.fn() },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ReportsService,
          { provide: PrismaService, useValue: mockPrisma },
        ],
      }).compile();

      service = module.get<ReportsService>(ReportsService);
    });

    it('blocks support agents from accessing payment financial reports', async () => {
      await expect(service.getPaymentReport({}, supportAgentActor)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks support agents from accessing revenue reports', async () => {
      await expect(service.getRevenueReport({}, supportAgentActor)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks support agents from accessing agent performance reports', async () => {
      await expect(service.getAgentPerformanceReport({}, supportAgentActor)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks finance officers from accessing sales agent performance reports', async () => {
      await expect(service.getAgentPerformanceReport({}, financeOfficerActor)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('Customer Data Scoping & Field Redaction', () => {
    let service: ReportsService;
    let mockPrisma: any;

    beforeEach(async () => {
      mockPrisma = {
        customer: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c-1',
              fullName: 'Abebe Bikila',
              phone: '+251911223344',
              email: 'abebe@example.com',
              nationality: 'ETH',
              isActive: true,
              createdAt: new Date('2026-01-01'),
            },
          ]),
          count: jest.fn().mockResolvedValue(1),
        },
        inquiry: { groupBy: jest.fn().mockResolvedValue([]) },
        sale: { groupBy: jest.fn().mockResolvedValue([]) },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ReportsService,
          { provide: PrismaService, useValue: mockPrisma },
        ],
      }).compile();

      service = module.get<ReportsService>(ReportsService);
    });

    it('scopes inquiries and sales aggregation to actor ID when requested by a sales agent', async () => {
      const salesAgent = { id: 'agent-1', role: UserRole.SALES_AGENT };

      await service.getCustomerReport({}, salesAgent);

      expect(mockPrisma.inquiry.groupBy).toHaveBeenCalledWith({
        by: ['customerId'],
        where: expect.objectContaining({ assignedTo: 'agent-1' }),
        _count: true,
      });

      expect(mockPrisma.sale.groupBy).toHaveBeenCalledWith({
        by: ['customerId', 'currency'],
        where: expect.objectContaining({ salesAgentId: 'agent-1' }),
        _count: true,
        _sum: { amountDue: true },
        _max: { saleDate: true },
      });
    });

    it('masks monetary spending figures as 0.00 when accessed by a support agent', async () => {
      mockPrisma.sale.groupBy.mockResolvedValue([
        {
          customerId: 'c-1',
          currency: 'ETB',
          _count: 5,
          _sum: { amountDue: new Prisma.Decimal('150000.00') },
        },
      ]);

      const supportAgent = { id: 'support-1', role: UserRole.SUPPORT_AGENT };
      const result = await service.getCustomerReport({}, supportAgent);

      expect(result.data[0].totalSpent).toBe('0.00');
      expect(result.data[0].totalSales).toBe(0);
    });
  });

  describe('Rate Limiting Guard', () => {
    let guard: RateLimitGuard;
    let reflector: Reflector;

    beforeEach(() => {
      resetRateLimits();
      reflector = new Reflector();
      guard = new RateLimitGuard(reflector);
    });

    function createMockContext(ip: string, options: any): ExecutionContext {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(options);

      const mockRes = {
        setHeader: jest.fn(),
      };

      return {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ ip }),
          getResponse: () => mockRes,
        }),
      } as unknown as ExecutionContext;
    }

    it('allows requests within the configured rate limit window', () => {
      const ctx = createMockContext('192.168.1.10', {
        scope: 'test-limit',
        limit: 2,
        windowSeconds: 60,
      });

      expect(guard.canActivate(ctx)).toBe(true);
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('throws 429 Too Many Requests when rate limit is exceeded', () => {
      const ctx = createMockContext('192.168.1.20', {
        scope: 'test-limit-exceeded',
        limit: 1,
        windowSeconds: 60,
      });

      expect(guard.canActivate(ctx)).toBe(true);

      expect(() => guard.canActivate(ctx)).toThrow(HttpException);
      try {
        guard.canActivate(ctx);
      } catch (err: any) {
        expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      }
    });
  });

  describe('Secure File Handling & Injection Defenses', () => {
    it('neutralizes spreadsheet injection characters in cell values', () => {
      expect(sanitizeCellValue('=cmd|/C calc')).toBe(`'=cmd|/C calc`);
      expect(sanitizeCellValue('+12345')).toBe(`'+12345`);
      expect(sanitizeCellValue('-9876')).toBe(`'-9876`);
      expect(sanitizeCellValue('@SUM(A1:A5)')).toBe(`'@SUM(A1:A5)`);
      expect(sanitizeCellValue('\tcmd')).toBe(`'\tcmd`);
      expect(sanitizeCellValue('\rpayload')).toBe(`'\rpayload`);
      expect(sanitizeCellValue('Legitimate Title')).toBe('Legitimate Title');
    });

    it('strips directory traversal and invalid characters from generated filenames', () => {
      expect(sanitizeFilename('../../../etc/shadow', 'csv')).toBe('etc_shadow.csv');
      expect(sanitizeFilename('Report\r\nSet-Cookie:bad', 'xlsx')).toBe('Report_Set-Cookie_bad.xlsx');
      expect(sanitizeFilename('Safe_Report_2026', 'pdf')).toBe('Safe_Report_2026.pdf');
    });
  });
});
