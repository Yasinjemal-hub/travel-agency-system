import { AGENCY_NAME, formatDate } from '../integrations/telegram/telegram-templates';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { renderCustomerMessage } from '../notifications/orchestrator/render-customer-message';
import { htmlToPlainText } from '../templates/template-render';
import { AgencySettings, SettingsService } from '../settings/settings.service';
import { InquiryStatus, Prisma, TripType, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { createHash, randomUUID } from 'crypto';
import { ReferenceService } from '../../common/references/reference.service';
import { customerConditions, optionButtons, requestButtons } from './option-buttons';
import { readLegs, routeOf, validateLegs, type TripLeg } from './trip-legs';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { SalesService } from '../sales/sales.service';
import { changedFields } from '../customers/customers.service';
import { SALES_ROLES } from '../../common/constants/sales-roles';
import { auditTime } from '../../common/utils/audit-time';
import { eatToday } from '../../common/utils/eat-date';
import { customerMatches, likeTerm, whereAll } from '../../common/utils/list-search';
import {
  CreateInquiryDto,
  UpdateInquiryDto,
  AssignInquiryDto,
  ChangeInquiryStatusDto,
  CreateInquiryOptionDto,
  CreateInquiryNoteDto,
  ConvertInquiryToSaleDto,
  InquiryListQueryDto,
  InquirySortField,
} from './dto/inquiry.dto';
import {
  AWAITING_RESPONSE_STATUSES,
  CLOSED_STATUSES,
  isClosedStatus,
  stepsToPriceConfirmed,
  validateInquiryTransition,
} from './inquiry-status-machine';

/** The authenticated user acting on an inquiry, plus request info for the audit log. */
export interface InquiryActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

type Tx = Prisma.TransactionClient;
type InquiryRow = Prisma.InquiryGetPayload<{}>;

/** INQ-03: inquiries are worked by sales staff. */
export const ASSIGNABLE_ROLES = SALES_ROLES;

/** INQ-08 default threshold: no response within 2 hours. */
export const OVERDUE_AFTER_MS = 2 * 60 * 60 * 1000;

/** A follow-up a minute in the past (clock skew, slow form) is still accepted. */
const FOLLOW_UP_GRACE_MS = 60 * 1000;

const HISTORY_LIMIT = 500;

const DETAIL_INCLUDE = {
  customer: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      email: true,
      isActive: true,
      telegramChats: {
        where: { status: 'active' },
        select: { chatId: true, username: true, status: true },
      },
    },
  },
  agent: { select: { id: true, name: true, email: true, role: true } },
  creator: { select: { id: true, name: true } },
  options: { orderBy: { createdAt: 'asc' } },
  sale: {
    select: { id: true, reference: true, ticketStatus: true, amountDue: true, serviceFee: true, currency: true, createdAt: true },
  },
} satisfies Prisma.InquiryInclude;

const LIST_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true } },
  agent: { select: { id: true, name: true } },
  sale: { select: { id: true, reference: true } },
} satisfies Prisma.InquiryInclude;

export { eatToday };

const dateOnly = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

/** INQ-01 rules that involve more than one field. Pure, so PATCH can check the merged result. */
export function validateTrip(t: {
  tripType: TripType;
  origin: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  adults: number;
  children: number;
  infants: number;
}) {
  if (t.origin === t.destination) {
    throw bad('SAME_ORIGIN_DESTINATION', 'Origin and destination must be different airports (INQ-01)');
  }
  if (t.tripType === TripType.RETURN && !t.returnDate) {
    throw bad('RETURN_DATE_REQUIRED', 'Return date is required for return trips (INQ-01)');
  }
  if (t.tripType === TripType.ONE_WAY && t.returnDate) {
    throw bad('RETURN_DATE_NOT_ALLOWED', 'A one-way trip cannot have a return date');
  }
  if (t.returnDate && t.returnDate < t.travelDate) {
    throw bad('RETURN_BEFORE_DEPARTURE', 'Return date cannot be before the departure date (INQ-01)');
  }
  if (t.adults < 1) {
    throw bad('INVALID_PASSENGERS', 'Inquiry must have at least 1 adult (INQ-01)');
  }
  if (t.children < 0 || t.infants < 0) {
    throw bad('INVALID_PASSENGERS', 'Passenger counts cannot be negative');
  }
  if (t.infants > t.adults) {
    throw bad('INVALID_PASSENGERS', 'Each infant must travel on an adult\'s lap: at most one infant per adult');
  }
}

/** INQ-01: the trip of a new inquiry, checked and in the form it is stored. Shared by staff and the website (CR-001). */
export function resolveTrip(dto: Pick<CreateInquiryDto, 'tripType' | 'origin' | 'destination' | 'travelDate' | 'returnDate' | 'legs' | 'adults' | 'children' | 'infants'>) {
  const legs: TripLeg[] | null = dto.legs?.length ? dto.legs.map(({ origin, destination, date }) => ({ origin, destination, date: date.slice(0, 10) })) : null;
  if (legs) validateLegs(dto.tripType, legs);
  // With planned flights the trip is the first of them, and the way home (if any) is one of them.
  const origin = legs?.[0].origin ?? dto.origin;
  const destination = legs?.[0].destination ?? dto.destination;
  const travelDate = legs?.[0].date ?? dto.travelDate.slice(0, 10);
  const returnDate = !legs && dto.returnDate ? dto.returnDate.slice(0, 10) : null;
  validateTrip({
    tripType: dto.tripType,
    origin,
    destination,
    travelDate,
    returnDate,
    adults: dto.adults ?? 1,
    children: dto.children ?? 0,
    infants: dto.infants ?? 0,
  });
  if (travelDate < eatToday()) {
    throw bad('TRAVEL_DATE_IN_PAST', 'Travel date cannot be in the past');
  }
  return { legs, origin, destination, travelDate, returnDate };
}

function assertFollowUpInFuture(iso: string) {
  if (new Date(iso).getTime() < Date.now() - FOLLOW_UP_GRACE_MS) {
    throw bad('FOLLOW_UP_IN_PAST', 'Follow-up time must be in the future');
  }
}

function parseJson(v: string | null): Record<string, unknown> | null {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** The price-override note is kept with the conditions for staff; the customer never sees it. */
export { customerConditions };

@Injectable()
export class InquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
    private readonly sales: SalesService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  /** INQ-08: "overdue" threshold from Settings (default 2 hours). */
  private overdueMs(): number {
    const hours = this.settings?.peek().inquiryOverdueHours;
    return hours && hours > 0 ? hours * 3_600_000 : OVERDUE_AFTER_MS;
  }

  // ───────────────────────── access rules ─────────────────────────

  /** Internal notes are visible only to roles that may work inquiries (Admin, Manager, Sales agent). */
  canSeeInternalNotes(role: UserRole): boolean {
    return hasPermission(role, 'INQUIRIES', 'UPDATE');
  }

  /** USR-04: a sales agent sees own and unassigned inquiries only; another agent's inquiry is a forbidden call (403). */
  private assertCanView(inquiry: { id: string; assignedTo: string | null }, actor: InquiryActor) {
    if (actor.role === UserRole.SALES_AGENT && inquiry.assignedTo && inquiry.assignedTo !== actor.id) {
      throw new ForbiddenException({ code: 'NOT_YOUR_INQUIRY', message: 'This inquiry is assigned to another agent (USR-04)' });
    }
  }

  /** A sales agent may only work an inquiry assigned to them; unassigned ones must be self-assigned first. */
  private assertCanWork(inquiry: { id: string; assignedTo: string | null }, actor: InquiryActor) {
    this.assertCanView(inquiry, actor);
    if (actor.role === UserRole.SALES_AGENT && inquiry.assignedTo !== actor.id) {
      throw new ForbiddenException({
        code: 'NOT_ASSIGNED_TO_YOU',
        message: 'Assign this inquiry to yourself before working on it (INQ-03)',
      });
    }
  }

  private assertOpen(inquiry: InquiryRow) {
    if (isClosedStatus(inquiry.status)) {
      throw new ConflictException({
        code: 'INQUIRY_CLOSED',
        message: `Inquiry ${inquiry.reference} is ${inquiry.status} and can no longer be changed`,
      });
    }
  }

  private async assertActiveCustomer(tx: Tx, customerId: string) {
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true, fullName: true, isActive: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    if (!customer.isActive) {
      throw bad('CUSTOMER_INACTIVE', `Customer ${customer.fullName} is deactivated; reactivate the profile first (CUS-06)`);
    }
    return customer;
  }

  /** INQ-03: the assignee must be an active user with a sales role. */
  private async assertAssignable(tx: Tx, userId: string) {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, role: true, isActive: true },
    });
    if (!user) throw new NotFoundException('Assignee not found');
    if (!user.isActive) throw bad('ASSIGNEE_INACTIVE', `${user.name} is deactivated and cannot be assigned inquiries`);
    if (!ASSIGNABLE_ROLES.includes(user.role)) {
      throw bad('ASSIGNEE_NOT_SALES', `${user.name} (${user.role}) cannot be assigned inquiries; choose a sales agent or manager`, {
        allowedRoles: ASSIGNABLE_ROLES,
      });
    }
    return user;
  }

  // ───────────────────────── transaction helpers ─────────────────────────

  /** Loads the inquiry with a row lock, so concurrent changes to the same inquiry run one after another. */
  private async lockInquiry(tx: Tx, id: string): Promise<InquiryRow> {
    await tx.$queryRaw`SELECT id FROM inquiries WHERE id = ${id}::uuid FOR UPDATE`;
    const inquiry = await tx.inquiry.findUnique({ where: { id } });
    if (!inquiry) throw new NotFoundException(`Inquiry with ID ${id} not found`);
    return inquiry;
  }

  private async audit(
    tx: Tx,
    actor: InquiryActor,
    action: string,
    inquiryId: string,
    before: unknown,
    after: unknown,
    entityType = 'inquiries',
  ) {
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType,
        entityId: inquiryId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
        createdAt: auditTime(),
      },
    });
  }

  /** INQ-06: every status change records user and time (in the same transaction as the change). */
  private auditStatus(tx: Tx, actor: InquiryActor, id: string, from: InquiryStatus, to: InquiryStatus, reason?: string) {
    return this.audit(tx, actor, 'STATUS_CHANGE', id, { status: from }, { status: to, ...(reason ? { reason } : {}) });
  }

  // ───────────────────────── presentation ─────────────────────────

  private flags(inq: { status: InquiryStatus; respondedAt: Date | null; createdAt: Date; nextFollowUpAt: Date | null }, now = Date.now()) {
    return {
      isOverdue:
        !inq.respondedAt &&
        AWAITING_RESPONSE_STATUSES.includes(inq.status) &&
        inq.createdAt.getTime() < now - this.overdueMs(),
      isFollowUpDue: !!inq.nextFollowUpAt && !isClosedStatus(inq.status) && inq.nextFollowUpAt.getTime() <= now,
    };
  }

  /** Adds the computed passenger count and INQ-08 / follow-up flags. */
  private present<T extends InquiryRow>(inq: T) {
    return { ...inq, passengerCount: inq.adults + inq.children + inq.infants, ...this.flags(inq) };
  }

  // ───────────────────────── queries ─────────────────────────

  async findOne(id: string, actor: InquiryActor) {
    const inquiry = await this.prisma.inquiry.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!inquiry) throw new NotFoundException(`Inquiry with ID ${id} not found`);
    this.assertCanView(inquiry, actor);

    const notes = this.canSeeInternalNotes(actor.role)
      ? await this.prisma.inquiryNote.findMany({
          where: { inquiryId: id },
          orderBy: { createdAt: 'desc' },
          include: { author: { select: { id: true, name: true } } },
        })
      : undefined;

    const optionsMessage = await this.prisma.notification.findFirst({
      where: { relatedType: 'inquiry', relatedId: id, type: 'PRICE_RESPONSE' },
      orderBy: { createdAt: 'desc' },
      select: { status: true, failureKind: true, createdAt: true, sentAt: true },
    });

    const { customer, ...rest } = inquiry;
    return {
      ...this.present(rest),
      // telegram chat_id is a BigInt, which JSON cannot serialise
      customer: { ...customer, telegramChats: customer.telegramChats.map((c) => ({ ...c, chatId: c.chatId?.toString() ?? null })) },
      /** The latest options message and what became of it (INQ-05); null when none was sent through Telegram. */
      optionsMessage,
      ...(notes ? { internalNotes: notes } : {}),
    };
  }

  /** INQ-03 "My inquiries", INQ-08 overdue, status / agent / customer filters, search, follow-ups. */
  async findAll(query: InquiryListQueryDto, actor: InquiryActor) {
    const { page = 1, pageSize = 25, status, customerId, followUpDue, overdue } = query;
    const now = new Date();
    const conds: Prisma.Sql[] = [];
    const list = (statuses: readonly InquiryStatus[]) => Prisma.join(statuses.map((v) => Prisma.sql`${v}::"InquiryStatus"`));

    if (actor.role === UserRole.SALES_AGENT) conds.push(Prisma.sql`(i.assigned_to = ${actor.id}::uuid OR i.assigned_to IS NULL)`);

    const assigned = query.myInquiries === 'true' ? 'me' : query.assignedTo;
    if (assigned === 'me') conds.push(Prisma.sql`i.assigned_to = ${actor.id}::uuid`);
    else if (assigned === 'unassigned') conds.push(Prisma.sql`i.assigned_to IS NULL`);
    else if (assigned) conds.push(Prisma.sql`i.assigned_to = ${assigned}::uuid`);

    if (status) conds.push(Prisma.sql`i.status IN (${list([status])})`);
    if (customerId) conds.push(Prisma.sql`i.customer_id = ${customerId}::uuid`);

    if (query.awaiting === 'true') conds.push(Prisma.sql`i.status IN (${list(AWAITING_RESPONSE_STATUSES)})`);
    if (query.createdFrom) conds.push(Prisma.sql`i.created_at >= ${new Date(`${query.createdFrom.slice(0, 10)}T00:00:00.000+03:00`)}`);
    if (query.createdTo) conds.push(Prisma.sql`i.created_at <= ${new Date(`${query.createdTo.slice(0, 10)}T23:59:59.999+03:00`)}`);
    if (followUpDue === 'true') conds.push(Prisma.sql`i.next_follow_up_at <= ${now} AND i.status NOT IN (${list(CLOSED_STATUSES)})`);
    if (overdue === 'true') {
      const before = new Date(now.getTime() - (this.settings ? (await this.settings.get()).inquiryOverdueHours * 3_600_000 : OVERDUE_AFTER_MS));
      conds.push(Prisma.sql`i.responded_at IS NULL AND i.status IN (${list(AWAITING_RESPONSE_STATUSES)}) AND i.created_at < ${before}`);
    }

    const q = query.q?.trim();
    if (q) {
      const like = likeTerm(q);
      const or = [
        Prisma.sql`i.reference ILIKE ${like}`,
        customerMatches(Prisma.sql`i.customer_id`, q),
        Prisma.sql`i.preferred_airline ILIKE ${like}`,
        Prisma.sql`i.notes ILIKE ${like}`,
      ];
      if (/^[A-Za-z]{3}$/.test(q)) {
        const iata = q.toUpperCase();
        const leg = (key: 'origin' | 'destination') => Prisma.sql`i.legs @> ${JSON.stringify([{ [key]: iata }])}::jsonb`;
        or.push(Prisma.sql`i.origin = ${iata}`, Prisma.sql`i.destination = ${iata}`, leg('destination'), leg('origin'));
      }
      conds.push(Prisma.sql`(${Prisma.join(or, ' OR ')})`);
    }

    const where = whereAll(conds);
    const [field, dir] = (query.sort ?? 'createdAt:desc').split(':') as [InquirySortField, 'asc' | 'desc' | undefined];
    const columns: Record<InquirySortField, Prisma.Sql> = {
      createdAt: Prisma.sql`i.created_at`,
      updatedAt: Prisma.sql`i.updated_at`,
      travelDate: Prisma.sql`i.travel_date`,
      nextFollowUpAt: Prisma.sql`i.next_follow_up_at`,
    };
    const direction = dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const nulls = field === 'nextFollowUpAt' ? Prisma.sql` NULLS LAST` : Prisma.empty;

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT i.id FROM inquiries i ${where} ORDER BY ${columns[field]} ${direction}${nulls}, i.id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      ),
      this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`SELECT count(*)::int AS total FROM inquiries i ${where}`),
    ]);
    const total = countRows[0]?.total ?? 0;
    const ids = idRows.map((r) => r.id);
    const found = ids.length ? await this.prisma.inquiry.findMany({ where: { id: { in: ids } }, include: LIST_INCLUDE }) : [];
    const byId = new Map(found.map((r) => [r.id, r]));
    const rows = ids.map((id) => byId.get(id)).filter((r): r is (typeof found)[number] => !!r);

    // Counted for this page only: Prisma's own _count in an include counts the whole table for every page (PER-01).
    const options = rows.length ? await this.prisma.inquiryOption.groupBy({ by: ['inquiryId'], where: { inquiryId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : [];
    const optionsOf = (id: string) => options.find((o) => o.inquiryId === id)?._count._all ?? 0;

    return { data: rows.map((r) => this.present({ ...r, _count: { options: optionsOf(r.id) } })), total, page, pageSize };
  }

  /** GET /inquiries/:id/history: status changes, (re)assignments, edits, options, notes, conversion. */
  async history(id: string, actor: InquiryActor) {
    const inquiry = await this.prisma.inquiry.findUnique({ where: { id }, select: { id: true, assignedTo: true } });
    if (!inquiry) throw new NotFoundException(`Inquiry with ID ${id} not found`);
    this.assertCanView(inquiry, actor);

    const logs = await this.prisma.auditLog.findMany({
      where: {
        entityType: 'inquiries',
        entityId: id,
        // Even the existence of internal notes stays hidden from roles that may not read them.
        ...(this.canSeeInternalNotes(actor.role) ? {} : { action: { not: 'NOTE_ADDED' } }),
      },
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
        changes: changedFields(l.before, l.after),
        before: parseJson(l.before),
        after: parseJson(l.after),
      })),
    };
  }

  // ───────────────────────── commands ─────────────────────────

  /** INQ-01: register an inquiry for an existing, active customer. */
  async create(dto: CreateInquiryDto, actor: InquiryActor) {
    const { legs, origin, destination, travelDate, returnDate } = resolveTrip(dto);
    if (dto.nextFollowUpAt) assertFollowUpInFuture(dto.nextFollowUpAt);
    if (dto.assignedTo && actor.role === UserRole.SALES_AGENT && dto.assignedTo !== actor.id) {
      throw new ForbiddenException({
        code: 'ASSIGN_FORBIDDEN',
        message: 'Sales agents can only assign inquiries to themselves (INQ-03)',
      });
    }

    const id = await this.prisma.$transaction(async (tx) => {
      await this.assertActiveCustomer(tx, dto.customerId);
      if (dto.assignedTo) await this.assertAssignable(tx, dto.assignedTo);

      const created = await tx.inquiry.create({
        data: {
          reference: await this.references.next('INQ', tx),
          customerId: dto.customerId,
          tripType: dto.tripType,
          origin,
          destination,
          travelDate: new Date(travelDate),
          returnDate: returnDate ? new Date(returnDate) : null,
          legs: legs ? (legs as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          adults: dto.adults ?? 1,
          children: dto.children ?? 0,
          infants: dto.infants ?? 0,
          preferredAirline: dto.preferredAirline || null,
          travelClass: dto.travelClass,
          channel: dto.channel,
          notes: dto.notes || null,
          budget: dto.budget ?? null,
          budgetCurrency: dto.budgetCurrency,
          nextFollowUpAt: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null,
          status: dto.assignedTo ? InquiryStatus.ASSIGNED : InquiryStatus.NEW,
          assignedTo: dto.assignedTo ?? null,
          createdBy: actor.id,
        },
      });
      await this.audit(tx, actor, 'CREATE', created.id, null, created);
      await recordEvent(tx, { type: EVENT.INQUIRY_CREATED, aggregateType: 'inquiries', aggregateId: created.id, actorId: actor.id, dedupeKey: `inquiry.created:${created.id}`, payload: { inquiryId: created.id, reference: created.reference, customerId: created.customerId, origin: created.origin, destination: created.destination, assignedTo: created.assignedTo, createdBy: created.createdBy } });
      return created.id;
    });

    return this.findOne(id, actor);
  }

  /** PATCH /inquiries/:id: trip details, budget, description and follow-up scheduling. */
  async update(id: string, dto: UpdateInquiryDto, actor: InquiryActor) {
    // Fields that cannot be cleared: `null` is a client error, not "leave unchanged".
    for (const k of ['tripType', 'origin', 'destination', 'travelDate', 'adults', 'children', 'infants', 'travelClass', 'channel', 'budgetCurrency'] as const) {
      if (dto[k] === null) throw bad('VALIDATION_ERROR', `${k} cannot be empty`);
    }
    if (dto.nextFollowUpAt) assertFollowUpInFuture(dto.nextFollowUpAt);

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockInquiry(tx, id);
      this.assertCanWork(before, actor);
      this.assertOpen(before);

      const tripType = dto.tripType ?? before.tripType;
      let returnDate: string | null =
        dto.returnDate === undefined ? dateOnly(before.returnDate) : dto.returnDate ? dto.returnDate.slice(0, 10) : null;
      // Switching to one-way drops a stale return date unless the caller sent one explicitly.
      if (tripType === TripType.ONE_WAY && dto.tripType === TripType.ONE_WAY && dto.returnDate === undefined) {
        returnDate = null;
      }
      const merged = {
        tripType,
        origin: dto.origin ?? before.origin,
        destination: dto.destination ?? before.destination,
        travelDate: dto.travelDate ? dto.travelDate.slice(0, 10) : dateOnly(before.travelDate)!,
        returnDate,
        adults: dto.adults ?? before.adults,
        children: dto.children ?? before.children,
        infants: dto.infants ?? before.infants,
      };
      const savedLegs = readLegs(before.legs);
      let legs: TripLeg[] | null = null;
      if (dto.legs) {
        legs = dto.legs.map(({ origin, destination, date }) => ({ origin, destination, date: date.slice(0, 10) }));
        Object.assign(merged, { origin: legs[0].origin, destination: legs[0].destination, travelDate: legs[0].date });
      } else if (dto.legs === undefined && tripType === TripType.MULTI_CITY && savedLegs) {
        // Only the trip fields changed: they are those of the first flight.
        legs = [{ origin: merged.origin, destination: merged.destination, date: merged.travelDate }, ...savedLegs.slice(1)];
      }
      if (legs) {
        validateLegs(tripType, legs);
        merged.returnDate = null; // the way home is one of the flights
      }
      validateTrip(merged);
      if (merged.travelDate !== dateOnly(before.travelDate) && (dto.travelDate || dto.legs) && merged.travelDate < eatToday()) {
        throw bad('TRAVEL_DATE_IN_PAST', 'Travel date cannot be in the past');
      }

      const data: Prisma.InquiryUpdateInput = {};
      const set = <K extends keyof InquiryRow>(key: K, value: InquiryRow[K], same: boolean) => {
        if (!same) (data as Record<string, unknown>)[key] = value;
      };
      set('tripType', merged.tripType, merged.tripType === before.tripType);
      set('origin', merged.origin, merged.origin === before.origin);
      set('destination', merged.destination, merged.destination === before.destination);
      set('travelDate', new Date(merged.travelDate), merged.travelDate === dateOnly(before.travelDate));
      set('returnDate', merged.returnDate ? new Date(merged.returnDate) : null, merged.returnDate === dateOnly(before.returnDate));
      if (JSON.stringify(legs) !== JSON.stringify(savedLegs)) data.legs = legs ? (legs as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
      set('adults', merged.adults, merged.adults === before.adults);
      set('children', merged.children, merged.children === before.children);
      set('infants', merged.infants, merged.infants === before.infants);
      if (dto.preferredAirline !== undefined) set('preferredAirline', dto.preferredAirline || null, (dto.preferredAirline || null) === before.preferredAirline);
      if (dto.travelClass !== undefined) set('travelClass', dto.travelClass, dto.travelClass === before.travelClass);
      if (dto.channel !== undefined) set('channel', dto.channel, dto.channel === before.channel);
      if (dto.notes !== undefined) set('notes', dto.notes || null, (dto.notes || null) === before.notes);
      if (dto.budgetCurrency !== undefined) set('budgetCurrency', dto.budgetCurrency, dto.budgetCurrency === before.budgetCurrency);
      if (dto.budget !== undefined) {
        const next = dto.budget === null ? null : new Prisma.Decimal(dto.budget);
        const same = next === null ? before.budget === null : !!before.budget && next.equals(before.budget);
        set('budget', next, same);
      }
      if (dto.nextFollowUpAt !== undefined) {
        const next = dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null;
        set('nextFollowUpAt', next, (next?.getTime() ?? null) === (before.nextFollowUpAt?.getTime() ?? null));
      }

      const keys = Object.keys(data);
      if (keys.length === 0) return; // no-op: no write, no audit entry

      const after = await tx.inquiry.update({ where: { id }, data });
      const followUpOnly = keys.length === 1 && keys[0] === 'nextFollowUpAt';
      const action = followUpOnly ? (after.nextFollowUpAt ? 'FOLLOW_UP_SCHEDULED' : 'FOLLOW_UP_CLEARED') : 'UPDATE';
      await this.audit(tx, actor, action, id, before, after);
      // a follow-up was SET (clearing one is not news); repeatable, so every occurrence gets its own key
      if (keys.includes('nextFollowUpAt') && after.nextFollowUpAt) {
        await recordEvent(tx, { type: EVENT.INQUIRY_FOLLOW_UP_SCHEDULED, aggregateType: 'inquiries', aggregateId: id, actorId: actor.id, payload: { inquiryId: after.id, reference: after.reference, customerId: after.customerId, origin: after.origin, destination: after.destination, assignedTo: after.assignedTo, createdBy: after.createdBy, nextFollowUpAt: after.nextFollowUpAt.toISOString() } });
      }
    });

    return this.findOne(id, actor);
  }

  /** INQ-03: assign / reassign (Manager, Admin) or self-assign an unassigned inquiry (Sales agent). */
  async assign(id: string, dto: AssignInquiryDto, actor: InquiryActor) {
    const targetId = dto.assignedTo ?? actor.id;

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockInquiry(tx, id);
      this.assertCanView(before, actor);
      this.assertOpen(before);

      if (actor.role === UserRole.SALES_AGENT && targetId !== actor.id) {
        throw new ForbiddenException({
          code: 'ASSIGN_FORBIDDEN',
          message: 'Sales agents can only self-assign unassigned inquiries; ask a manager to reassign (INQ-03)',
        });
      }
      await this.assertAssignable(tx, targetId);
      if (before.assignedTo === targetId) return; // already assigned to this user: nothing to log

      const status = before.status === InquiryStatus.NEW ? InquiryStatus.ASSIGNED : before.status;
      validateInquiryTransition(before.status, status, actor.role);

      const after = await tx.inquiry.update({ where: { id }, data: { assignedTo: targetId, status } });
      await this.audit(
        tx,
        actor,
        before.assignedTo ? 'REASSIGN' : 'ASSIGN',
        id,
        { assignedTo: before.assignedTo, status: before.status },
        { assignedTo: after.assignedTo, status: after.status },
      );
      if (status !== before.status) await this.auditStatus(tx, actor, id, before.status, status);
      await recordEvent(tx, { type: EVENT.INQUIRY_ASSIGNED, aggregateType: 'inquiries', aggregateId: id, actorId: actor.id, payload: { inquiryId: after.id, reference: after.reference, customerId: after.customerId, origin: after.origin, destination: after.destination, assignedTo: after.assignedTo, createdBy: after.createdBy } });
    });

    return this.findOne(id, actor);
  }

  /** INQ-06: manual status change through the Table 3.2a state machine. */
  async changeStatus(id: string, dto: ChangeInquiryStatusDto, actor: InquiryActor) {
    if (dto.status === InquiryStatus.CONVERTED_TO_SALE) {
      throw bad(
        'USE_CONVERT_ENDPOINT',
        'An inquiry becomes CONVERTED_TO_SALE only by converting it: POST /inquiries/:id/convert (INQ-07)',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockInquiry(tx, id);
      this.assertCanWork(before, actor);
      if (before.status === dto.status) return; // no-op

      validateInquiryTransition(before.status, dto.status, actor.role);

      const data: Prisma.InquiryUpdateInput = { status: dto.status };
      switch (dto.status) {
        case InquiryStatus.ASSIGNED:
        case InquiryStatus.IN_PROGRESS:
          if (!before.assignedTo) {
            throw bad('ASSIGNEE_REQUIRED', 'Assign the inquiry first: PATCH /inquiries/:id/assign (INQ-03)');
          }
          break;
        case InquiryStatus.PRICE_CONFIRMED:
        case InquiryStatus.RESPONSE_SENT: {
          const options = await tx.inquiryOption.count({ where: { inquiryId: id } });
          if (options === 0) throw bad('OPTIONS_REQUIRED', 'Record at least one option first (INQ-04)');
          if (dto.status === InquiryStatus.RESPONSE_SENT && !before.respondedAt) data.respondedAt = new Date();
          break;
        }
        case InquiryStatus.CLOSED:
        case InquiryStatus.CANCELLED:
          data.nextFollowUpAt = null; // nothing left to follow up
          // The customer declined (or the request is off): options still waiting to go out are not sent any more.
          await tx.notification.updateMany({ where: { relatedType: 'inquiry', relatedId: id, type: 'PRICE_RESPONSE', status: 'QUEUED' }, data: { status: 'CANCELLED', nextAttemptAt: null } });
          break;
      }

      await tx.inquiry.update({ where: { id }, data });
      await this.auditStatus(tx, actor, id, before.status, dto.status, dto.reason);
    });

    return this.findOne(id, actor);
  }

  /** SAL-10: an option becomes a sale in its own currency, so it follows the same rule as a sale. */
  private assertCurrency(currency: string, cfg: AgencySettings | null) {
    if (cfg && !cfg.currencies.includes(currency)) throw bad('CURRENCY_NOT_ENABLED', `${currency} is not enabled; use ${cfg.currencies.join(', ')}`);
  }

  private assertOption(dto: CreateInquiryOptionDto) {
    if (new Date(dto.arriveAt) < new Date(dto.departAt)) throw bad('ARRIVAL_BEFORE_DEPARTURE', 'Arrival cannot be before departure');
    if (dto.expiresAt && new Date(dto.expiresAt).getTime() <= Date.now()) {
      throw bad('OPTION_ALREADY_EXPIRED', 'Option expiry time must be in the future');
    }
  }

  /** The stored option, with the total calculated from fares x passengers unless overridden with a reason (INQ-04). */
  private optionData(dto: CreateInquiryOptionDto, inquiry: { adults: number; children: number; infants: number }, currency: string) {
    const D = Prisma.Decimal;
    const calculated = new D(dto.fareAdult)
      .mul(inquiry.adults)
      .add(new D(dto.fareChild ?? 0).mul(inquiry.children))
      .add(new D(dto.fareInfant ?? 0).mul(inquiry.infants));
    const overridden = dto.overrideTotalPrice !== undefined && dto.overrideTotalPrice !== null;
    return {
      data: {
        airline: dto.airline,
        flightNumbers: dto.flightNumbers,
        departAt: new Date(dto.departAt),
        arriveAt: new Date(dto.arriveAt),
        stops: dto.stops ?? 0,
        travelClass: dto.travelClass,
        fareAdult: dto.fareAdult,
        fareChild: dto.fareChild ?? 0,
        fareInfant: dto.fareInfant ?? 0,
        totalPrice: overridden ? new D(dto.overrideTotalPrice!) : calculated,
        currency,
        baggage: dto.baggage || null,
        // No override column exists: the reason and the calculated price are kept with the conditions (staff only, see customerConditions).
        conditions: overridden
          ? [dto.conditions, `[Price override: calculated ${calculated.toFixed(2)}; reason: ${dto.overrideReason}]`].filter(Boolean).join('\n')
          : dto.conditions || null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
      override: overridden ? { calculatedPrice: calculated, overrideReason: dto.overrideReason } : {},
    };
  }

  private async lockOption(tx: Prisma.TransactionClient, inquiryId: string, optionId: string, actor: InquiryActor) {
    const inquiry = await this.lockInquiry(tx, inquiryId);
    this.assertCanWork(inquiry, actor);
    this.assertOpen(inquiry);
    const option = await tx.inquiryOption.findFirst({ where: { id: optionId, inquiryId } });
    if (!option) throw new NotFoundException('Option not found on this inquiry');
    return { inquiry, option };
  }

  /** INQ-04: correct an option (the whole option is sent again; the total is recalculated). */
  async updateOption(inquiryId: string, optionId: string, dto: CreateInquiryOptionDto, actor: InquiryActor) {
    this.assertOption(dto);
    const cfg = this.settings ? await this.settings.get() : null;
    return this.prisma.$transaction(async (tx) => {
      const { inquiry, option } = await this.lockOption(tx, inquiryId, optionId, actor);
      const currency = dto.currency ?? option.currency;
      if (currency !== option.currency) this.assertCurrency(currency, cfg);
      const { data, override } = this.optionData(dto, inquiry, currency);
      const after = await tx.inquiryOption.update({ where: { id: optionId }, data });
      await this.audit(tx, actor, 'OPTION_UPDATED', inquiryId, option, { ...after, ...override });
      return after;
    });
  }

  /** INQ-04: the last option stays once the customer stage depends on it (Price Confirmed / Response Sent). */
  async removeOption(inquiryId: string, optionId: string, actor: InquiryActor) {
    return this.prisma.$transaction(async (tx) => {
      const { inquiry, option } = await this.lockOption(tx, inquiryId, optionId, actor);
      const stageNeedsOption = inquiry.status === InquiryStatus.PRICE_CONFIRMED || inquiry.status === InquiryStatus.RESPONSE_SENT;
      if (stageNeedsOption && (await tx.inquiryOption.count({ where: { inquiryId } })) <= 1) {
        throw bad('LAST_OPTION', 'This is the only option of a priced inquiry; add the new option first, then remove this one');
      }
      await tx.inquiryOption.delete({ where: { id: optionId } });
      await this.audit(tx, actor, 'OPTION_REMOVED', inquiryId, option, null);
      return { id: optionId, removed: true };
    });
  }

  /** INQ-04: record an option; the total is calculated from fares x passengers unless overridden with a reason. */
  async addOption(inquiryId: string, dto: CreateInquiryOptionDto, actor: InquiryActor) {
    this.assertOption(dto);
    const cfg = this.settings ? await this.settings.get() : null;
    const currency = dto.currency ?? cfg?.defaultCurrency ?? 'ETB';
    this.assertCurrency(currency, cfg);

    return this.prisma.$transaction(async (tx) => {
      const inquiry = await this.lockInquiry(tx, inquiryId);
      this.assertCanWork(inquiry, actor);
      this.assertOpen(inquiry);

      const steps = stepsToPriceConfirmed(inquiry.status);
      if (!steps) throw bad('ASSIGNEE_REQUIRED', 'Assign the inquiry before recording options (INQ-03)');

      const { data, override } = this.optionData(dto, inquiry, currency);
      const option = await tx.inquiryOption.create({
        data: { inquiryId, ...data },
      });

      await this.audit(tx, actor, 'OPTION_ADDED', inquiryId, null, {
        optionId: option.id,
        airline: option.airline,
        flightNumbers: option.flightNumbers,
        totalPrice: option.totalPrice,
        currency: option.currency,
        ...override,
      });

      // Table 3.2a "First option saved" -> PRICE_CONFIRMED, one legal step at a time.
      let status = inquiry.status;
      for (const next of steps) {
        validateInquiryTransition(status, next, actor.role);
        await this.auditStatus(tx, actor, inquiryId, status, next, 'Option recorded');
        status = next;
      }
      if (status !== inquiry.status) await tx.inquiry.update({ where: { id: inquiryId }, data: { status } });

      return { ...option, inquiryStatus: status };
    });
  }

  /** Internal note: staff only, never sent to the customer. The note text is not copied into the audit log. */
  async addNote(inquiryId: string, dto: CreateInquiryNoteDto, actor: InquiryActor) {
    return this.prisma.$transaction(async (tx) => {
      const inquiry = await this.lockInquiry(tx, inquiryId);
      this.assertCanWork(inquiry, actor);

      const note = await tx.inquiryNote.create({
        data: { inquiryId, body: dto.body, createdBy: actor.id },
        include: { author: { select: { id: true, name: true } } },
      });
      await this.audit(tx, actor, 'NOTE_ADDED', inquiryId, null, { noteId: note.id });
      return note;
    });
  }

  /**
   * INQ-07: convert an inquiry into a sale from a chosen option. The workflow lives in
   * SalesService.convertInquiry (one transaction, one code path, shared with POST /sales {inquiryId}).
   */
  async convertToSale(id: string, dto: ConvertInquiryToSaleDto, actor: InquiryActor) {
    const { sale } = await this.sales.convertInquiry(id, dto, actor);
    return { message: 'Inquiry converted to sale successfully (INQ-07)', sale, inquiry: await this.findOne(id, actor) };
  }

  // ───────────────────────── options text and Telegram (INQ-05, INQ-09) ─────────────────────────

  /** INQ-05 / INQ-09 / TG-04: the Price response template with the chosen options (all that are still valid by default). */
  async previewOptions(id: string, actor: InquiryActor, optionIds?: string[]) {
    const inquiry = await this.findOne(id, actor);
    if (!inquiry.options || inquiry.options.length === 0) {
      throw bad('OPTIONS_REQUIRED', 'Inquiry has no options recorded yet (INQ-04)');
    }
    const expired = (o: { expiresAt: Date | null }) => !!o.expiresAt && o.expiresAt.getTime() <= Date.now();
    if (optionIds?.some((x) => !inquiry.options.some((o) => o.id === x))) throw bad('OPTION_NOT_FOUND', 'A chosen option is not on this inquiry');
    const chosen = optionIds?.length ? inquiry.options.filter((o) => optionIds.includes(o.id)) : inquiry.options.filter((o) => !expired(o));
    if (!chosen.length || chosen.some(expired)) throw bad('OPTION_EXPIRED', 'The chosen price has expired; update the option before sending it');

    // TG-04: a multi-city customer sees every planned flight with its date, not only the first
    const legs = readLegs(inquiry.legs);
    const plan = legs ? `Your trip:\n${legs.map((l, i) => `${i + 1}. ${l.origin} - ${l.destination}: ${formatDate(new Date(`${l.date}T00:00:00Z`))}`).join('\n')}\n\n` : '';
    const optionsText = plan + chosen
      .map((opt, idx) =>
        [
          `Option ${idx + 1}: ${opt.airline} (${opt.flightNumbers})`,
          `• Departs: ${formatDate(opt.departAt, true)} (Addis Ababa time)`,
          `• Arrives: ${formatDate(opt.arriveAt, true)} (Addis Ababa time)`,
          `• Price: ${opt.totalPrice} ${opt.currency}`,
          `• Baggage: ${opt.baggage || 'Standard'}`,
          `• Conditions: ${customerConditions(opt.conditions) || 'Standard'}`,
          ...(opt.expiresAt ? [`• Price valid until: ${formatDate(opt.expiresAt, true)} (Addis Ababa time)`] : []),
        ].join('\n'),
      )
      .join('\n\n');

    const route = routeOf(inquiry);
    const cfg = this.settings ? await this.settings.get() : null;
    const text = await renderCustomerMessage(
      this.prisma,
      {
        type: 'PRICE_RESPONSE',
        customerId: inquiry.customer.id,
        body: `Hello ${inquiry.customer.fullName},\n\nHere are the flight options for route ${route}:\n\n${optionsText}\n\n${cfg?.agencyName || AGENCY_NAME}`,
        templateData: { reference: inquiry.reference, route, options: optionsText },
      },
      cfg,
    );

    // Only a verified chat that is not blocked can receive it (INQ-05).
    const chat = await this.prisma.telegramChat.findFirst({
      where: { customerId: inquiry.customer.id, chatId: { not: null }, isVerified: true },
      orderBy: [{ isActive: 'desc' }, { linkedAt: 'desc' }],
      select: { chatId: true, isActive: true, status: true },
    });
    const canSendViaTelegram = !!chat && chat.isActive && chat.status === 'active';

    return {
      renderedText: text.parseMode === 'HTML' ? htmlToPlainText(text.body) : text.body,
      message: canSendViaTelegram
        ? 'Customer is linked to Telegram. Ready to send.'
        : chat
          ? 'The customer has blocked the bot. Copy the text to send it another way (INQ-09).'
          : 'Customer has no linked Telegram chat. You can copy the text to send via other channels (INQ-09).',
      canSendViaTelegram,
      customerName: inquiry.customer.fullName,
      recipientChatId: canSendViaTelegram ? chat!.chatId!.toString() : null,
      optionIds: chosen.map((o) => o.id),
      outgoing: { ...text, buttons: [...optionButtons(chosen), ...requestButtons(inquiry.id)] },
    };
  }

  /**
   * INQ-05: queue the options for Telegram. The inquiry waits in PRICE_CONFIRMED: it becomes RESPONSE_SENT when Telegram has
   * accepted the message (Table 3.2a, see markOptionsDelivered), so a failed send never looks like an answer.
   */
  async sendOptions(id: string, actor: InquiryActor, optionIds?: string[]) {
    const { outgoing, ...preview } = await this.previewOptions(id, actor, optionIds);
    if (!preview.canSendViaTelegram || !preview.recipientChatId) {
      throw bad('NO_TELEGRAM_CHAT', `Sending is blocked: ${preview.message}`);
    }

    let alreadyQueued = false;
    await this.prisma.$transaction(async (tx) => {
      const inquiry = await this.lockInquiry(tx, id);
      this.assertCanWork(inquiry, actor);
      this.assertOpen(inquiry);
      // A reopened inquiry still has its options: sending them confirms the price first, one legal step at a time (table 3.2a).
      const waiting = inquiry.status === InquiryStatus.RESPONSE_SENT; // the customer has options and has not answered yet
      const steps = waiting ? [] : stepsToPriceConfirmed(inquiry.status);
      if (!steps) throw bad('ASSIGNEE_REQUIRED', 'Assign the inquiry before sending options (INQ-03)');
      let status = inquiry.status;
      for (const next of steps) {
        validateInquiryTransition(status, next, actor.role);
        await this.auditStatus(tx, actor, id, status, next, 'Options sent via Telegram');
        status = next;
      }
      if (steps.length) await tx.inquiry.update({ where: { id }, data: { status } });

      // A double click or a retried request must not send the customer the same message twice: a text that is still
      // on its way, or that the customer already has while we wait for the answer, is not queued again. It is sent again after a
      // reopening, or if it never arrived.
      const textKey = `inquiry.options:${id}:${createHash('sha256').update(preview.renderedText).digest('hex').slice(0, 16)}`;
      const last = await tx.notification.findFirst({ where: { relatedType: 'inquiry', relatedId: id, type: 'PRICE_RESPONSE' }, orderBy: { createdAt: 'desc' }, select: { idempotencyKey: true, status: true } });
      alreadyQueued = !!last?.idempotencyKey?.startsWith(textKey) && (['QUEUED', 'SENDING'].includes(last.status) || (waiting && last.status === 'SENT'));
      if (alreadyQueued) return;

      const notification = await tx.notification.create({
        data: {
          type: 'PRICE_RESPONSE',
          customerId: inquiry.customerId,
          chatId: BigInt(preview.recipientChatId!),
          subject: `Flight options ${routeOf(inquiry).replace(/ - /g, ' → ')} (${inquiry.reference})`.slice(0, 200),
          body: outgoing.body,
          parseMode: outgoing.parseMode,
          buttons: outgoing.buttons as unknown as Prisma.InputJsonValue,
          templateId: outgoing.templateId,
          status: 'QUEUED',
          relatedType: 'inquiry',
          relatedId: id,
          idempotencyKey: `${textKey}:${randomUUID().slice(0, 8)}`,
          createdBy: actor.id,
        },
        select: { id: true },
      });
      await this.audit(tx, actor, 'OPTIONS_SENT', id, null, { notificationId: notification.id, channel: 'telegram', optionIds: preview.optionIds });
    });

    return {
      message: alreadyQueued ? 'Nothing new was sent: these options were already sent to the customer. Change an option to send a new message.' : 'Price options queued for Telegram delivery',
      alreadyQueued,
      preview,
    };
  }
}
