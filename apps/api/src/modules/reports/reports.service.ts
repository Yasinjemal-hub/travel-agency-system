import { Injectable, ForbiddenException } from '@nestjs/common';
import { InquiryStatus, PaymentStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AgentReportQueryDto,
  CustomerReportQueryDto,
  InquiryReportQueryDto,
  PaymentReportQueryDto,
  RevenueReportQueryDto,
  SalesReportQueryDto,
} from './dto/report-query.dto';
import { toMoney } from './financial-summary';
import { CLOSED_SALE_STATUSES } from '../sales/sale-status-machine';

export interface PaginatedReportResult<T, S = any> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  summary?: S;
}

/** Timestamp columns: a plain day means that day in East Africa Time (DATE columns compare the day itself, below). */
const eatStart = (d?: string) => parseStartDate(d && !d.includes('T') ? `${d}T00:00:00.000+03:00` : d);
const eatEnd = (d?: string) => parseEndDate(d && !d.includes('T') ? `${d}T23:59:59.999+03:00` : d);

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

type SortDir = 'asc' | 'desc';
type SortMap = Record<string, (dir: SortDir) => any>;

/**
 * Turns "field:dir" into a Prisma orderBy. Only whitelisted fields are accepted (the report pages send their
 * column ids, some of which live on a relation); anything else falls back to the default instead of reaching
 * Prisma as an unknown field and failing the request.
 */
function parseSort(sortStr: string | undefined, defaultSort: Record<string, SortDir>, allowed: SortMap): any {
  if (!sortStr) return defaultSort;
  const [field, order] = sortStr.split(':');
  const build = field ? allowed[field] : undefined;
  if (!build) return defaultSort;
  return build(order?.toLowerCase() === 'asc' ? 'asc' : 'desc');
}

const by = (f: string) => (dir: SortDir) => ({ [f]: dir });
const CUSTOMER_SORT: SortMap = {
  name: by('fullName'), fullName: by('fullName'), phone: by('phone'), email: by('email'),
  status: by('isActive'), isActive: by('isActive'), nationality: by('nationality'), createdAt: by('createdAt'),
};
const INQUIRY_SORT: SortMap = {
  reference: by('reference'), destination: by('destination'), status: by('status'), createdAt: by('createdAt'),
  travelDate: by('travelDate'), departureDate: by('travelDate'),
  customerName: (dir) => ({ customer: { fullName: dir } }),
  salesAgentName: (dir) => ({ agent: { name: dir } }),
};
const SALE_SORT: SortMap = {
  reference: by('reference'), ticketStatus: by('ticketStatus'), amountDue: by('amountDue'), saleDate: by('saleDate'),
  createdAt: by('createdAt'), currency: by('currency'),
  customerName: (dir) => ({ customer: { fullName: dir } }),
  salesAgentName: (dir) => ({ salesAgent: { name: dir } }),
};
const PAYMENT_SORT: SortMap = {
  paymentReference: by('paymentReference'), method: by('method'), status: by('status'), amount: by('amount'),
  paidAt: by('paidAt'), currency: by('currency'),
  saleReference: (dir) => ({ sale: { reference: dir } }),
  customerName: (dir) => ({ sale: { customer: { fullName: dir } } }),
};
const AGENT_SORT: SortMap = { agentName: by('name'), name: by('name'), email: by('email') };

/** Per-entity totals kept apart by currency (SAL-10). */
export interface CurrencyTotals {
  count: number;
  last: Date | null;
  byCurrency: Map<string, { count: number; total: Prisma.Decimal }>;
}

export function addCurrencyTotal(
  map: Map<string, CurrencyTotals>,
  id: string,
  currency: string,
  count: number,
  amount: Prisma.Decimal | null | undefined,
  last: Date | null,
) {
  const entry = map.get(id) ?? { count: 0, last: null, byCurrency: new Map() };
  entry.count += count;
  if (last && (!entry.last || last > entry.last)) entry.last = last;
  const cur = entry.byCurrency.get(currency) ?? { count: 0, total: new Prisma.Decimal(0) };
  cur.count += count;
  cur.total = cur.total.add(amount ?? 0);
  entry.byCurrency.set(currency, cur);
  map.set(id, entry);
}

/** The currency with most bookings (ties: ETB first, then alphabetical). */
export function primaryCurrency(t: CurrencyTotals): { currency: string; total: Prisma.Decimal } | null {
  const list = [...t.byCurrency.entries()].sort(
    (a, b) => b[1].count - a[1].count || (a[0] === 'ETB' ? -1 : b[0] === 'ETB' ? 1 : a[0].localeCompare(b[0])),
  );
  return list.length ? { currency: list[0][0], total: list[0][1].total } : null;
}

export function currencyList(t: CurrencyTotals): Array<{ currency: string; count: number; total: string }> {
  return [...t.byCurrency.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([currency, v]) => ({ currency, count: v.count, total: toMoney(v.total) }));
}

/** "1,200.00 ETB; 300.00 USD" for exports: every currency, never summed. */
export function currencyListText(list: Array<{ currency: string; total: string }> | undefined): string {
  return (list ?? []).map((x) => `${x.total} ${x.currency}`).join('; ');
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private resolveAgentScope(queryAgentId: string | undefined, actor: { id: string; role: UserRole }): string | undefined {
    if (actor.role === UserRole.SALES_AGENT) {
      if (queryAgentId && queryAgentId !== actor.id) {
        throw new ForbiddenException('Sales agents cannot query data for other agents');
      }
      return actor.id;
    }
    return queryAgentId;
  }

  // ───────────────────────── 1. Customer Report ─────────────────────────

  async getCustomerReport(
    query: CustomerReportQueryDto,
    actor?: { id: string; role: UserRole },
  ): Promise<PaginatedReportResult<any, { totalCustomers: number; activeCustomers: number; inactiveCustomers: number }>> {
    const { page = 1, pageSize = 25, q, status, sort } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.CustomerWhereInput = {};

    if (status) {
      if (status.toLowerCase() === 'active') where.isActive = true;
      if (status.toLowerCase() === 'inactive') where.isActive = false;
    }

    const startDate = eatStart(query.startDate);
    const endDate = eatEnd(query.endDate);
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) where.createdAt.lte = endDate;
    }

    if (q?.trim()) {
      const term = q.trim();
      where.OR = [
        { fullName: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
        { email: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [data, total, activeCount, inactiveCount] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: parseSort(sort, { createdAt: 'desc' }, CUSTOMER_SORT),
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          nationality: true,
          isActive: true,
          createdAt: true,
        },
      }),
      this.prisma.customer.count({ where }),
      this.prisma.customer.count({ where: { ...where, isActive: true } }),
      this.prisma.customer.count({ where: { ...where, isActive: false } }),
    ]);

    // Batch enrich with inquiry and sales counts for the paginated items
    const customerIds = data.map((c) => c.id);
    const inqWhere: Prisma.InquiryWhereInput = { customerId: { in: customerIds } };
    const saleWhere: Prisma.SaleWhereInput = {
      customerId: { in: customerIds },
      ticketStatus: { notIn: [...CLOSED_SALE_STATUSES] },
    };

    if (actor?.role === UserRole.SALES_AGENT) {
      inqWhere.assignedTo = actor.id;
      saleWhere.salesAgentId = actor.id;
    }

    const [inquiriesCount, salesAggregate] = await Promise.all([
      this.prisma.inquiry.groupBy({
        by: ['customerId'],
        where: inqWhere,
        _count: true,
      }),
      this.prisma.sale.groupBy({
        by: ['customerId', 'currency'],
        where: saleWhere,
        _count: true,
        _sum: { amountDue: true },
        _max: { saleDate: true },
      }),
    ]);

    const inqMap = new Map<string, number>();
    for (const inq of inquiriesCount) inqMap.set(inq.customerId, inq._count);

    // SAL-10: one entry per (customer, currency); amounts in different currencies are never added together.
    const salesMap = new Map<string, CurrencyTotals>();
    for (const s of salesAggregate) {
      addCurrencyTotal(salesMap, s.customerId, s.currency, s._count, s._sum.amountDue, s._max?.saleDate ?? null);
    }

    const isSupportAgent = actor?.role === UserRole.SUPPORT_AGENT;

    const enriched = data.map((c) => {
      const s = salesMap.get(c.id);
      const primary = s ? primaryCurrency(s) : null;
      return {
        ...c,
        totalInquiries: inqMap.get(c.id) || 0,
        totalSales: isSupportAgent ? 0 : s?.count || 0,
        // Headline amount: ONE currency only (the one with most bookings). All currencies are in totalsByCurrency.
        totalSpent: isSupportAgent || !primary ? '0.00' : toMoney(primary.total),
        currency: primary?.currency || 'ETB',
        totalsByCurrency: isSupportAgent || !s ? [] : currencyList(s),
        lastBookingDate: isSupportAgent ? null : s?.last ?? null,
      };
    });

    return {
      data: enriched,
      total,
      page,
      pageSize,
      summary: {
        totalCustomers: total,
        activeCustomers: activeCount,
        inactiveCustomers: inactiveCount,
      },
    };
  }

  // ───────────────────────── 2. Inquiry Report ─────────────────────────

  async getInquiryReport(
    query: InquiryReportQueryDto,
    actor: { id: string; role: UserRole },
  ): Promise<PaginatedReportResult<any, { totalInquiries: number; byStatus: Record<string, number> }>> {
    const { page = 1, pageSize = 25, q, status, sort } = query;
    const skip = (page - 1) * pageSize;
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);

    const where: Prisma.InquiryWhereInput = {};

    if (status) where.status = status;
    if (salesAgentId) where.assignedTo = salesAgentId;

    const startDate = eatStart(query.startDate);
    const endDate = eatEnd(query.endDate);
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) where.createdAt.lte = endDate;
    }

    if (q?.trim()) {
      const term = q.trim();
      where.OR = [
        { reference: { contains: term, mode: 'insensitive' } },
        { origin: { contains: term, mode: 'insensitive' } },
        { destination: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [data, total, statusGroups] = await Promise.all([
      this.prisma.inquiry.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: parseSort(sort, { createdAt: 'desc' }, INQUIRY_SORT),
        select: {
          id: true,
          reference: true,
          tripType: true,
          origin: true,
          destination: true,
          travelDate: true,
          status: true,
          channel: true,
          budget: true,
          budgetCurrency: true,
          createdAt: true,
          customer: {
            select: { id: true, fullName: true, phone: true },
          },
          agent: {
            select: { id: true, name: true, email: true },
          },
          sale: {
            select: { id: true, reference: true },
          },
        },
      }),
      this.prisma.inquiry.count({ where }),
      this.prisma.inquiry.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
    ]);

    const byStatus: Record<string, number> = {};
    for (const g of statusGroups) byStatus[g.status] = g._count;

    const formatted = data.map((item) => ({
      ...item,
      budget: item.budget ? toMoney(item.budget) : null,
    }));

    return {
      data: formatted,
      total,
      page,
      pageSize,
      summary: {
        totalInquiries: total,
        byStatus,
      },
    };
  }

  // ───────────────────────── 3. Sales Report ─────────────────────────

  async getSalesReport(
    query: SalesReportQueryDto,
    actor: { id: string; role: UserRole },
  ): Promise<PaginatedReportResult<any, { totalSales: number; totalAmountDue: Record<string, string>; byStatus: Record<string, number> }>> {
    const { page = 1, pageSize = 25, q, status, currency, sort } = query;
    const skip = (page - 1) * pageSize;
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);

    const where: Prisma.SaleWhereInput = {};

    if (status) where.ticketStatus = status;
    if (salesAgentId) where.salesAgentId = salesAgentId;
    if (currency) where.currency = currency;

    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    if (startDate || endDate) {
      where.saleDate = {};
      if (startDate) where.saleDate.gte = startDate;
      if (endDate) where.saleDate.lte = endDate;
    }

    if (q?.trim()) {
      const term = q.trim();
      where.OR = [
        { reference: { contains: term, mode: 'insensitive' } },
        { pnr: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [data, total, statusGroups, amountSums] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: parseSort(sort, { saleDate: 'desc' }, SALE_SORT),
        select: {
          id: true,
          reference: true,
          pnr: true,
          ticketStatus: true,
          saleDate: true,
          subtotal: true,
          serviceFee: true,
          discount: true,
          taxAmount: true,
          amountDue: true,
          currency: true,
          createdAt: true,
          customer: {
            select: { id: true, fullName: true },
          },
          salesAgent: {
            select: { id: true, name: true },
          },
        },
      }),
      this.prisma.sale.count({ where }),
      this.prisma.sale.groupBy({
        by: ['ticketStatus'],
        where,
        _count: true,
      }),
      this.prisma.sale.groupBy({
        by: ['currency'],
        where,
        _sum: { amountDue: true },
      }),
    ]);

    const byStatus: Record<string, number> = {};
    for (const g of statusGroups) byStatus[g.ticketStatus] = g._count;

    const totalAmountDue: Record<string, string> = {};
    for (const a of amountSums) {
      totalAmountDue[a.currency] = toMoney(a._sum.amountDue);
    }

    const formatted = data.map((item) => ({
      ...item,
      subtotal: toMoney(item.subtotal),
      serviceFee: toMoney(item.serviceFee),
      discount: toMoney(item.discount),
      taxAmount: toMoney(item.taxAmount),
      amountDue: toMoney(item.amountDue),
    }));

    return {
      data: formatted,
      total,
      page,
      pageSize,
      summary: {
        totalSales: total,
        totalAmountDue,
        byStatus,
      },
    };
  }

  // ───────────────────────── 4. Payment Report ─────────────────────────

  async getPaymentReport(
    query: PaymentReportQueryDto,
    actor: { id: string; role: UserRole },
  ): Promise<PaginatedReportResult<any, { totalPayments: number; totalsByCurrency: Record<string, any> }>> {
    if (actor.role === UserRole.SUPPORT_AGENT) {
      throw new ForbiddenException('Support agents do not have permission to view payment financial reports');
    }

    const { page = 1, pageSize = 25, q, status, paymentMethod, currency, sort } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.PaymentWhereInput = {};

    if (status) where.status = status;
    if (paymentMethod) where.method = paymentMethod;
    if (currency) where.currency = currency;

    if (actor.role === UserRole.SALES_AGENT) {
      if (query.salesAgentId && query.salesAgentId !== actor.id) {
        throw new ForbiddenException('Sales agents cannot query payment data for other agents');
      }
      where.sale = { salesAgentId: actor.id };
    } else if (query.salesAgentId) {
      where.sale = { salesAgentId: query.salesAgentId };
    }

    const startDate = eatStart(query.startDate);
    const endDate = eatEnd(query.endDate);
    if (startDate || endDate) {
      where.paidAt = {};
      if (startDate) where.paidAt.gte = startDate;
      if (endDate) where.paidAt.lte = endDate;
    }

    if (q?.trim()) {
      const term = q.trim();
      where.OR = [
        { paymentReference: { contains: term, mode: 'insensitive' } },
        { referenceNo: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [data, total, paymentsSummary] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: parseSort(sort, { paidAt: 'desc' }, PAYMENT_SORT),
        select: {
          id: true,
          paymentReference: true,
          amount: true,
          currency: true,
          method: true,
          status: true,
          channel: true,
          referenceNo: true,
          paidAt: true,
          isRefund: true,
          confirmedAt: true,
          sale: {
            select: { id: true, reference: true, customer: { select: { id: true, fullName: true } } },
          },
        },
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.groupBy({
        by: ['currency', 'status', 'isRefund'],
        where,
        _count: true,
        _sum: { amount: true },
      }),
    ]);

    const totalsByCurrency: Record<string, { count: number; grossConfirmed: Prisma.Decimal; refunded: Prisma.Decimal; netCollected: Prisma.Decimal }> = {};

    for (const p of paymentsSummary) {
      const cur = p.currency;
      if (!totalsByCurrency[cur]) {
        totalsByCurrency[cur] = {
          count: 0,
          grossConfirmed: new Prisma.Decimal(0),
          refunded: new Prisma.Decimal(0),
          netCollected: new Prisma.Decimal(0),
        };
      }

      totalsByCurrency[cur].count += p._count;
      const amt = p._sum.amount || new Prisma.Decimal(0);

      if (p.isRefund && p.status === PaymentStatus.CONFIRMED) {
        totalsByCurrency[cur].refunded = totalsByCurrency[cur].refunded.add(amt.isNegative() ? amt.neg() : amt);
      } else if (!p.isRefund && (p.status === PaymentStatus.CONFIRMED || p.status === PaymentStatus.REFUNDED)) {
        totalsByCurrency[cur].grossConfirmed = totalsByCurrency[cur].grossConfirmed.add(amt);
      }
    }

    const formattedTotals: Record<string, any> = {};
    for (const [cur, val] of Object.entries(totalsByCurrency)) {
      val.netCollected = val.grossConfirmed.sub(val.refunded);
      formattedTotals[cur] = {
        totalPayments: val.count,
        grossConfirmed: toMoney(val.grossConfirmed),
        refunded: toMoney(val.refunded),
        netCollected: toMoney(val.netCollected),
      };
    }

    const formatted = data.map((p) => ({
      ...p,
      amount: toMoney(p.amount),
    }));

    return {
      data: formatted,
      total,
      page,
      pageSize,
      summary: {
        totalPayments: total,
        totalsByCurrency: formattedTotals,
      },
    };
  }

  // ───────────────────────── 5. Revenue Report ─────────────────────────

  async getRevenueReport(
    query: RevenueReportQueryDto,
    actor: { id: string; role: UserRole },
  ): Promise<any> {
    if (actor.role === UserRole.SUPPORT_AGENT) {
      throw new ForbiddenException('Support agents do not have permission to view revenue reports');
    }

    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);
    const interval = query.interval === 'day' ? 'day' : 'month';

    // Closed bookings are not revenue, but the money taken and handed back for them is real and stays in the report.
    const saleWhere: Prisma.SaleWhereInput = {};

    if (salesAgentId) saleWhere.salesAgentId = salesAgentId;
    if (query.currency) saleWhere.currency = query.currency;
    if (startDate || endDate) {
      saleWhere.saleDate = {};
      if (startDate) saleWhere.saleDate.gte = startDate;
      if (endDate) saleWhere.saleDate.lte = endDate;
    }

    const sales = await this.prisma.sale.findMany({
      where: saleWhere,
      select: {
        id: true,
        saleDate: true,
        amountDue: true,
        currency: true,
        ticketStatus: true,
      },
      orderBy: { saleDate: 'asc' },
    });

    const saleIds = sales.map((s) => s.id);
    const payments = await this.prisma.payment.findMany({
      where: {
        saleId: { in: saleIds },
        status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] },
      },
      select: {
        saleId: true,
        amount: true,
        currency: true,
        isRefund: true,
        paidAt: true,
        status: true,
      },
    });

    const paymentsBySale = new Map<string, typeof payments>();
    for (const p of payments) {
      const list = paymentsBySale.get(p.saleId) || [];
      list.push(p);
      paymentsBySale.set(p.saleId, list);
    }

    // Interval grouping: YYYY-MM or YYYY-MM-DD
    const intervalMap = new Map<string, { period: string; currency: string; salesCount: number; booked: Prisma.Decimal; received: Prisma.Decimal; refunded: Prisma.Decimal; outstanding: Prisma.Decimal }>();

    for (const s of sales) {
      const closed = CLOSED_SALE_STATUSES.includes(s.ticketStatus);
      const salePayments = paymentsBySale.get(s.id) || [];
      if (closed && !salePayments.length) continue;

      const period = interval === 'day'
        ? s.saleDate.toISOString().slice(0, 10) // YYYY-MM-DD
        : s.saleDate.toISOString().slice(0, 7);  // YYYY-MM

      const key = `${period}:${s.currency}`;
      let item = intervalMap.get(key);
      if (!item) {
        item = {
          period,
          currency: s.currency,
          salesCount: 0,
          booked: new Prisma.Decimal(0),
          received: new Prisma.Decimal(0),
          refunded: new Prisma.Decimal(0),
          outstanding: new Prisma.Decimal(0),
        };
        intervalMap.set(key, item);
      }

      let netPaid = new Prisma.Decimal(0);
      for (const p of salePayments) {
        const amt = new Prisma.Decimal(p.amount);
        netPaid = p.isRefund ? netPaid.sub(amt.abs()) : netPaid.add(amt);
        if (p.isRefund) {
          item.refunded = item.refunded.add(amt.isNegative() ? amt.neg() : amt);
        } else {
          item.received = item.received.add(amt);
        }
      }
      if (!closed) {
        item.salesCount++;
        item.booked = item.booked.add(s.amountDue);
        // per booking, so one customer's overpayment never hides what another still owes
        const owed = new Prisma.Decimal(s.amountDue).sub(netPaid);
        if (owed.gt(0)) item.outstanding = item.outstanding.add(owed);
      }
    }

    const rows = Array.from(intervalMap.values())
      .map((item) => {
        const netCollected = item.received.sub(item.refunded);
        return {
          period: item.period,
          currency: item.currency,
          salesCount: item.salesCount,
          bookedRevenue: toMoney(item.booked),
          collectedRevenue: toMoney(item.received),
          refundedRevenue: toMoney(item.refunded),
          netRevenue: toMoney(netCollected),
          outstandingRevenue: toMoney(item.outstanding),
        };
      })
      .sort((a, b) => a.period.localeCompare(b.period));

    return {
      interval,
      totalPeriods: rows.length,
      data: rows,
    };
  }

  // ───────────────────────── 6. Agent Performance Report ─────────────────────────

  async getAgentPerformanceReport(
    query: AgentReportQueryDto,
    actor: { id: string; role: UserRole },
  ): Promise<PaginatedReportResult<any>> {
    if (actor.role === UserRole.SUPPORT_AGENT || actor.role === UserRole.FINANCE_OFFICER) {
      throw new ForbiddenException('You do not have permission to view sales agent performance reports');
    }

    const { page = 1, pageSize = 25, q, sort } = query;
    const skip = (page - 1) * pageSize;
    const salesAgentId = this.resolveAgentScope(query.salesAgentId, actor);

    const userWhere: Prisma.UserWhereInput = {
      role: UserRole.SALES_AGENT,
      isActive: true,
    };

    if (salesAgentId) userWhere.id = salesAgentId;
    if (q?.trim()) {
      userWhere.OR = [
        { name: { contains: q.trim(), mode: 'insensitive' } },
        { email: { contains: q.trim(), mode: 'insensitive' } },
      ];
    }

    const [agents, total] = await Promise.all([
      this.prisma.user.findMany({
        where: userWhere,
        skip,
        take: pageSize,
        orderBy: parseSort(sort, { name: 'asc' }, AGENT_SORT),
        select: { id: true, name: true, email: true },
      }),
      this.prisma.user.count({ where: userWhere }),
    ]);

    if (agents.length === 0) {
      return { data: [], total: 0, page, pageSize };
    }

    const agentIds = agents.map((a) => a.id);
    const startDate = parseStartDate(query.startDate);
    const endDate = parseEndDate(query.endDate);

    const inqWhere: Prisma.InquiryWhereInput = { assignedTo: { in: agentIds } };
    const saleWhere: Prisma.SaleWhereInput = {
      salesAgentId: { in: agentIds },
      ticketStatus: { notIn: [...CLOSED_SALE_STATUSES] },
    };

    if (startDate || endDate) {
      inqWhere.createdAt = {};
      saleWhere.saleDate = {};
      if (startDate) {
        inqWhere.createdAt.gte = startDate;
        saleWhere.saleDate.gte = startDate;
      }
      if (endDate) {
        inqWhere.createdAt.lte = endDate;
        saleWhere.saleDate.lte = endDate;
      }
    }

    if (query.currency) saleWhere.currency = query.currency;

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
    for (const i of inquiriesAssigned) if (i.assignedTo) assignedMap.set(i.assignedTo, i._count);

    const convertedMap = new Map<string, number>();
    for (const c of inquiriesConverted) if (c.assignedTo) convertedMap.set(c.assignedTo, c._count);

    const salesMap = new Map<string, CurrencyTotals>();
    for (const s of salesData) {
      if (s.salesAgentId) addCurrencyTotal(salesMap, s.salesAgentId, s.currency, s._count, s._sum.amountDue, null);
    }

    const enriched = agents.map((agent) => {
      const assigned = assignedMap.get(agent.id) || 0;
      const converted = convertedMap.get(agent.id) || 0;
      const rate = assigned > 0 ? Number(((converted / assigned) * 100).toFixed(2)) : 0;
      const totals = salesMap.get(agent.id);
      const primary = totals ? primaryCurrency(totals) : null;
      const sale = {
        count: totals?.count ?? 0,
        total: primary?.total ?? new Prisma.Decimal(0),
        currency: primary?.currency ?? (query.currency || 'ETB'),
      };

      return {
        agentId: agent.id,
        agentName: agent.name,
        email: agent.email,
        inquiriesAssigned: assigned,
        inquiriesConverted: converted,
        conversionRatePercent: rate,
        salesCount: sale.count,
        totalSalesAmount: toMoney(sale.total),
        currency: sale.currency,
        totalsByCurrency: totals ? currencyList(totals) : [],
      };
    });

    return {
      data: enriched,
      total,
      page,
      pageSize,
    };
  }
}
