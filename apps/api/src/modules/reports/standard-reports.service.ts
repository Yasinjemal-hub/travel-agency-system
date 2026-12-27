import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CaseStatus, InquiryStatus, NotificationStatus, NotificationType, PaymentStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { eatToday } from '../../common/utils/eat-date';
import { PrismaService } from '../../prisma/prisma.service';
import { COUNTED_PAYMENTS_WHERE, computeBalance } from '../payments/payment-rules';
import { StandardReportQueryDto } from './dto/standard-report-query.dto';
import { toMoney } from './financial-summary';

export interface StandardReport {
  key: string;
  title: string;
  columns: Array<{ key: string; header: string; width?: number; align?: 'right' }>;
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string | number>;
  /** The filters in force, as text, for the screen and the export header. */
  filters: string[];
  /** What the airline and destination filters can be set to: everything sold in the period. Sales reports only. */
  choices?: { airlines: string[]; destinations: string[] };
}
type Built = Omit<StandardReport, 'key' | 'title'>;
interface Actor {
  id: string;
  role: UserRole;
}

const D = Prisma.Decimal;
const { ADMIN, MANAGER, SALES_AGENT, SUPPORT_AGENT, FINANCE_OFFICER } = UserRole;
const CANCELLED: TicketStatus[] = [TicketStatus.CANCELLED, TicketStatus.REFUNDED];
const TZ = 'Africa/Addis_Ababa';

/** Table 3.8a "Reports": sales agents see their own activity, support agents support reports, finance financial reports. */
export const STANDARD_REPORTS = {
  'inquiry-summary': { title: 'Ticket Inquiry Report', roles: [ADMIN, MANAGER, SALES_AGENT] },
  'sales-by-airline': { title: 'Sales by Date and Airline', roles: [ADMIN, MANAGER, SALES_AGENT, FINANCE_OFFICER] },
  'sales-by-destination': { title: 'Sales by Destination', roles: [ADMIN, MANAGER, SALES_AGENT, FINANCE_OFFICER] },
  'customer-history': { title: 'Customer Purchase History', roles: [ADMIN, MANAGER, SALES_AGENT, FINANCE_OFFICER] },
  'upcoming-departures': { title: 'Upcoming Departures', roles: [ADMIN, MANAGER, SALES_AGENT] },
  'pending-payments': { title: 'Pending Payments', roles: [ADMIN, MANAGER, SALES_AGENT, FINANCE_OFFICER] },
  'payment-receipts': { title: 'Payment Receipts', roles: [ADMIN, MANAGER, FINANCE_OFFICER] },
  'cancelled-refunded': { title: 'Cancelled and Refunded Tickets', roles: [ADMIN, MANAGER, SALES_AGENT, FINANCE_OFFICER] },
  'support-performance': { title: 'Support Performance', roles: [ADMIN, MANAGER, SUPPORT_AGENT] },
} satisfies Record<string, { title: string; roles: UserRole[] }>;
export type StandardReportKey = keyof typeof STANDARD_REPORTS;

/** DD/MM/YYYY [HH:mm], East Africa Time. */
export const dmy = (d: Date | null | undefined, time = false) => {
  if (!d) return '';
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year}${time ? ` ${p.hour}:${p.minute}` : ''}`;
};
const flip = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
/** A DATE column has no time zone: format the stored day itself. */
const day = (d: Date | null | undefined) => (d ? flip(d.toISOString()) : '');

type Period = { from?: string; to?: string };
/** Days in East Africa Time, for timestamp columns. */
const range = (q: Period): { gte?: Date; lte?: Date } | undefined =>
  q.from || q.to
    ? { ...(q.from ? { gte: new Date(`${q.from.slice(0, 10)}T00:00:00.000+03:00`) } : {}), ...(q.to ? { lte: new Date(`${q.to.slice(0, 10)}T23:59:59.999+03:00`) } : {}) }
    : undefined;
/** Plain days, for DATE columns. */
const dateRange = (q: Period): { gte?: Date; lte?: Date } | undefined =>
  q.from || q.to ? { ...(q.from ? { gte: new Date(q.from.slice(0, 10)) } : {}), ...(q.to ? { lte: new Date(q.to.slice(0, 10)) } : {}) } : undefined;

/** Start of the day / week (Monday) / month a date falls in, as YYYY-MM-DD. */
export function periodOf(date: Date, interval: 'day' | 'week' | 'month'): string {
  const d = new Date(date.toISOString().slice(0, 10));
  if (interval === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (interval === 'month') d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}

/**
 * Where a trip goes: the last stop, or for a trip that ends where it began, the place with the longest stay. Every sale has
 * exactly one destination, so the report totals add up to the sales.
 */
export function tripDestination(segments: Array<{ origin: string; destination: string; departAt: Date; arriveAt: Date }>): string {
  if (!segments.length) return 'Unknown';
  const last = segments[segments.length - 1];
  if (segments.length === 1 || last.destination !== segments[0].origin) return last.destination;
  let best = segments[0];
  let longest = -1;
  for (let i = 0; i < segments.length - 1; i++) {
    const stay = segments[i + 1].departAt.getTime() - segments[i].arriveAt.getTime();
    if (stay > longest) {
      best = segments[i];
      longest = stay;
    }
  }
  return best.destination;
}

/** A sale counts under the airline of its first flight. */
const airlineOf = (s: { segments: Array<{ airline: string }> }) => s.segments[0]?.airline ?? 'Unknown';

/** Sums kept apart by currency (SAL-10). */
class Money {
  private readonly sums = new Map<string, Prisma.Decimal>();
  add(currency: string, v: Prisma.Decimal.Value) {
    this.sums.set(currency, (this.sums.get(currency) ?? new D(0)).add(v));
  }
  totals(label: string) {
    return Object.fromEntries([...this.sums].sort(([a], [b]) => a.localeCompare(b)).map(([c, v]) => [`${label} (${c})`, toMoney(v)]));
  }
}

const average = (minutes: number[]) => (minutes.length ? minutes.reduce((a, b) => a + b, 0) / minutes.length : null);
const hours = (minutes: number | null) => (minutes === null ? '-' : (minutes / 60).toFixed(1));
const percent = (a: number, b: number) => `${b ? ((a / b) * 100).toFixed(1) : '0.0'}%`;

/**
 * RPT-02, RPT-04 to RPT-09. One builder per report returns finished rows and totals; the screen and every export print
 * exactly that (RPT-10: the same rows and the same totals).
 */
@Injectable()
export class StandardReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async build(key: string, q: StandardReportQueryDto, actor: Actor, now = new Date()): Promise<StandardReport> {
    if (!Object.prototype.hasOwnProperty.call(STANDARD_REPORTS, key)) throw new NotFoundException('Unknown report');
    const def = STANDARD_REPORTS[key as StandardReportKey];
    if (!(def.roles as UserRole[]).includes(actor.role)) throw new ForbiddenException('Your role cannot open this report');
    if (q.from && q.to && q.to.slice(0, 10) < q.from.slice(0, 10)) {
      throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'The end date is before the start date' });
    }
    // Departures look forward: without dates, the next 7 days.
    const period: Period = key === 'upcoming-departures' ? this.departurePeriod(q) : q;
    const built = await this.builder(key as StandardReportKey, { ...q, ...period }, actor, now);
    const label = period.from || period.to ? `Period: ${period.from ? flip(period.from) : 'the beginning'} to ${period.to ? flip(period.to) : 'today'}` : 'Period: all dates';
    return { key, title: def.title, ...built, filters: [label, ...built.filters] };
  }

  private builder(key: StandardReportKey, q: StandardReportQueryDto, actor: Actor, now: Date): Promise<Built> {
    switch (key) {
      case 'inquiry-summary': return this.inquirySummary(q, actor);
      case 'sales-by-airline': return this.salesByAirline(q, actor);
      case 'sales-by-destination': return this.salesByDestination(q, actor);
      case 'customer-history': return this.customerHistory(q, actor);
      case 'upcoming-departures': return this.upcomingDepartures(q, actor, now);
      case 'pending-payments': return this.pendingPayments(q, actor);
      case 'payment-receipts': return this.paymentReceipts(q);
      case 'cancelled-refunded': return this.cancelledRefunded(q, actor);
      case 'support-performance': return this.supportPerformance(q);
    }
  }

  private departurePeriod(q: Period): Required<Period> {
    const from = (q.from ?? eatToday()).slice(0, 10);
    return { from, to: (q.to ?? new Date(new Date(from).getTime() + 7 * 86_400_000).toISOString()).slice(0, 10) };
  }

  private own(actor: Actor): { salesAgentId?: string } {
    return actor.role === UserRole.SALES_AGENT ? { salesAgentId: actor.id } : {};
  }

  // RPT-02
  private async inquirySummary(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    const list = await this.prisma.inquiry.findMany({
      where: { createdAt: range(q), ...(actor.role === UserRole.SALES_AGENT ? { assignedTo: actor.id } : {}) },
      select: { status: true, channel: true, agent: { select: { name: true } } },
    });
    const isConverted = (i: (typeof list)[number]) => i.status === InquiryStatus.CONVERTED_TO_SALE;
    const rows: Built['rows'] = [];
    const group = (label: string, of: (i: (typeof list)[number]) => string) => {
      const m = new Map<string, { n: number; converted: number }>();
      for (const i of list) {
        const g = m.get(of(i)) ?? { n: 0, converted: 0 };
        g.n++;
        if (isConverted(i)) g.converted++;
        m.set(of(i), g);
      }
      for (const [name, g] of [...m].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))) {
        rows.push({ group: label, name, inquiries: g.n, converted: g.converted, conversion: percent(g.converted, g.n) });
      }
    };
    group('Status', (i) => i.status);
    group('Agent', (i) => i.agent?.name ?? 'Unassigned');
    group('Channel', (i) => i.channel);
    const converted = list.filter(isConverted).length;
    return {
      columns: [
        { key: 'group', header: 'Grouped by', width: 14 },
        { key: 'name', header: 'Name', width: 26 },
        { key: 'inquiries', header: 'Inquiries', align: 'right' },
        { key: 'converted', header: 'Converted to sale', align: 'right' },
        { key: 'conversion', header: 'Conversion rate', align: 'right' },
      ],
      rows,
      totals: { Inquiries: list.length, 'Converted to sale': converted, 'Conversion rate': percent(converted, list.length) },
      filters: [],
    };
  }

  /** RPT-04 / RPT-05: the period's sales, narrowed by the same airline and destination the rows are grouped by. */
  private async soldIn(q: StandardReportQueryDto, actor: Actor) {
    const all = await this.liveSales(q, actor);
    const distinct = (of: (s: (typeof all)[number]) => string) => [...new Set(all.map(of))].sort((a, b) => a.localeCompare(b));
    return {
      sales: all.filter((s) => (!q.airline || airlineOf(s) === q.airline) && (!q.destination || tripDestination(s.segments) === q.destination)),
      choices: { airlines: distinct(airlineOf), destinations: distinct((s) => tripDestination(s.segments)) },
      filters: [...(q.airline ? [`Airline: ${q.airline}`] : []), ...(q.destination ? [`Destination: ${q.destination}`] : [])],
    };
  }

  private liveSales(q: StandardReportQueryDto, actor: Actor) {
    return this.prisma.sale.findMany({
      where: { saleDate: dateRange(q), ticketStatus: { notIn: CANCELLED }, ...this.own(actor) },
      select: {
        saleDate: true,
        amountDue: true,
        currency: true,
        _count: { select: { passengers: true } },
        segments: { orderBy: { sequence: 'asc' }, select: { airline: true, origin: true, destination: true, departAt: true, arriveAt: true } },
      },
    });
  }

  private groupSales(sales: Awaited<ReturnType<StandardReportsService['liveSales']>>, keyOf: (s: (typeof sales)[number]) => string[]) {
    const m = new Map<string, { parts: string[]; currency: string; sales: number; passengers: number; amount: Prisma.Decimal }>();
    const total = new Money();
    let passengers = 0;
    for (const s of sales) {
      const parts = keyOf(s);
      const k = JSON.stringify([...parts, s.currency]);
      const g = m.get(k) ?? { parts, currency: s.currency, sales: 0, passengers: 0, amount: new D(0) };
      g.sales++;
      g.passengers += s._count.passengers;
      g.amount = g.amount.add(s.amountDue);
      m.set(k, g);
      passengers += s._count.passengers;
      total.add(s.currency, s.amountDue);
    }
    return { groups: [...m.values()], totals: { Sales: sales.length, Passengers: passengers, ...total.totals('Total') } };
  }

  // RPT-04: a sale counts once, under the airline of its first flight
  private async salesByAirline(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    const interval = q.interval ?? 'day';
    const { sales, choices, filters } = await this.soldIn(q, actor);
    const { groups, totals } = this.groupSales(sales, (s) => [periodOf(s.saleDate, interval), airlineOf(s)]);
    groups.sort((a, b) => a.parts[0].localeCompare(b.parts[0]) || a.parts[1].localeCompare(b.parts[1]) || a.currency.localeCompare(b.currency));
    return {
      columns: [
        { key: 'period', header: interval === 'day' ? 'Date' : interval === 'week' ? 'Week starting' : 'Month', width: 14 },
        { key: 'airline', header: 'Airline', width: 26 },
        { key: 'sales', header: 'Sales', align: 'right' },
        { key: 'passengers', header: 'Passengers', align: 'right' },
        { key: 'amount', header: 'Amount', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
      ],
      rows: groups.map((g) => ({
        period: interval === 'month' ? flip(g.parts[0]).slice(3) : flip(g.parts[0]),
        airline: g.parts[1],
        sales: g.sales,
        passengers: g.passengers,
        amount: toMoney(g.amount),
        currency: g.currency,
      })),
      totals,
      filters: [`Grouped by ${interval}`, ...filters, 'Cancelled and refunded sales are not included'],
      choices,
    };
  }

  // RPT-05
  private async salesByDestination(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    const { sales, choices, filters } = await this.soldIn(q, actor);
    const { groups, totals } = this.groupSales(sales, (s) => [tripDestination(s.segments)]);
    groups.sort((a, b) => b.sales - a.sales || a.parts[0].localeCompare(b.parts[0]) || a.currency.localeCompare(b.currency));
    const airports = await this.prisma.airport.findMany({ where: { iataCode: { in: groups.map((g) => g.parts[0]) } }, select: { iataCode: true, city: true } });
    return {
      columns: [
        { key: 'destination', header: 'Destination', width: 12 },
        { key: 'city', header: 'City', width: 22 },
        { key: 'sales', header: 'Sales', align: 'right' },
        { key: 'passengers', header: 'Passengers', align: 'right' },
        { key: 'amount', header: 'Amount', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
      ],
      rows: groups.map((g) => ({
        destination: g.parts[0],
        city: airports.find((a) => a.iataCode === g.parts[0])?.city ?? '',
        sales: g.sales,
        passengers: g.passengers,
        amount: toMoney(g.amount),
        currency: g.currency,
      })),
      totals,
      filters: [...filters, 'Cancelled and refunded sales are not included'],
      choices,
    };
  }

  // RPT-06: the customer's sales, each followed by its payments
  private async customerHistory(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    if (!q.customerId) throw new BadRequestException({ code: 'CUSTOMER_REQUIRED', message: 'Choose a customer' });
    const customer = await this.prisma.customer.findUnique({ where: { id: q.customerId }, select: { fullName: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    const sales = await this.prisma.sale.findMany({
      where: { customerId: q.customerId, saleDate: dateRange(q), ...this.own(actor) },
      orderBy: [{ saleDate: 'asc' }, { reference: 'asc' }],
      include: { segments: { orderBy: { sequence: 'asc' } }, payments: { orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] } },
    });
    const sold = new Money();
    const paid = new Money();
    const rows: Built['rows'] = [];
    for (const s of sales) {
      if (!CANCELLED.includes(s.ticketStatus)) sold.add(s.currency, s.amountDue);
      rows.push({
        date: day(s.saleDate), entry: 'Sale', reference: s.reference, details: s.segments.map((g) => `${g.origin}-${g.destination}`).join(', '),
        status: s.ticketStatus, saleAmount: toMoney(s.amountDue), payment: null, currency: s.currency,
      });
      for (const p of s.payments) {
        // same rule as COUNTED_PAYMENTS_WHERE
        if (p.status === PaymentStatus.CONFIRMED || (!p.isRefund && p.status === PaymentStatus.REFUNDED)) paid.add(p.currency, p.amount);
        rows.push({
          date: dmy(p.paidAt), entry: p.isRefund ? 'Refund' : 'Payment', reference: p.paymentReference, details: `${s.reference}, ${p.method}`,
          status: p.status, saleAmount: null, payment: toMoney(p.amount), currency: p.currency,
        });
      }
    }
    return {
      columns: [
        { key: 'date', header: 'Date', width: 12 },
        { key: 'entry', header: 'Entry', width: 10 },
        { key: 'reference', header: 'Reference', width: 18 },
        { key: 'details', header: 'Details', width: 28 },
        { key: 'status', header: 'Status', width: 18 },
        { key: 'saleAmount', header: 'Sale amount', align: 'right' },
        { key: 'payment', header: 'Payment', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
      ],
      rows,
      totals: { Sales: sales.length, ...sold.totals('Sales total'), ...paid.totals('Net paid') },
      filters: [`Customer: ${customer.fullName}`, 'Totals leave out cancelled sales and unconfirmed payments'],
    };
  }

  // RPT-07: one row per passenger, with the state of the departure reminder
  private async upcomingDepartures(q: StandardReportQueryDto, actor: Actor, now: Date): Promise<Built> {
    const window = range(q)!;
    const sales = await this.prisma.sale.findMany({
      where: { ticketStatus: { notIn: [...CANCELLED, TicketStatus.TRAVEL_COMPLETED] }, segments: { some: { departAt: window } }, ...this.own(actor) },
      select: {
        id: true, reference: true, pnr: true, ticketStatus: true,
        customer: { select: { fullName: true, phone: true } },
        segments: { orderBy: { departAt: 'asc' }, take: 1 },
        passengers: { orderBy: { createdAt: 'asc' }, select: { fullName: true, ticketNumber: true } },
      },
    });
    // The first departure is the one the reminder is for; a flight that has left is no longer upcoming.
    const due = sales
      .filter((s) => s.segments[0].departAt >= window.gte! && s.segments[0].departAt <= window.lte! && s.segments[0].departAt > now)
      .sort((a, b) => a.segments[0].departAt.getTime() - b.segments[0].departAt.getTime() || a.reference.localeCompare(b.reference));
    const reminders = await this.prisma.notification.findMany({
      where: { type: NotificationType.PRE_DEPARTURE_REMINDER, relatedType: 'sales', relatedId: { in: due.map((s) => s.id) }, status: { not: NotificationStatus.CANCELLED } },
      orderBy: [{ scheduledFor: 'asc' }, { createdAt: 'asc' }],
      select: { relatedId: true, status: true, scheduledFor: true, sentAt: true, failureKind: true },
    });
    const statusOf = (s: (typeof due)[number]) => {
      const mine = reminders.filter((r) => r.relatedId === s.id);
      const sent = mine.filter((r) => r.status === NotificationStatus.SENT).pop();
      const waiting = mine.find((r) => r.status === NotificationStatus.QUEUED || r.status === NotificationStatus.SENDING);
      const skipped = mine.find((r) => r.status === NotificationStatus.SKIPPED);
      if (sent) return `Sent ${dmy(sent.sentAt, true)}`;
      if (waiting) return waiting.scheduledFor ? `Scheduled ${dmy(waiting.scheduledFor, true)}` : 'Scheduled';
      if (mine.some((r) => r.status === NotificationStatus.FAILED)) return 'Failed';
      if (skipped?.failureKind === 'NO_LINKED_CHAT') return 'Not sent: no linked Telegram';
      if (skipped?.failureKind === 'DISABLED_IN_SETTINGS') return 'Not sent: switched off';
      if (skipped) return 'Not sent: Telegram blocked';
      return s.ticketStatus === TicketStatus.TICKET_ISSUED ? 'Not scheduled' : 'Ticket not issued';
    };
    const rows = due.flatMap((s) => {
      const g = s.segments[0];
      const base = {
        departure: dmy(g.departAt, true), route: `${g.origin}-${g.destination}`, flight: `${g.airline} ${g.flightNo}`.trim(), reference: s.reference,
        pnr: s.pnr ?? '', customer: s.customer.fullName, phone: s.customer.phone, status: s.ticketStatus, reminder: statusOf(s),
      };
      return s.passengers.length
        ? s.passengers.map((p) => ({ ...base, passenger: p.fullName, ticket: p.ticketNumber ?? '' }))
        : [{ ...base, passenger: '(no passenger recorded)', ticket: '' }];
    });
    return {
      columns: [
        { key: 'departure', header: 'Departure (EAT)', width: 17 },
        { key: 'route', header: 'Route', width: 11 },
        { key: 'flight', header: 'Flight', width: 22 },
        { key: 'passenger', header: 'Passenger', width: 22 },
        { key: 'ticket', header: 'Ticket no.', width: 16 },
        { key: 'reference', header: 'Sale', width: 16 },
        { key: 'pnr', header: 'PNR', width: 9 },
        { key: 'customer', header: 'Customer', width: 20 },
        { key: 'phone', header: 'Phone', width: 15 },
        { key: 'status', header: 'Status', width: 15 },
        { key: 'reminder', header: 'Reminder', width: 24 },
      ],
      rows,
      totals: { Departures: due.length, Passengers: due.reduce((n, s) => n + s.passengers.length, 0) },
      filters: [],
    };
  }

  // RPT-08
  private async pendingPayments(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    const sales = await this.prisma.sale.findMany({
      where: { saleDate: dateRange(q), ticketStatus: { notIn: CANCELLED }, ...this.own(actor) },
      orderBy: [{ saleDate: 'asc' }, { reference: 'asc' }],
      select: {
        reference: true, saleDate: true, paymentDueDate: true, amountDue: true, currency: true, ticketStatus: true,
        customer: { select: { fullName: true, phone: true } },
        salesAgent: { select: { name: true } },
        payments: { where: COUNTED_PAYMENTS_WHERE, select: { amount: true, isRefund: true } },
      },
    });
    const due = new Money();
    const paid = new Money();
    const open = new Money();
    const rows: Built['rows'] = [];
    for (const s of sales) {
      const sum = (refund: boolean) => s.payments.filter((p) => p.isRefund === refund).reduce((t, p) => t.add(p.amount), new D(0));
      const b = computeBalance({ amountDue: s.amountDue, received: sum(false), refunded: sum(true).neg(), pending: 0 });
      if (b.outstanding.lte(0)) continue;
      due.add(s.currency, s.amountDue);
      paid.add(s.currency, b.netPaid);
      open.add(s.currency, b.outstanding);
      rows.push({
        reference: s.reference, saleDate: day(s.saleDate), customer: s.customer.fullName, phone: s.customer.phone, agent: s.salesAgent?.name ?? '', status: s.ticketStatus,
        dueDate: day(s.paymentDueDate), amountDue: toMoney(s.amountDue), paid: toMoney(b.netPaid), balance: toMoney(b.outstanding), currency: s.currency,
      });
    }
    return {
      columns: [
        { key: 'reference', header: 'Sale', width: 16 },
        { key: 'saleDate', header: 'Sale date', width: 12 },
        { key: 'customer', header: 'Customer', width: 22 },
        { key: 'phone', header: 'Phone', width: 15 },
        { key: 'agent', header: 'Agent', width: 18 },
        { key: 'status', header: 'Status', width: 16 },
        { key: 'dueDate', header: 'Payment due', width: 12 },
        { key: 'amountDue', header: 'Amount due', align: 'right' },
        { key: 'paid', header: 'Paid', align: 'right' },
        { key: 'balance', header: 'Balance', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
      ],
      rows,
      totals: { Sales: rows.length, ...due.totals('Amount due'), ...paid.totals('Paid'), ...open.totals('Balance') },
      filters: [],
    };
  }

  /** SAL-03: each payment with the receipts stored for it. Refunds are money going out and have none; a rejected payment is only listed when it has one. */
  private async paymentReceipts(q: StandardReportQueryDto): Promise<Built> {
    const where: Prisma.PaymentWhereInput = { paidAt: range(q), isRefund: false };
    const [payments, files] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: [{ paidAt: 'desc' }, { paymentReference: 'desc' }],
        select: {
          id: true, paymentReference: true, paidAt: true, amount: true, currency: true, method: true, status: true,
          sale: { select: { reference: true, customer: { select: { fullName: true } } } },
          receiver: { select: { name: true } },
          confirmer: { select: { name: true } },
        },
      }),
      this.prisma.attachment.findMany({ where: { ownerType: 'payment', sale: { payments: { some: where } } }, orderBy: { createdAt: 'asc' }, select: { ownerId: true, fileName: true } }),
    ]);
    const receipts = new Map<string, string[]>();
    for (const f of files) receipts.set(f.ownerId, [...(receipts.get(f.ownerId) ?? []), f.fileName]);
    const rejected: PaymentStatus[] = [PaymentStatus.FAILED, PaymentStatus.CANCELLED];
    const listed = payments.filter((p) => receipts.has(p.id) || !rejected.includes(p.status));
    const withReceipt = listed.filter((p) => receipts.has(p.id)).length;
    return {
      columns: [
        { key: 'paidAt', header: 'Paid at', width: 17 },
        { key: 'payment', header: 'Payment', width: 16 },
        { key: 'sale', header: 'Sale', width: 16 },
        { key: 'customer', header: 'Customer', width: 22 },
        { key: 'method', header: 'Method', width: 15 },
        { key: 'amount', header: 'Amount', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
        { key: 'status', header: 'Status', width: 12 },
        { key: 'recordedBy', header: 'Recorded by', width: 18 },
        { key: 'confirmedBy', header: 'Confirmed by', width: 18 },
        { key: 'receipt', header: 'Receipt', width: 26 },
      ],
      rows: listed.map((p) => ({
        // not columns: what the screen needs to open the receipt
        paymentId: p.id, receiptCount: receipts.get(p.id)?.length ?? 0,
        paidAt: dmy(p.paidAt, true), payment: p.paymentReference, sale: p.sale.reference, customer: p.sale.customer.fullName, method: p.method,
        amount: toMoney(p.amount), currency: p.currency, status: p.status, recordedBy: p.receiver?.name ?? '', confirmedBy: p.confirmer?.name ?? '',
        receipt: receipts.get(p.id)?.join(', ') ?? 'Missing',
      })),
      totals: { Payments: listed.length, 'With receipt': withReceipt, 'Missing receipt': listed.length - withReceipt },
      filters: [],
    };
  }

  // RPT-08: by the day the ticket was cancelled (without one, the day of the last refund).
  // SAL-04: a part refund on a sale that goes ahead is listed too, under the sale's current status.
  private async cancelledRefunded(q: StandardReportQueryDto, actor: Actor): Promise<Built> {
    const list = await this.prisma.sale.findMany({
      where: {
        OR: [{ ticketStatus: { in: CANCELLED } }, { payments: { some: { isRefund: true, status: PaymentStatus.CONFIRMED } } }],
        ...this.own(actor),
      },
      select: {
        reference: true, cancelledAt: true, updatedAt: true, cancellationReason: true, amountDue: true, currency: true, ticketStatus: true,
        customer: { select: { fullName: true } },
        salesAgent: { select: { name: true } },
        payments: { where: { isRefund: true, status: PaymentStatus.CONFIRMED }, orderBy: { paidAt: 'desc' }, select: { amount: true, paidAt: true, statusReason: true, note: true } },
      },
    });
    const r = range(q);
    const sales = list
      .map((s) => ({ ...s, at: s.cancelledAt ?? s.payments[0]?.paidAt ?? s.updatedAt }))
      .filter((s) => (!r?.gte || s.at >= r.gte) && (!r?.lte || s.at <= r.lte))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    const value = new Money();
    const refunded = new Money();
    const rows = sales.map((s) => {
      const back = s.payments.reduce((t, p) => t.sub(p.amount), new D(0)); // refund rows are negative
      value.add(s.currency, s.amountDue);
      refunded.add(s.currency, back);
      return {
        date: dmy(s.at), reference: s.reference, customer: s.customer.fullName, agent: s.salesAgent?.name ?? '', status: s.ticketStatus,
        reason: s.cancellationReason ?? s.payments[0]?.statusReason ?? s.payments[0]?.note ?? '', amountDue: toMoney(s.amountDue), refunded: toMoney(back), currency: s.currency,
      };
    });
    return {
      columns: [
        { key: 'date', header: 'Date', width: 12 },
        { key: 'reference', header: 'Sale', width: 16 },
        { key: 'customer', header: 'Customer', width: 22 },
        { key: 'agent', header: 'Agent', width: 18 },
        { key: 'status', header: 'Status', width: 12 },
        { key: 'reason', header: 'Reason', width: 30 },
        { key: 'amountDue', header: 'Sale amount', align: 'right' },
        { key: 'refunded', header: 'Refunded', align: 'right' },
        { key: 'currency', header: 'Currency', width: 10 },
      ],
      rows,
      totals: { Tickets: rows.length, ...value.totals('Sale amount'), ...refunded.totals('Refunded') },
      filters: [],
    };
  }

  // RPT-09 / SUP-06: cases opened in the period; resolved = those of them that are resolved or closed now
  private async supportPerformance(q: StandardReportQueryDto): Promise<Built> {
    const list = await this.prisma.supportCase.findMany({
      where: { createdAt: range(q) },
      select: {
        status: true, createdAt: true, firstResponseAt: true, resolvedAt: true, escalatedAt: true,
        assignee: { select: { name: true } },
        category: { select: { name: true } },
      },
    });
    const minutes = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / 60_000);
    const stats = (cases: typeof list) => ({
      opened: cases.length,
      resolved: cases.filter((c) => c.status === CaseStatus.RESOLVED || c.status === CaseStatus.CLOSED).length,
      escalated: cases.filter((c) => c.escalatedAt).length,
      firstResponse: hours(average(cases.filter((c) => c.firstResponseAt).map((c) => minutes(c.createdAt, c.firstResponseAt!)))),
      resolution: hours(average(cases.filter((c) => c.resolvedAt).map((c) => minutes(c.createdAt, c.resolvedAt!)))),
    });
    const rows: Built['rows'] = [];
    const group = (label: string, of: (c: (typeof list)[number]) => string) => {
      for (const name of [...new Set(list.map(of))].sort((a, b) => a.localeCompare(b))) {
        rows.push({ group: label, name, ...stats(list.filter((c) => of(c) === name)) });
      }
    };
    group('Agent', (c) => c.assignee?.name ?? 'Unassigned');
    group('Category', (c) => c.category.name);
    const all = stats(list);
    return {
      columns: [
        { key: 'group', header: 'Grouped by', width: 12 },
        { key: 'name', header: 'Name', width: 24 },
        { key: 'opened', header: 'Cases opened', align: 'right' },
        { key: 'resolved', header: 'Resolved', align: 'right' },
        { key: 'escalated', header: 'Escalated', align: 'right' },
        { key: 'firstResponse', header: 'Avg first response (h)', align: 'right' },
        { key: 'resolution', header: 'Avg resolution (h)', align: 'right' },
      ],
      rows,
      totals: {
        'Cases opened': all.opened, Resolved: all.resolved, Escalated: all.escalated,
        'Average first response (hours)': all.firstResponse, 'Average resolution (hours)': all.resolution,
      },
      filters: [],
    };
  }
}
