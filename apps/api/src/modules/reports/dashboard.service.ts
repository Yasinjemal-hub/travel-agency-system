import { Injectable } from '@nestjs/common';
import { CaseStatus, NotificationStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { eatToday } from '../../common/utils/eat-date';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { PrismaService } from '../../prisma/prisma.service';
import { AWAITING_RESPONSE_STATUSES } from '../inquiries/inquiry-status-machine';
import { SettingsService } from '../settings/settings.service';
import { CONFIRMED_SALE_STATUSES } from '../sales/sale-status-machine';
import { toMoney } from './financial-summary';
import { STANDARD_REPORTS, StandardReportsService } from './standard-reports.service';

const plusDays = (d: string, n: number) => new Date(new Date(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const eat = (d: string, end = false) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00.000'}+03:00`);

/** RPT-01: every number is counted with the same filter as the list its card opens. A card the role may not open is null. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly reports: StandardReportsService,
  ) {}

  async get(q: { from?: string; to?: string }, actor: { id: string; role: UserRole }, now = new Date()) {
    const to = (q.to ?? eatToday()).slice(0, 10);
    const from = (q.from ?? plusDays(to, -29)).slice(0, 10);
    const sales = actor.role === UserRole.SALES_AGENT;
    const support = actor.role === UserRole.SUPPORT_AGENT;
    const timestamps = { gte: eat(from), lte: eat(to, true) };
    const days = { gte: new Date(from), lte: new Date(to) };
    const sale: Prisma.SaleWhereInput = sales ? { salesAgentId: actor.id } : {};
    // the same scope as the inquiry list: own and unassigned
    const inquiry: Prisma.InquiryWhereInput = sales ? { OR: [{ assignedTo: actor.id }, { assignedTo: null }] } : {};
    const openCases: Prisma.SupportCaseWhereInput = {
      status: { notIn: [CaseStatus.RESOLVED, CaseStatus.CLOSED] },
      ...(sales ? { createdBy: actor.id } : support ? { OR: [{ assignedTo: actor.id }, { assignedTo: null }] } : {}),
    };
    const { inquiryOverdueHours } = await this.settings.get();
    const overdueBefore = new Date(now.getTime() - inquiryOverdueHours * 3_600_000);
    const mayOpen = (key: keyof typeof STANDARD_REPORTS) => (STANDARD_REPORTS[key].roles as UserRole[]).includes(actor.role);
    const messages = hasPermission(actor.role, 'INTEGRATIONS', 'READ');
    const telegram = (status: NotificationStatus) => this.prisma.notification.count({ where: { channel: 'TELEGRAM', status, createdAt: timestamps } });
    const departures = async (first: string, last: string) =>
      mayOpen('upcoming-departures') ? Number((await this.reports.build('upcoming-departures', { from: first, to: last }, actor, now)).totals.Departures) : null;
    const today = eatToday();
    const money = !support; // table 3.8a: support agents see support figures, not sales amounts

    const [customers, inquiries, pendingInquiries, overdueInquiries, confirmedSales, ticketsIssued, upcomingDepartures, todaysDepartures, pending, openCaseCount, telegramSent, telegramFailed, recent, byDay] = await Promise.all([
      this.prisma.customer.count(),
      this.prisma.inquiry.count({ where: { AND: [inquiry], createdAt: timestamps } }),
      this.prisma.inquiry.count({ where: { AND: [inquiry], status: { in: [...AWAITING_RESPONSE_STATUSES] } } }),
      this.prisma.inquiry.count({ where: { AND: [inquiry], status: { in: [...AWAITING_RESPONSE_STATUSES] }, respondedAt: null, createdAt: { lt: overdueBefore } } }),
      this.prisma.sale.count({ where: { ...sale, saleDate: days, ticketStatus: { in: [...CONFIRMED_SALE_STATUSES] } } }),
      this.prisma.sale.count({ where: { ...sale, issuedAt: timestamps } }),
      departures(today, plusDays(today, 7)),
      departures(today, today),
      mayOpen('pending-payments') ? this.unpaidSales(sales ? actor.id : null) : null,
      this.prisma.supportCase.count({ where: openCases }),
      messages ? telegram(NotificationStatus.SENT) : null,
      messages ? telegram(NotificationStatus.FAILED) : null,
      this.prisma.sale.findMany({
        where: sale,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 5,
        select: { id: true, reference: true, saleDate: true, ticketStatus: true, amountDue: true, currency: true, customer: { select: { fullName: true } }, segments: { orderBy: { sequence: 'asc' }, select: { origin: true, destination: true } } },
      }),
      this.prisma.sale.groupBy({ by: ['saleDate', 'currency'], where: { ...sale, saleDate: days, ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] } }, _count: { _all: true }, _sum: { amountDue: true }, orderBy: { saleDate: 'asc' } }),
    ]);

    const totals = new Map<string, Prisma.Decimal>();
    const counts = new Map<string, number>();
    for (const r of byDay) {
      const d = r.saleDate.toISOString().slice(0, 10);
      counts.set(d, (counts.get(d) ?? 0) + r._count._all);
      totals.set(r.currency, (totals.get(r.currency) ?? new Prisma.Decimal(0)).add(r._sum.amountDue ?? 0));
    }
    return {
      period: { from, to, today },
      inquiryOverdueHours, // the limit behind the "Overdue inquiries" card (INQ-08)
      cards: { customers, inquiries, pendingInquiries, overdueInquiries, confirmedSales, ticketsIssued, upcomingDepartures, todaysDepartures, pendingPayments: pending, openCases: openCaseCount, telegramSent, telegramFailed },
      salesTotals: money ? [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({ currency, amount: toMoney(v) })) : [],
      salesPerDay: [...counts].map(([date, count]) => ({ date, count })),
      recentSales: recent.map(({ customer, segments, amountDue, ...s }) => ({ ...s, customer: customer.fullName, route: segments.map((g) => `${g.origin}-${g.destination}`).join(', '), amountDue: money ? toMoney(amountDue) : null })),
    };
  }

  /** The number of rows of the pending-payments report, counted by the database (payments: COUNTED_PAYMENTS_WHERE). */
  private async unpaidSales(agentId: string | null): Promise<number> {
    const [row] = await this.prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT count(*)::int AS n
      FROM sales s
      LEFT JOIN (
        SELECT sale_id, sum(amount) AS paid FROM payments
        WHERE status = 'CONFIRMED' OR (status = 'REFUNDED' AND NOT is_refund)
        GROUP BY sale_id
      ) p ON p.sale_id = s.id
      WHERE s.ticket_status NOT IN ('CANCELLED', 'REFUNDED') AND s.amount_due > COALESCE(p.paid, 0)
        ${agentId ? Prisma.sql`AND s.sales_agent_id = ${agentId}::uuid` : Prisma.empty}`);
    return row.n;
  }
}
