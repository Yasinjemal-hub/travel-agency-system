import {
  Injectable,
  Optional,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InquiryStatus, PaymentStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { ReferenceService } from '../../common/references/reference.service';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { SALES_ROLES } from '../../common/constants/sales-roles';
import { auditTime } from '../../common/utils/audit-time';
import { eatToday } from '../../common/utils/eat-date';
import { customerMatches, likeTerm, whereAll } from '../../common/utils/list-search';
import { changedFields } from '../customers/customers.service';
import { PassengersService, PASSENGER_SELECT } from '../passengers/passengers.service';
import { expectedPassengers } from '../passengers/passenger-rules';
import { missingFlight, missingFlightMessage } from './trip-rules';
import { SettingsService } from '../settings/settings.service';
import { syncDepartureReminders } from '../scheduler/departure-schedule';
import { ledgerBalance } from '../payments/sale-balance';
import { paymentButtons } from '../integrations/telegram/booking-buttons';
import { AGENCY_NAME, formatDate, formatMoney } from '../integrations/telegram/telegram-templates';
import { paymentDetailsText } from './payment-details';
import { randomUUID } from 'crypto';
import { validateInquiryTransition } from '../inquiries/inquiry-status-machine';
import {
  CreateSaleDto,
  UpdateSaleDto,
  ChangeSaleStatusDto,
  IssueTicketsDto,
  RescheduleSaleDto,
  SaleListQueryDto,
  SaleSegmentDto,
  SaleSortField,
} from './dto/sale.dto';
import {
  CLOSED_SALE_STATUSES,
  CONFIRMED_SALE_STATUSES,
  EDITABLE_SALE_STATUSES,
  EVIDENCE_REQUIRED,
  computeSaleTotals,
  validateTicketTransition,
} from './sale-status-machine';

/** The authenticated user acting on a sale, plus request info for the audit log. */
export interface SalesActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

/** Inquiry conversion input: POST /sales {inquiryId, ...} and POST /inquiries/:id/convert. */
export type ConversionInput = Omit<CreateSaleDto, 'inquiryId'> & { optionId: string };

type Tx = Prisma.TransactionClient;

const HISTORY_LIMIT = 500;

/** A second click on "Send payment details" this soon is not a second message; later the agent may send them again. */
const RESEND_AFTER_MS = 5 * 60_000;

/** Statuses after which the PNR is part of an issued ticket and cannot change here. */
const PNR_LOCKED: readonly TicketStatus[] = [
  TicketStatus.TICKET_ISSUED,
  TicketStatus.TRAVEL_COMPLETED,
  TicketStatus.CANCELLED,
  TicketStatus.REFUNDED,
];

/** What expectedPassengers and missingFlight need: the party, the trip and the option the sale was made from. */
const PARTY_SELECT = {
  adults: true,
  children: true,
  infants: true,
  tripType: true,
  origin: true,
  destination: true,
  returnDate: true,
  legs: true,
  options: { where: { selected: true }, take: 1, select: { totalPrice: true, flightNumbers: true } },
} satisfies Prisma.InquirySelect;

const DETAIL_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true, email: true, isActive: true } },
  salesAgent: { select: { id: true, name: true, email: true, role: true } },
  inquiry: { select: { id: true, reference: true, status: true, ...PARTY_SELECT } },
  segments: { orderBy: { sequence: 'asc' } },
  // Loaded with the encrypted column so PassengersService can mask it; never returned as loaded.
  passengers: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: PASSENGER_SELECT },
} satisfies Prisma.SaleInclude;

const LIST_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true } },
  salesAgent: { select: { id: true, name: true } },
  inquiry: { select: { id: true, reference: true } },
} satisfies Prisma.SaleInclude;

/** Audit snapshot: the sale's own columns plus its travel details. */
const SNAPSHOT_INCLUDE = {
  segments: {
    orderBy: { sequence: 'asc' },
    select: { sequence: true, airline: true, flightNo: true, origin: true, destination: true, departAt: true, arriveAt: true, travelClass: true },
  },
} satisfies Prisma.SaleInclude;
type SaleSnapshot = Prisma.SaleGetPayload<{ include: typeof SNAPSHOT_INCLUDE }>;

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

function parseJson(v: string | null): Record<string, unknown> | null {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** SAL-01 travel details: each segment is a real hop, and segments follow each other in time. */
export function validateSegments(segments: SaleSegmentDto[]) {
  segments.forEach((s, i) => {
    if (s.origin === s.destination) {
      throw bad('INVALID_SEGMENT', `Segment ${i + 1}: origin and destination must differ`);
    }
    if (new Date(s.arriveAt) < new Date(s.departAt)) {
      throw bad('INVALID_SEGMENT', `Segment ${i + 1}: arrival cannot be before departure`);
    }
    if (i > 0 && new Date(s.departAt) < new Date(segments[i - 1].arriveAt)) {
      throw bad('INVALID_SEGMENT', `Segment ${i + 1} departs before segment ${i} arrives; list segments in travel order`);
    }
  });
  return segments.map((s, i) => ({
    sequence: i + 1,
    airline: s.airline,
    flightNo: s.flightNo,
    origin: s.origin,
    destination: s.destination,
    departAt: new Date(s.departAt),
    arriveAt: new Date(s.arriveAt),
    travelClass: s.travelClass,
  }));
}

function assertSaleDate(date: string) {
  if (date.slice(0, 10) > eatToday()) throw bad('SALE_DATE_IN_FUTURE', 'Sale date cannot be in the future');
}

/** The payment due date cannot precede the sale itself (the database enforces it too). */
function assertDueDate(due: string | null | undefined, saleDate: string) {
  if (due && due.slice(0, 10) < saleDate.slice(0, 10)) throw bad('PAYMENT_DUE_BEFORE_SALE', 'The payment due date cannot be before the sale date');
}

function assertDiscountReason(discount: Prisma.Decimal, reason: string | null | undefined) {
  if (discount.gt(0) && !reason) {
    throw bad('DISCOUNT_REASON_REQUIRED', 'A discount needs a discountReason (it is kept in the audit trail)');
  }
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
    private readonly passengers: PassengersService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  private async agencySettings() {
    return this.settings ? await this.settings.get() : null;
  }

  // ───────────────────────── access rules ─────────────────────────

  /** USR-04: a sales agent works with own sales only. 404, so other agents' sales are not revealed. */
  private assertCanAccess(sale: { id: string; salesAgentId: string | null }, actor: SalesActor) {
    if (actor.role === UserRole.SALES_AGENT && sale.salesAgentId !== actor.id) {
      throw new NotFoundException(`Sale with ID ${sale.id} not found`);
    }
  }

  private async assertActiveCustomer(tx: Tx, customerId: string) {
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true, fullName: true, passportNoEnc: true, passportExpiry: true, nationality: true, gender: true, dateOfBirth: true, isActive: true },
    });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    if (!customer.isActive) {
      throw bad('CUSTOMER_INACTIVE', `Customer ${customer.fullName} is deactivated; reactivate the profile first (CUS-06)`);
    }
    return customer;
  }

  /** The owning agent must be an active user with a sales role. */
  private async assertSalesUser(tx: Tx, userId: string) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, isActive: true } });
    if (!user) throw new NotFoundException({ code: 'AGENT_NOT_FOUND', message: 'Sales agent not found' });
    if (!user.isActive) throw bad('AGENT_INACTIVE', `${user.name} is deactivated and cannot own sales`);
    if (!SALES_ROLES.includes(user.role)) {
      throw bad('AGENT_NOT_SALES', `${user.name} (${user.role}) cannot own sales; choose a sales agent or manager`, {
        allowedRoles: SALES_ROLES,
      });
    }
  }

  /** Who owns a new sale: requested (Manager/Admin), else the fallback (inquiry's agent), else the actor. */
  private async resolveAgent(tx: Tx, requested: string | undefined, actor: SalesActor, fallback?: string | null) {
    if (requested && actor.role === UserRole.SALES_AGENT && requested !== actor.id) {
      throw new ForbiddenException({ code: 'ASSIGN_FORBIDDEN', message: 'Sales agents can only record sales for themselves' });
    }
    const agentId = requested ?? fallback ?? (SALES_ROLES.includes(actor.role) ? actor.id : null);
    if (!agentId) throw bad('SALES_AGENT_REQUIRED', 'Choose the sales agent who owns this sale (salesAgentId)');
    await this.assertSalesUser(tx, agentId);
    return agentId;
  }

  // ───────────────────────── transaction helpers ─────────────────────────

  /** Loads the sale with a row lock: concurrent changes to one sale run one after another. */
  private async lockSale(tx: Tx, id: string): Promise<SaleSnapshot> {
    await tx.$queryRaw`SELECT id FROM sales WHERE id = ${id}::uuid FOR UPDATE`;
    const sale = await tx.sale.findUnique({ where: { id }, include: SNAPSHOT_INCLUDE });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    return sale;
  }

  /** Optimistic locking: a change based on an outdated read is refused, never silently applied. */
  private assertVersion(sale: { version: number; reference: string }, version: number) {
    if (sale.version !== version) {
      throw new ConflictException({
        code: 'STALE_VERSION',
        message: `Sale ${sale.reference} was changed by someone else (now version ${sale.version}); reload and try again`,
        fields: { currentVersion: sale.version, yourVersion: version },
      });
    }
  }

  private async audit(
    tx: Tx,
    actor: SalesActor,
    entityType: 'sales' | 'inquiries',
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType,
        entityId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
        createdAt: auditTime(),
      },
    });
  }

  // ───────────────────────── queries ─────────────────────────

  async findOne(id: string, actor: SalesActor) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    this.assertCanAccess(sale, actor);

    const { inquiry } = sale;
    return {
      ...sale,
      inquiry: inquiry ? { id: inquiry.id, reference: inquiry.reference, status: inquiry.status } : null,
      /** People the price covers; tickets wait until they are all on the sale. Null when there is no such number. */
      expectedPassengers: expectedPassengers(sale),
      /** The flight a return or multi-city trip still lacks; tickets wait for it. Null when the trip is complete. */
      missingFlight: missingFlight(sale),
      // masked, and without date of birth / passport data for roles that do not sell
      passengers: sale.passengers.map((p) => this.passengers.present(p, actor)),
      isEditable: EDITABLE_SALE_STATUSES.includes(sale.ticketStatus),
    };
  }

  /** List / search / filter, with per-currency totals of everything matching (SAL-10: never mixed). */
  async findAll(query: SaleListQueryDto, actor: SalesActor) {
    const { page = 1, pageSize = 25 } = query;
    const conds: Prisma.Sql[] = [];
    const inStatus = (statuses: readonly TicketStatus[]) => Prisma.sql`s.ticket_status IN (${Prisma.join(statuses.map((v) => Prisma.sql`${v}::"TicketStatus"`))})`;

    if (actor.role === UserRole.SALES_AGENT) conds.push(Prisma.sql`s.sales_agent_id = ${actor.id}::uuid`);
    if (query.salesAgentId) conds.push(Prisma.sql`s.sales_agent_id = ${query.salesAgentId === 'me' ? actor.id : query.salesAgentId}::uuid`);
    if (query.status) conds.push(inStatus([query.status]));
    if (query.customerId) conds.push(Prisma.sql`s.customer_id = ${query.customerId}::uuid`);
    if (query.inquiryId) conds.push(Prisma.sql`s.inquiry_id = ${query.inquiryId}::uuid`);
    if (query.currency) conds.push(Prisma.sql`s.currency = ${query.currency}`);
    if (query.confirmed === 'true') conds.push(inStatus(CONFIRMED_SALE_STATUSES));
    if (query.issuedFrom) conds.push(Prisma.sql`s.issued_at >= ${new Date(`${query.issuedFrom.slice(0, 10)}T00:00:00.000+03:00`)}`);
    if (query.issuedTo) conds.push(Prisma.sql`s.issued_at <= ${new Date(`${query.issuedTo.slice(0, 10)}T23:59:59.999+03:00`)}`);
    if (query.saleDateFrom) conds.push(Prisma.sql`s.sale_date >= ${query.saleDateFrom.slice(0, 10)}::date`);
    if (query.saleDateTo) conds.push(Prisma.sql`s.sale_date <= ${query.saleDateTo.slice(0, 10)}::date`);

    const q = query.q?.trim();
    if (q) {
      const like = likeTerm(q);
      conds.push(Prisma.sql`(s.reference ILIKE ${like} OR s.pnr ILIKE ${like} OR ${customerMatches(Prisma.sql`s.customer_id`, q)}
        OR s.inquiry_id = ANY((SELECT array_agg(id) FROM inquiries WHERE reference ILIKE ${like})::uuid[]))`);
    }

    const where = whereAll(conds);
    const [field, dir] = (query.sort ?? 'createdAt:desc').split(':') as [SaleSortField, 'asc' | 'desc' | undefined];
    const columns: Record<SaleSortField, Prisma.Sql> = {
      createdAt: Prisma.sql`s.created_at`,
      saleDate: Prisma.sql`s.sale_date`,
      amountDue: Prisma.sql`s.amount_due`,
      updatedAt: Prisma.sql`s.updated_at`,
    };
    const direction = dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    const [idRows, sums] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT s.id FROM sales s ${where} ORDER BY ${columns[field]} ${direction}, s.id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      ),
      this.prisma.$queryRaw<Array<{ currency: string; count: number; amountDue: Prisma.Decimal }>>(
        Prisma.sql`SELECT s.currency, count(*)::int AS count, sum(s.amount_due) AS "amountDue" FROM sales s ${where} GROUP BY s.currency ORDER BY s.currency`,
      ),
    ]);
    const ids = idRows.map((r) => r.id);
    const found = ids.length ? await this.prisma.sale.findMany({ where: { id: { in: ids } }, include: LIST_INCLUDE }) : [];
    const byId = new Map(found.map((r) => [r.id, r]));
    const rows = ids.map((id) => byId.get(id)).filter((r): r is (typeof found)[number] => !!r);

    // Counted for this page only: Prisma's own _count in an include counts the whole table for every page (PER-01).
    const by = { by: ['saleId' as const], where: { saleId: { in: rows.map((r) => r.id) } }, _count: { _all: true as const } };
    const [segments, passengers] = rows.length ? await Promise.all([this.prisma.saleSegment.groupBy(by), this.prisma.passenger.groupBy(by)]) : [[], []];
    const countOf = (groups: Array<{ saleId: string | null; _count: { _all: number } }>, id: string) => groups.find((g) => g.saleId === id)?._count._all ?? 0;

    return {
      data: rows.map((r) => ({ ...r, _count: { segments: countOf(segments, r.id), passengers: countOf(passengers, r.id) } })),
      total: sums.reduce((n, s) => n + s.count, 0), // every sale has a currency
      page,
      pageSize,
      totalsByCurrency: sums,
    };
  }

  /** GET /sales/:id/history: creation, edits (with before/after), reassignment, status changes. */
  async history(id: string, actor: SalesActor) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, select: { id: true, salesAgentId: true } });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    this.assertCanAccess(sale, actor);

    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'sales', entityId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: HISTORY_LIMIT,
      include: { user: { select: { id: true, name: true } } },
    });
    return {
      data: logs.map((l) => ({
        id: l.id,
        action: l.action,
        at: l.createdAt,
        user: l.user,
        changes: changedFields(l.before, l.after).filter((f) => f !== 'version'),
        before: parseJson(l.before),
        after: parseJson(l.after),
      })),
    };
  }

  // ───────────────────────── create ─────────────────────────

  /** POST /sales: a direct sale (SAL-01), or the conversion of an inquiry when inquiryId is given (INQ-07). */
  async create(dto: CreateSaleDto, actor: SalesActor) {
    const cfg = await this.agencySettings();
    const currency = dto.currency ?? cfg?.defaultCurrency ?? 'ETB';
    await this.assertCurrency(dto.inquiryId ? dto.currency : currency);
    if (dto.inquiryId) {
      const { inquiryId, ...rest } = dto;
      const { sale } = await this.convertInquiry(inquiryId, rest as ConversionInput, actor);
      return sale;
    }

    const segments = validateSegments(dto.segments!);
    const totals = computeSaleTotals({ subtotal: dto.subtotal!, serviceFee: dto.serviceFee, discount: dto.discount, taxRate: dto.taxRate });
    assertDiscountReason(totals.discount, dto.discountReason);
    const saleDate = dto.saleDate?.slice(0, 10) ?? eatToday();
    assertSaleDate(saleDate);
    assertDueDate(dto.paymentDueDate, saleDate);

    const newSaleId = randomUUID(); // known up front: passport hashes are scoped to it
    const trip = this.passengers.tripDates(segments);

    const { id, warnings } = await this.prisma.$transaction(async (tx) => {
      const customer = await this.assertActiveCustomer(tx, dto.customerId!);
      const salesAgentId = await this.resolveAgent(tx, dto.salesAgentId, actor);
      const { rows, warnings } = this.initialPassengers(newSaleId, dto.passengers, customer, trip);

      const created = await tx.sale.create({
        data: {
          id: newSaleId,
          reference: await this.references.next('SAL', tx),
          customerId: customer.id,
          salesAgentId,
          createdBy: actor.id,
          saleDate: new Date(saleDate),
          paymentDueDate: dto.paymentDueDate ? new Date(dto.paymentDueDate.slice(0, 10)) : null,
          ticketStatus: TicketStatus.RESERVED,
          pnr: dto.pnr ?? null,
          ...totals,
          discountReason: totals.discount.gt(0) ? dto.discountReason! : null,
          currency,
          notes: dto.notes || null,
          segments: { create: segments },
          passengers: { create: rows },
        },
        include: SNAPSHOT_INCLUDE,
      });
      await this.audit(tx, actor, 'sales', 'CREATE', created.id, null, { ...created, source: 'direct' });
      await recordEvent(tx, {
        type: EVENT.SALE_CREATED,
        aggregateType: 'sales',
        aggregateId: created.id,
        actorId: actor.id,
        dedupeKey: `sale.created:${created.id}`,
        payload: {
          saleId: created.id,
          saleReference: created.reference,
          customerId: created.customerId,
          salesAgentId: created.salesAgentId,
          amountDue: String(created.amountDue),
          currency: created.currency,
          source: 'direct',
        },
      });
      return { id: created.id, warnings };
    });

    return this.withWarnings(await this.findOne(id, actor), warnings);
  }

  /** Initial passengers: the given list, or the customer as the only (adult) passenger. */
  private initialPassengers(
    saleId: string,
    given: CreateSaleDto['passengers'],
    customer: Awaited<ReturnType<SalesService['assertActiveCustomer']>>,
    trip: ReturnType<PassengersService['tripDates']>,
  ) {
    // A nested create gets the sale id from the relation, so the rows must not carry one.
    const nested = (rows: Prisma.PassengerUncheckedCreateInput[]) => rows.map(({ saleId: _saleId, ...row }) => row);
    if (given?.length) {
      const { rows, warnings } = this.passengers.prepareRows(saleId, given, trip, customer);
      return { rows: nested(rows), warnings };
    }
    return { rows: nested([this.passengers.defaultLeadPassenger(saleId, customer, trip)]), warnings: [] as unknown[] };
  }

  /** Passport warnings (e.g. "expires within 6 months of the trip") ride along with the created sale. */
  private withWarnings<T extends object>(sale: T, warnings: unknown[]) {
    return warnings.length ? { ...sale, passengerWarnings: warnings } : sale;
  }

  /**
   * INQ-07 conversion, one Prisma transaction:
   *  1. validate the inquiry (exists, caller may work it, status RESPONSE_SENT per Table 3.2a)
   *  2. verify it is not already converted
   *  3. validate the customer (exists, active, matches)
   *  4. validate the sale details (option of this inquiry, unexpired, currency, price, passengers, agent)
   *  5. create the sale (price and segment from the option; totals computed here)
   *  6. inquiry -> CONVERTED_TO_SALE        7. link: sales.inquiry_id (+ option marked selected)
   *  8. record the activity on both the inquiry and the sale
   * Duplicates, including concurrent ones, are stopped by the inquiry row lock (FOR UPDATE) and, as a
   * last line, by UNIQUE(sales.inquiry_id) and the deferred converted-has-sale trigger.
   * Any failure rolls back everything, including the reference number.
   */
  async convertInquiry(inquiryId: string, dto: ConversionInput, actor: SalesActor) {
    if (!hasPermission(actor.role, 'SALES', 'CREATE') || !hasPermission(actor.role, 'INQUIRIES', 'UPDATE')) {
      throw new ForbiddenException(`Forbidden: Role ${actor.role} cannot convert inquiries into sales`);
    }
    if (dto.subtotal !== undefined || dto.segments !== undefined) {
      throw bad('PRICE_FROM_OPTION', 'When converting an inquiry, the price and travel details come from the chosen option');
    }
    const saleDate = dto.saleDate?.slice(0, 10) ?? eatToday();
    assertSaleDate(saleDate);
    assertDueDate(dto.paymentDueDate, saleDate);

    const newSaleId = randomUUID(); // known up front: passport hashes are scoped to it
    let saleId: string;
    let warnings: unknown[] = [];
    try {
      saleId = await this.prisma.$transaction(async (tx) => {
        // 1. inquiry
        await tx.$queryRaw`SELECT id FROM inquiries WHERE id = ${inquiryId}::uuid FOR UPDATE`;
        const inquiry = await tx.inquiry.findUnique({ where: { id: inquiryId } });
        if (!inquiry) throw new NotFoundException({ code: 'INQUIRY_NOT_FOUND', message: `Inquiry with ID ${inquiryId} not found` });
        if (actor.role === UserRole.SALES_AGENT && inquiry.assignedTo && inquiry.assignedTo !== actor.id) {
          throw new ForbiddenException({ code: 'NOT_YOUR_INQUIRY', message: 'This inquiry is assigned to another agent (USR-04)' });
        }
        if (actor.role === UserRole.SALES_AGENT && inquiry.assignedTo !== actor.id) {
          throw new ForbiddenException({ code: 'NOT_ASSIGNED_TO_YOU', message: 'Assign this inquiry to yourself before converting it (INQ-03)' });
        }

        // 2. not already converted
        const existing = await tx.sale.findUnique({ where: { inquiryId }, select: { id: true, reference: true } });
        if (existing || inquiry.status === InquiryStatus.CONVERTED_TO_SALE) throw this.alreadyConverted(inquiry.reference, existing);
        validateInquiryTransition(inquiry.status, InquiryStatus.CONVERTED_TO_SALE, actor.role);

        // 3. customer
        if (dto.customerId && dto.customerId !== inquiry.customerId) {
          throw bad('CUSTOMER_MISMATCH', `Inquiry ${inquiry.reference} belongs to a different customer`);
        }
        const customer = await this.assertActiveCustomer(tx, inquiry.customerId);

        // 4. sale details
        const option = await tx.inquiryOption.findFirst({ where: { id: dto.optionId, inquiryId } });
        if (!option) throw new NotFoundException({ code: 'OPTION_NOT_FOUND', message: 'Selected option not found in this inquiry' });
        if (option.expiresAt && option.expiresAt.getTime() < Date.now()) {
          throw new ConflictException({ code: 'OPTION_EXPIRED', message: 'The selected option has expired; record a new option (INQ-04)' });
        }
        if (dto.currency && dto.currency !== option.currency) {
          throw bad('CURRENCY_MISMATCH', `The option is priced in ${option.currency}`);
        }
        const totals = computeSaleTotals({ subtotal: option.totalPrice, serviceFee: dto.serviceFee, discount: dto.discount, taxRate: dto.taxRate });
        assertDiscountReason(totals.discount, dto.discountReason);
        const salesAgentId = await this.resolveAgent(tx, dto.salesAgentId, actor, inquiry.assignedTo);
        const initial = this.initialPassengers(newSaleId, dto.passengers, customer, this.passengers.tripDates([option]));
        warnings = initial.warnings;

        // 5. sale
        const sale = await tx.sale.create({
          data: {
            id: newSaleId,
            reference: await this.references.next('SAL', tx),
            customerId: customer.id,
            inquiryId, // 7. the link
            salesAgentId,
            createdBy: actor.id,
            saleDate: new Date(saleDate),
            paymentDueDate: dto.paymentDueDate ? new Date(dto.paymentDueDate.slice(0, 10)) : null,
            ticketStatus: TicketStatus.RESERVED,
            pnr: dto.pnr ?? null,
            ...totals,
            discountReason: totals.discount.gt(0) ? dto.discountReason! : null,
            currency: option.currency,
            notes: dto.notes || null,
            segments: {
              create: {
                sequence: 1,
                airline: option.airline,
                // sale_segments.flight_no holds one flight number; the option may list several.
                flightNo: option.flightNumbers.split(/[,;/]/)[0].trim().slice(0, 20),
                origin: inquiry.origin,
                destination: inquiry.destination,
                departAt: option.departAt,
                arriveAt: option.arriveAt,
                travelClass: option.travelClass,
              },
            },
            passengers: { create: initial.rows },
          },
          include: SNAPSHOT_INCLUDE,
        });

        // 6. inquiry status, 7. selected option
        await tx.inquiryOption.updateMany({ where: { inquiryId, selected: true }, data: { selected: false } });
        await tx.inquiryOption.update({ where: { id: option.id }, data: { selected: true } });
        await tx.inquiry.update({ where: { id: inquiryId }, data: { status: InquiryStatus.CONVERTED_TO_SALE, nextFollowUpAt: null } });

        // 8. activity
        await this.audit(tx, actor, 'inquiries', 'STATUS_CHANGE', inquiryId, { status: inquiry.status }, { status: InquiryStatus.CONVERTED_TO_SALE });
        await this.audit(tx, actor, 'inquiries', 'CONVERTED', inquiryId, null, { saleId: sale.id, saleReference: sale.reference, optionId: option.id });
        await this.audit(tx, actor, 'sales', 'CREATE', sale.id, null, {
          ...sale,
          source: 'inquiry',
          inquiryReference: inquiry.reference,
          optionId: option.id,
        });
        await recordEvent(tx, {
          type: EVENT.SALE_CREATED,
          aggregateType: 'sales',
          aggregateId: sale.id,
          actorId: actor.id,
          dedupeKey: `sale.created:${sale.id}`,
          payload: {
            saleId: sale.id,
            saleReference: sale.reference,
            customerId: sale.customerId,
            salesAgentId: sale.salesAgentId,
            amountDue: String(sale.amountDue),
            currency: sale.currency,
            source: 'inquiry',
          },
        });
        return sale.id;
      });
    } catch (err) {
      // A concurrent conversion that slipped past the lock still hits UNIQUE(sales.inquiry_id).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.sale.findUnique({ where: { inquiryId }, select: { id: true, reference: true } });
        throw this.alreadyConverted(undefined, existing);
      }
      throw err;
    }

    return { sale: this.withWarnings(await this.findOne(saleId, actor), warnings) };
  }

  private alreadyConverted(reference: string | undefined, sale: { id: string; reference: string } | null) {
    return new ConflictException({
      code: 'ALREADY_CONVERTED',
      message: `Inquiry ${reference ?? ''} has already been converted to sale ${sale?.reference ?? ''}`.replace(/\s+/g, ' ').trim(),
      fields: sale ? { saleId: sale.id, saleReference: sale.reference } : undefined,
    });
  }

  // ───────────────────────── update ─────────────────────────

  /**
   * PATCH /sales/:id. Notes always; PNR until issued; owner (Manager/Admin) until closed; price,
   * currency, date and travel details only while Reserved / Payment Pending and without payments.
   * Every change must carry the version it was based on.
   */
  async update(id: string, dto: UpdateSaleDto, actor: SalesActor) {
    if (dto.segments) validateSegments(dto.segments);
    await this.assertCurrency(dto.currency);
    if (dto.saleDate) assertSaleDate(dto.saleDate);
    for (const k of ['subtotal', 'serviceFee', 'taxRate', 'currency', 'saleDate', 'salesAgentId', 'segments'] as const) {
      if (dto[k] === null) throw bad('VALIDATION_ERROR', `${k} cannot be empty`);
    }

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockSale(tx, id);
      this.assertCanAccess(before, actor);
      this.assertVersion(before, dto.version);

      const data: Prisma.SaleUncheckedUpdateInput = {};
      const status = before.ticketStatus;

      // money, currency, date, travel details
      const priceKeys = ['subtotal', 'serviceFee', 'discount', 'discountReason', 'taxRate', 'currency', 'saleDate', 'segments'] as const;
      if (priceKeys.some((k) => dto[k] !== undefined)) {
        if (!EDITABLE_SALE_STATUSES.includes(status)) {
          throw new ConflictException({
            code: 'SALE_LOCKED',
            message: `Price, currency, date and travel details of a ${status} sale cannot change`,
            fields: { status },
          });
        }
        const payments = await tx.payment.count({ where: { saleId: id, status: { notIn: [PaymentStatus.FAILED, PaymentStatus.CANCELLED] } } });
        if (payments > 0) {
          throw new ConflictException({ code: 'SALE_HAS_PAYMENTS', message: 'Price and currency are locked once payments are recorded' });
        }

        const totals = computeSaleTotals({
          subtotal: dto.subtotal ?? before.subtotal,
          serviceFee: dto.serviceFee ?? before.serviceFee,
          discount: dto.discount === undefined ? before.discount : dto.discount ?? 0,
          taxRate: dto.taxRate ?? before.taxRate,
        });
        const discountReason = totals.discount.gt(0) ? (dto.discountReason ?? before.discountReason) : null;
        assertDiscountReason(totals.discount, discountReason);

        for (const [k, v] of Object.entries(totals) as [keyof typeof totals, Prisma.Decimal][]) {
          if (!v.equals(before[k])) data[k] = v;
        }
        if (discountReason !== before.discountReason) data.discountReason = discountReason;
        if (dto.currency && dto.currency !== before.currency) data.currency = dto.currency;
        if (dto.saleDate && dto.saleDate.slice(0, 10) !== before.saleDate.toISOString().slice(0, 10)) {
          data.saleDate = new Date(dto.saleDate.slice(0, 10));
        }
        if (dto.segments) {
          const next = validateSegments(dto.segments);
          const same = JSON.stringify(next) === JSON.stringify(before.segments);
          if (!same) {
            // registered passengers (passport validity, type vs age) must still fit the new dates
            await this.passengers.assertFitsTrip(tx, id, next);
            data.segments = { deleteMany: {}, create: next } as any;
          }
        }
      }

      if (dto.pnr !== undefined && (dto.pnr || null) !== before.pnr) {
        if (PNR_LOCKED.includes(status)) {
          throw new ConflictException({ code: 'SALE_LOCKED', message: `The PNR of a ${status} sale cannot change`, fields: { status } });
        }
        data.pnr = dto.pnr || null;
      }

      if (dto.notes !== undefined && (dto.notes || null) !== before.notes) data.notes = dto.notes || null;

      if (dto.salesAgentId && dto.salesAgentId !== before.salesAgentId) {
        if (actor.role !== UserRole.MANAGER && actor.role !== UserRole.ADMIN) {
          throw new ForbiddenException({ code: 'REASSIGN_FORBIDDEN', message: 'Only a Manager or Administrator can reassign a sale' });
        }
        if (CLOSED_SALE_STATUSES.includes(status)) {
          throw new ConflictException({ code: 'SALE_LOCKED', message: `A ${status} sale cannot be reassigned`, fields: { status } });
        }
        await this.assertSalesUser(tx, dto.salesAgentId);
        data.salesAgentId = dto.salesAgentId;
      }

      // Payment due date: editable until the sale is closed (it is not a price field, payments do not lock it).
      if (dto.paymentDueDate !== undefined) {
        if (CLOSED_SALE_STATUSES.includes(status)) {
          throw new ConflictException({ code: 'SALE_LOCKED', message: `The payment due date of a ${status} sale cannot change`, fields: { status } });
        }
        const effectiveSaleDate = (data.saleDate instanceof Date ? data.saleDate : before.saleDate).toISOString().slice(0, 10);
        assertDueDate(dto.paymentDueDate, effectiveSaleDate);
        const next = dto.paymentDueDate ? dto.paymentDueDate.slice(0, 10) : null;
        if (next !== (before.paymentDueDate ? before.paymentDueDate.toISOString().slice(0, 10) : null)) {
          data.paymentDueDate = next ? new Date(next) : null;
        }
      }

      const keys = Object.keys(data);
      if (keys.length === 0) return; // nothing changed: no write, no version bump, no audit entry

      data.version = { increment: 1 };
      const after = await tx.sale.update({ where: { id }, data, include: SNAPSHOT_INCLUDE });
      const action = keys.length === 1 && keys[0] === 'salesAgentId' ? 'REASSIGN' : 'UPDATE';
      await this.audit(tx, actor, 'sales', action, id, before, after);
    });

    return this.findOne(id, actor);
  }

  // ───────────────────────── status (SAL-06) ─────────────────────────

  async changeStatus(id: string, dto: ChangeSaleStatusDto, actor: SalesActor) {
    const cfg = await this.agencySettings();
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockSale(tx, id);
      this.assertCanAccess(before, actor);
      this.assertVersion(before, dto.version);
      if (before.ticketStatus === dto.status) return; // no-op

      const evidence = EVIDENCE_REQUIRED[dto.status];
      if (evidence) throw new ConflictException({ code: evidence.code, message: evidence.message });

      // Only money that really moved counts: a PENDING / FAILED / CANCELLED row is neither a payment nor a refund.
      const payments = await tx.payment.findMany({
        where: { saleId: id, status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } },
        select: { isRefund: true },
      });
      validateTicketTransition(
        before.ticketStatus,
        dto.status,
        payments.some((p) => !p.isRefund),
        payments.some((p) => p.isRefund),
        actor.role,
      );

      const data: Prisma.SaleUncheckedUpdateInput = { ticketStatus: dto.status, version: { increment: 1 } };
      if (dto.status === TicketStatus.CANCELLED) {
        if (!dto.reason) throw bad('CANCEL_REASON_REQUIRED', 'A cancellation needs a reason');
        data.cancelledAt = new Date();
        data.cancellationReason = dto.reason;
      }

      await tx.sale.update({ where: { id }, data });
      await syncDepartureReminders(tx, id, cfg); // SAL-08
      if (dto.status === TicketStatus.CANCELLED) {
        const [first] = before.segments;
        await recordEvent(tx, {
          type: EVENT.SALE_CANCELLED,
          aggregateType: 'sales',
          aggregateId: id,
          actorId: actor.id,
          dedupeKey: `sale.cancelled:${id}`,
          payload: { saleId: id, saleReference: before.reference, customerId: before.customerId, route: first ? `${first.origin}-${first.destination}` : '' },
        });
      }

      await this.audit(
        tx,
        actor,
        'sales',
        'STATUS_CHANGE',
        id,
        { ticketStatus: before.ticketStatus },
        { ticketStatus: dto.status, ...(dto.reason ? { reason: dto.reason } : {}) },
      );
    });

    return this.findOne(id, actor);
  }

  // ───────────────────────── ticket issue (SAL-07) ─────────────────────────

  /**
   * POST /sales/:id/issue-tickets. The evidence EVIDENCE_REQUIRED.TICKET_ISSUED asks for: a PNR on the sale,
   * a 13-digit ticket number for every passenger and the issue date. Only a fully paid sale can be issued.
   */
  async issueTickets(id: string, dto: IssueTicketsDto, actor: SalesActor) {
    const cfg = await this.agencySettings();
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockSale(tx, id);
      this.assertCanAccess(before, actor);
      this.assertVersion(before, dto.version);

      if (before.ticketStatus !== TicketStatus.PAID) {
        throw bad('ISSUE_REQUIRES_PAID', `Sale ${before.reference} is ${before.ticketStatus}; tickets can be issued only once it is Paid`, {
          status: before.ticketStatus,
        });
      }
      // A refund leaves the ticket status alone, so "Paid" can be out of date: the ledger decides.
      const balance = await ledgerBalance(tx, before);
      if (balance.outstanding.gt(0)) {
        throw bad('ISSUE_REQUIRES_PAID', `Sale ${before.reference} still has ${balance.outstanding.toFixed(2)} ${before.currency} to pay; tickets can be issued only once it is fully paid`, {
          status: before.ticketStatus,
          outstanding: balance.outstanding.toFixed(2),
        });
      }
      if (!before.pnr) throw bad('PNR_REQUIRED', 'Add the booking PNR to the sale before issuing tickets');

      const passengers = await tx.passenger.findMany({ where: { saleId: id }, select: { id: true, fullName: true } });
      if (passengers.length === 0) throw bad('NO_PASSENGERS', 'The sale has no passengers to issue tickets for');

      const inquiry = before.inquiryId ? await tx.inquiry.findUnique({ where: { id: before.inquiryId }, select: PARTY_SELECT }) : null;
      const expected = expectedPassengers({ subtotal: before.subtotal, inquiry });
      if (expected !== null && passengers.length < expected) {
        throw bad('PASSENGERS_MISSING', `The price covers ${expected} passengers but only ${passengers.length} ${passengers.length === 1 ? 'is' : 'are'} on the sale; add the others before issuing tickets`, {
          expected,
          registered: passengers.length,
        });
      }

      const lacks = missingFlight({ subtotal: before.subtotal, segments: before.segments, inquiry });
      if (lacks) {
        throw bad('FLIGHTS_MISSING', missingFlightMessage(lacks), { tripType: lacks.tripType, flights: before.segments.length, missing: lacks.legs });
      }

      const byPassenger = new Map<string, string>();
      for (const t of dto.tickets) {
        if (byPassenger.has(t.passengerId)) throw bad('DUPLICATE_PASSENGER', 'Each passenger can have only one ticket number');
        byPassenger.set(t.passengerId, t.ticketNumber);
      }
      if (new Set(byPassenger.values()).size !== byPassenger.size) {
        throw bad('DUPLICATE_TICKET_NUMBER', 'Two passengers cannot share a ticket number');
      }
      const known = new Set(passengers.map((p) => p.id));
      const unknown = [...byPassenger.keys()].filter((pid) => !known.has(pid));
      if (unknown.length) throw bad('UNKNOWN_PASSENGER', 'A ticket number was given for a passenger not on this sale', { passengerIds: unknown });
      const missing = passengers.filter((p) => !byPassenger.has(p.id));
      if (missing.length) {
        throw bad('TICKET_NUMBER_REQUIRED', `Every passenger needs a ticket number: missing for ${missing.map((p) => p.fullName).join(', ')}`, {
          passengerIds: missing.map((p) => p.id),
        });
      }

      const issuedAt = dto.issuedAt ? new Date(dto.issuedAt) : new Date();
      if (issuedAt.getTime() > Date.now() + 5 * 60_000) throw bad('ISSUE_DATE_IN_FUTURE', 'The issue date cannot be in the future');

      const payments = await tx.payment.findMany({
        where: { saleId: id, status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } },
        select: { isRefund: true },
      });
      validateTicketTransition(
        before.ticketStatus,
        TicketStatus.TICKET_ISSUED,
        payments.some((p) => !p.isRefund),
        payments.some((p) => p.isRefund),
        actor.role,
      );

      for (const [passengerId, ticketNumber] of byPassenger) {
        await tx.passenger.update({ where: { id: passengerId }, data: { ticketNumber } });
      }
      await tx.sale.update({
        where: { id },
        data: { ticketStatus: TicketStatus.TICKET_ISSUED, issuedAt, version: { increment: 1 } },
      });

      await this.audit(
        tx,
        actor,
        'sales',
        'STATUS_CHANGE',
        id,
        { ticketStatus: before.ticketStatus },
        { ticketStatus: TicketStatus.TICKET_ISSUED, pnr: before.pnr, issuedAt: issuedAt.toISOString(), tickets: dto.tickets.length },
      );

      // TG-05 / SAL-07: the customer's thank-you, queued in the same transaction (one per sale: stable dedupe key).
      const first = await tx.saleSegment.findFirst({
        where: { saleId: id },
        orderBy: { departAt: 'asc' },
        select: { origin: true, destination: true, airline: true, flightNo: true, departAt: true },
      });
      await recordEvent(tx, {
        type: EVENT.SALE_TICKETS_ISSUED,
        aggregateType: 'sales',
        aggregateId: id,
        actorId: actor.id,
        dedupeKey: `sale.tickets_issued:${id}`,
        payload: {
          saleId: id,
          saleReference: before.reference,
          customerId: before.customerId,
          pnr: before.pnr ?? null,
          departAt: first?.departAt.toISOString() ?? null,
          route: first ? `${first.origin}-${first.destination}` : '',
          airline: first?.airline ?? '',
          flightNo: first?.flightNo ?? '',
          tickets: byPassenger.size,
        },
      });
      await syncDepartureReminders(tx, id, cfg); // SAL-07: the reminder exists, with its send time, as soon as the ticket does
    });

    return this.findOne(id, actor);
  }

  // ───────────────────────── flight changes and reminders (SAL-08) ─────────────────────────

  async reschedule(id: string, dto: RescheduleSaleDto, actor: SalesActor) {
    const cfg = await this.agencySettings();
    const next = validateSegments(dto.segments);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockSale(tx, id);
      this.assertCanAccess(before, actor);
      this.assertVersion(before, dto.version);
      if (CLOSED_SALE_STATUSES.includes(before.ticketStatus) || before.ticketStatus === TicketStatus.TRAVEL_COMPLETED) {
        throw new ConflictException({ code: 'SALE_LOCKED', message: `The flights of a ${before.ticketStatus} sale cannot change`, fields: { status: before.ticketStatus } });
      }
      if (JSON.stringify(next) === JSON.stringify(before.segments)) return;
      await this.passengers.assertFitsTrip(tx, id, next);
      const after = await tx.sale.update({
        where: { id },
        data: { segments: { deleteMany: {}, create: next }, version: { increment: 1 } },
        include: SNAPSHOT_INCLUDE,
      });
      await this.audit(tx, actor, 'sales', 'RESCHEDULE', id, { segments: before.segments }, { segments: after.segments, reason: dto.reason });
      await syncDepartureReminders(tx, id, cfg);
      // Correcting the record of a trip that is over is not news for the customer.
      const flights = after.segments.filter((s) => s.departAt > new Date());
      if (flights.length) {
        await recordEvent(tx, {
          type: EVENT.SALE_RESCHEDULED,
          aggregateType: 'sales',
          aggregateId: id,
          actorId: actor.id,
          dedupeKey: `sale.rescheduled:${id}:${after.version}`,
          payload: {
            saleId: id,
            saleReference: before.reference,
            customerId: before.customerId,
            flights: flights.map((s) => ({ airline: s.airline, flightNo: s.flightNo, origin: s.origin, destination: s.destination, departAt: s.departAt.toISOString() })),
          },
        });
      }
    });
    return this.findOne(id, actor);
  }

  async reminders(id: string, actor: SalesActor) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, select: { id: true, salesAgentId: true } });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    this.assertCanAccess(sale, actor);
    const data = await this.prisma.notification.findMany({
      where: { relatedType: 'sales', relatedId: id, type: 'PRE_DEPARTURE_REMINDER' },
      orderBy: [{ createdAt: 'desc' }, { scheduledFor: 'asc' }],
      select: { id: true, status: true, scheduledFor: true, sentAt: true, createdAt: true, updatedAt: true, failureKind: true },
    });
    return { data };
  }

  /** CR-004: the message with the amount still to pay and the agency's accounts in the currency of the sale. */
  async paymentDetails(id: string, actor: SalesActor, db: Tx | PrismaService = this.prisma) {
    const sale = await db.sale.findUnique({
      where: { id },
      select: { id: true, reference: true, salesAgentId: true, ticketStatus: true, amountDue: true, currency: true, paymentDueDate: true, customer: { select: { id: true, fullName: true } } },
    });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    this.assertCanAccess(sale, actor);
    if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) throw bad('SALE_CLOSED', 'This sale is closed; there is nothing to pay');
    const { available, pending } = await ledgerBalance(db, sale);
    if (available.lte(0)) {
      throw pending.gt(0) ? bad('PAYMENT_AWAITING', 'The recorded payments cover the whole amount and wait for confirmation by finance') : bad('NOTHING_TO_PAY', 'This sale is fully paid');
    }
    const cfg = await this.agencySettings();
    const accounts = (cfg?.bankAccounts ?? []).filter((a) => a.currency === sale.currency);
    if (!accounts.length) throw bad('NO_BANK_ACCOUNT', `No bank account in ${sale.currency} is set up. Ask an administrator to add one in Settings`);

    const chat = await db.telegramChat.findFirst({
      where: { customerId: sale.customer.id, chatId: { not: null }, isVerified: true },
      orderBy: [{ isActive: 'desc' }, { linkedAt: 'desc' }],
      select: { chatId: true, isActive: true, status: true },
    });
    const canSendViaTelegram = !!chat && chat.isActive && chat.status === 'active';
    return {
      text: paymentDetailsText({
        customerName: sale.customer.fullName,
        saleReference: sale.reference,
        amount: formatMoney(available.toFixed(2), sale.currency),
        due: sale.paymentDueDate && sale.paymentDueDate.toISOString().slice(0, 10) >= eatToday() ? formatDate(sale.paymentDueDate) : null,
        accounts,
        agencyName: cfg?.agencyName?.trim() || AGENCY_NAME,
        inTelegram: canSendViaTelegram,
      }),
      canSendViaTelegram,
      message: canSendViaTelegram
        ? 'Customer is linked to Telegram. Ready to send.'
        : chat
          ? 'The customer has blocked the bot. Copy the text and send it another way.'
          : 'The customer has no linked Telegram chat. Copy the text and send it another way.',
    };
  }

  /** CR-004: queues the payment details for the customer's Telegram chat (TG-08). The text is made again here, never taken from the browser. */
  async sendPaymentDetails(id: string, actor: SalesActor) {
    return this.prisma.$transaction(async (tx) => {
      const sale = await this.lockSale(tx, id); // a double click waits here and then finds the first message
      const details = await this.paymentDetails(id, actor, tx);
      if (!details.canSendViaTelegram) throw bad('NO_TELEGRAM_CHAT', details.message);
      const twin = await tx.notification.findFirst({
        where: {
          type: 'SALE_CONFIRMATION', channel: 'TELEGRAM', relatedType: 'sales', relatedId: id, body: details.text,
          OR: [{ status: { in: ['QUEUED', 'SENDING'] } }, { status: 'SENT', createdAt: { gt: new Date(Date.now() - RESEND_AFTER_MS) } }],
        },
        select: { id: true },
      });
      if (twin) return { alreadySent: true, message: 'Nothing new was sent: the customer was just sent these payment details' };
      const { id: notificationId } = await tx.notification.create({
        data: {
          type: 'SALE_CONFIRMATION',
          customerId: sale.customerId,
          subject: `Payment details (${sale.reference})`,
          body: details.text,
          buttons: paymentButtons(id) as unknown as Prisma.InputJsonValue,
          relatedType: 'sales',
          relatedId: id,
          createdBy: actor.id,
        },
        select: { id: true },
      });
      await this.audit(tx, actor, 'sales', 'PAYMENT_DETAILS_SENT', id, null, { notificationId, channel: 'telegram' });
      return { alreadySent: false, message: 'Payment details are on their way to the customer on Telegram' };
    });
  }

  /** SAL-10: only currencies the administrator enabled. */
  private async assertCurrency(currency: string | undefined | null) {
    const allowed = (await this.agencySettings())?.currencies;
    if (currency && allowed && !allowed.includes(currency)) throw bad('CURRENCY_NOT_ENABLED', `${currency} is not enabled; use ${allowed.join(', ')}`, { allowed });
  }
}
