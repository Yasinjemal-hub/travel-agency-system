import { Injectable } from '@nestjs/common';
import { CaseStatus, InquiryStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FinancialCalculationService } from './financial-calculation.service';
import { AnalyticsQueryDto } from './dto/analytics-query.dto';
import { toMoney } from './financial-summary';

export interface MonthlySalesPerformance {
  month: string; // YYYY-MM
  currency: string;
  salesCount: number;
  totalAmountDue: string;
}

export interface InquiryConversionStatistics {
  totalInquiries: number;
  convertedInquiries: number;
  conversionRatePercent: number;
  byStatus: Record<string, number>;
}

export interface AgentPerformanceRecord {
  agentId: string;
  agentName: string;
  inquiriesAssigned: number;
  inquiriesConverted: number;
  conversionRatePercent: number;
  salesCount: number;
  totalSalesAmount: string;
  currency: string;
}

export interface PendingSupportSummary {
  totalPendingCases: number;
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
}

export interface GeneralDashboardStatistics {
  totalCustomers: number;
  totalInquiries: number;
  totalSales: number;
  activeSales: number;
  conversionRatePercent: number;
}

export interface DashboardResponse {
  period: {
    startDate: string | null;
    endDate: string | null;
  };
  general: GeneralDashboardStatistics;
  financials: Record<string, any>;
  monthlySales: MonthlySalesPerformance[];
  inquiryConversions: InquiryConversionStatistics;
  agentPerformance: AgentPerformanceRecord[];
  pendingSupport: PendingSupportSummary;
}

function parseStartDate(d?: string): Date | undefined {
  if (!d) return undefined;
  const iso = d.includes('T') ? d : `${d}T00:00:00.000Z`;
  const parsed = new Date(iso);
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

function parseEndDate(d?: string): Date | undefined {
  if (!d) return undefined;
  const iso = d.includes('T') ? d : `${d}T23:59:59.999Z`;
  const parsed = new Date(iso);
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financialCalculationService: FinancialCalculationService,
  ) {}

  /**
   * Resolves effective salesAgentId filter based on RBAC.
   * Sales agents are strictly forced to their own user ID.
   */
  private resolveAgentScope(queryAgentId: string | undefined, actor: { id: string; role: UserRole }): string | undefined {
    if (actor.role === UserRole.SALES_AGENT) {
      return actor.id;
    }
    return queryAgentId;
  }

  /**
   * Complete unified dashboard payload.
   */
  async getDashboard(query: AnalyticsQueryDto, actor: { id: string; role: UserRole }): Promise<DashboardResponse> {
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);

    const [general, financials, monthlySales, inquiryConversions, agentPerformance, pendingSupport] =
      await Promise.all([
        this.getGeneralStatistics({ startDate, endDate, salesAgentId, currency: query.currency }),
        this.financialCalculationService.getFormattedFinancialSummary({
          startDate,
          endDate,
          salesAgentId,
          currency: query.currency,
        }),
        this.getMonthlyPerformanceInternal({ startDate, endDate, salesAgentId, currency: query.currency }),
        this.getInquiryConversionsInternal({ startDate, endDate, salesAgentId }),
        this.getAgentPerformanceInternal({ startDate, endDate, salesAgentId, currency: query.currency, actor }),
        this.getPendingSupportInternal({ startDate, endDate }),
      ]);

    return {
      period: {
        startDate: startDate ? startDate.toISOString() : null,
        endDate: endDate ? endDate.toISOString() : null,
      },
      general,
      financials,
      monthlySales,
      inquiryConversions,
      agentPerformance,
      pendingSupport,
    };
  }

  /**
   * General statistics (Customer, Inquiry, Sale volume).
   */
  async getGeneralStatistics(params: {
    startDate?: Date;
    endDate?: Date;
    salesAgentId?: string;
    currency?: string;
  }): Promise<GeneralDashboardStatistics> {
    const saleWhere: Prisma.SaleWhereInput = {};
    const inqWhere: Prisma.InquiryWhereInput = {};
    const custWhere: Prisma.CustomerWhereInput = { isActive: true };

    if (params.startDate || params.endDate) {
      saleWhere.saleDate = {};
      inqWhere.createdAt = {};
      custWhere.createdAt = {};
      if (params.startDate) {
        saleWhere.saleDate.gte = params.startDate;
        inqWhere.createdAt.gte = params.startDate;
        custWhere.createdAt.gte = params.startDate;
      }
      if (params.endDate) {
        saleWhere.saleDate.lte = params.endDate;
        inqWhere.createdAt.lte = params.endDate;
        custWhere.createdAt.lte = params.endDate;
      }
    }

    if (params.salesAgentId) {
      saleWhere.salesAgentId = params.salesAgentId;
      inqWhere.assignedTo = params.salesAgentId;
    }

    if (params.currency) {
      saleWhere.currency = params.currency;
    }

    const [totalCustomers, totalInquiries, totalSales, activeSales, convertedInquiries] = await Promise.all([
      this.prisma.customer.count({ where: custWhere }),
      this.prisma.inquiry.count({ where: inqWhere }),
      this.prisma.sale.count({ where: saleWhere }),
      this.prisma.sale.count({
        where: { ...saleWhere, ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] } },
      }),
      this.prisma.inquiry.count({ where: { ...inqWhere, status: InquiryStatus.CONVERTED_TO_SALE } }),
    ]);

    const conversionRatePercent =
      totalInquiries > 0 ? Number(((convertedInquiries / totalInquiries) * 100).toFixed(2)) : 0;

    return {
      totalCustomers,
      totalInquiries,
      totalSales,
      activeSales,
      conversionRatePercent,
    };
  }

  /**
   * Monthly sales trends (volume and revenue).
   */
  async getMonthlyPerformance(query: AnalyticsQueryDto, actor: { id: string; role: UserRole }): Promise<MonthlySalesPerformance[]> {
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);
    return this.getMonthlyPerformanceInternal({ startDate, endDate, salesAgentId, currency: query.currency });
  }

  private async getMonthlyPerformanceInternal(params: {
    startDate?: Date;
    endDate?: Date;
    salesAgentId?: string;
    currency?: string;
  }): Promise<MonthlySalesPerformance[]> {
    const where: Prisma.SaleWhereInput = {
      ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] },
    };

    if (params.startDate || params.endDate) {
      where.saleDate = {};
      if (params.startDate) where.saleDate.gte = params.startDate;
      if (params.endDate) where.saleDate.lte = params.endDate;
    }

    if (params.salesAgentId) where.salesAgentId = params.salesAgentId;
    if (params.currency) where.currency = params.currency;

    const sales = await this.prisma.sale.findMany({
      where,
      select: {
        saleDate: true,
        amountDue: true,
        currency: true,
      },
      orderBy: { saleDate: 'asc' },
    });

    const monthlyMap = new Map<string, { count: number; total: Prisma.Decimal; currency: string }>();

    for (const s of sales) {
      const yearMonth = s.saleDate.toISOString().slice(0, 7); // YYYY-MM
      const key = `${yearMonth}:${s.currency}`;
      let item = monthlyMap.get(key);
      if (!item) {
        item = { count: 0, total: new Prisma.Decimal(0), currency: s.currency };
        monthlyMap.set(key, item);
      }
      item.count++;
      item.total = item.total.add(s.amountDue);
    }

    return Array.from(monthlyMap.entries())
      .map(([key, value]) => ({
        month: key.split(':')[0],
        currency: value.currency,
        salesCount: value.count,
        totalAmountDue: toMoney(value.total),
      }))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  /**
   * Inquiry conversion funnel analytics.
   */
  async getInquiryConversions(query: AnalyticsQueryDto, actor: { id: string; role: UserRole }): Promise<InquiryConversionStatistics> {
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);
    return this.getInquiryConversionsInternal({ startDate, endDate, salesAgentId });
  }

  private async getInquiryConversionsInternal(params: {
    startDate?: Date;
    endDate?: Date;
    salesAgentId?: string;
  }): Promise<InquiryConversionStatistics> {
    const where: Prisma.InquiryWhereInput = {};

    if (params.startDate || params.endDate) {
      where.createdAt = {};
      if (params.startDate) where.createdAt.gte = params.startDate;
      if (params.endDate) where.createdAt.lte = params.endDate;
    }

    if (params.salesAgentId) {
      where.assignedTo = params.salesAgentId;
    }

    const [statusGroups, totalInquiries] = await Promise.all([
      this.prisma.inquiry.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      this.prisma.inquiry.count({ where }),
    ]);

    const byStatus: Record<string, number> = {};
    let convertedInquiries = 0;

    for (const g of statusGroups) {
      byStatus[g.status] = g._count;
      if (g.status === InquiryStatus.CONVERTED_TO_SALE) {
        convertedInquiries = g._count;
      }
    }

    const conversionRatePercent =
      totalInquiries > 0 ? Number(((convertedInquiries / totalInquiries) * 100).toFixed(2)) : 0;

    return {
      totalInquiries,
      convertedInquiries,
      conversionRatePercent,
      byStatus,
    };
  }

  /**
   * Sales agent performance breakdown.
   */
  async getAgentPerformance(query: AnalyticsQueryDto, actor: { id: string; role: UserRole }): Promise<AgentPerformanceRecord[]> {
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);
    return this.getAgentPerformanceInternal({ startDate, endDate, salesAgentId, currency: query.currency, actor });
  }

  private async getAgentPerformanceInternal(params: {
    startDate?: Date;
    endDate?: Date;
    salesAgentId?: string;
    currency?: string;
    actor: { id: string; role: UserRole };
  }): Promise<AgentPerformanceRecord[]> {
    const userWhere: Prisma.UserWhereInput = {
      role: UserRole.SALES_AGENT,
      isActive: true,
    };

    if (params.actor.role === UserRole.SALES_AGENT) {
      userWhere.id = params.actor.id;
    } else if (params.salesAgentId) {
      userWhere.id = params.salesAgentId;
    }

    const agents = await this.prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
      },
      orderBy: { name: 'asc' },
    });

    if (agents.length === 0) {
      return [];
    }

    const agentIds = agents.map((a) => a.id);

    const inqWhere: Prisma.InquiryWhereInput = { assignedTo: { in: agentIds } };
    const saleWhere: Prisma.SaleWhereInput = {
      salesAgentId: { in: agentIds },
      ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] },
    };

    if (params.startDate || params.endDate) {
      inqWhere.createdAt = {};
      saleWhere.saleDate = {};
      if (params.startDate) {
        inqWhere.createdAt.gte = params.startDate;
        saleWhere.saleDate.gte = params.startDate;
      }
      if (params.endDate) {
        inqWhere.createdAt.lte = params.endDate;
        saleWhere.saleDate.lte = params.endDate;
      }
    }

    if (params.currency) {
      saleWhere.currency = params.currency;
    }

    const [inquiriesAssigned, inquiriesConverted, salesData] = await Promise.all([
      this.prisma.inquiry.groupBy({
        by: ['assignedTo'],
        where: inqWhere,
        _count: true,
      }),
      this.prisma.inquiry.groupBy({
        by: ['assignedTo'],
        where: { ...inqWhere, status: InquiryStatus.CONVERTED_TO_SALE },
        _count: true,
      }),
      this.prisma.sale.groupBy({
        by: ['salesAgentId', 'currency'],
        where: saleWhere,
        _count: true,
        _sum: { amountDue: true },
      }),
    ]);

    const assignedMap = new Map<string, number>();
    for (const i of inquiriesAssigned) {
      if (i.assignedTo) assignedMap.set(i.assignedTo, i._count);
    }

    const convertedMap = new Map<string, number>();
    for (const c of inquiriesConverted) {
      if (c.assignedTo) convertedMap.set(c.assignedTo, c._count);
    }

    const salesMap = new Map<string, { count: number; total: Prisma.Decimal; currency: string }>();
    for (const s of salesData) {
      if (s.salesAgentId) {
        salesMap.set(s.salesAgentId, {
          count: s._count,
          total: s._sum.amountDue || new Prisma.Decimal(0),
          currency: s.currency,
        });
      }
    }

    return agents.map((agent) => {
      const assigned = assignedMap.get(agent.id) || 0;
      const converted = convertedMap.get(agent.id) || 0;
      const rate = assigned > 0 ? Number(((converted / assigned) * 100).toFixed(2)) : 0;
      const sale = salesMap.get(agent.id) || {
        count: 0,
        total: new Prisma.Decimal(0),
        currency: params.currency || 'ETB',
      };

      return {
        agentId: agent.id,
        agentName: agent.name,
        inquiriesAssigned: assigned,
        inquiriesConverted: converted,
        conversionRatePercent: rate,
        salesCount: sale.count,
        totalSalesAmount: toMoney(sale.total),
        currency: sale.currency,
      };
    });
  }

  /**
   * Pending support cases breakdown.
   */
  async getPendingSupport(query: AnalyticsQueryDto): Promise<PendingSupportSummary> {
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    return this.getPendingSupportInternal({ startDate, endDate });
  }

  private async getPendingSupportInternal(params: {
    startDate?: Date;
    endDate?: Date;
  }): Promise<PendingSupportSummary> {
    const where: Prisma.SupportCaseWhereInput = {
      status: {
        in: [CaseStatus.OPEN, CaseStatus.ASSIGNED, CaseStatus.IN_PROGRESS, CaseStatus.WAITING_FOR_CUSTOMER],
      },
    };

    if (params.startDate || params.endDate) {
      where.createdAt = {};
      if (params.startDate) where.createdAt.gte = params.startDate;
      if (params.endDate) where.createdAt.lte = params.endDate;
    }

    const [statusGroups, priorityGroups, totalPending] = await Promise.all([
      this.prisma.supportCase.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      this.prisma.supportCase.groupBy({
        by: ['priority'],
        where,
        _count: true,
      }),
      this.prisma.supportCase.count({ where }),
    ]);

    const byStatus: Record<string, number> = {};
    for (const s of statusGroups) {
      byStatus[s.status] = s._count;
    }

    const byPriority: Record<string, number> = {};
    for (const p of priorityGroups) {
      byPriority[p.priority] = p._count;
    }

    return {
      totalPendingCases: totalPending,
      byStatus,
      byPriority,
    };
  }
}
