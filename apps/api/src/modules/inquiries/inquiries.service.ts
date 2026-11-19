import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InquiryStatus, Prisma, TripType, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { changedFields } from '../customers/customers.service';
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
export const ASSIGNABLE_ROLES: readonly UserRole[] = [UserRole.SALES_AGENT, UserRole.MANAGER];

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
  _count: { select: { options: true } },
} satisfies Prisma.InquiryInclude;

/** Calendar "today" in East Africa Time (SRS 5.1), as YYYY-MM-DD. */
export function eatToday(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
}

const dateOnly = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

/**
 * Audit entries written in one transaction would all get the same DB timestamp, which makes the
 * history order random. Stamping them in the app with a strictly increasing time keeps the order.
 */
let lastAuditMs = 0;
function auditTime(): Date {
  lastAuditMs = Math.max(Date.now(), lastAuditMs + 1);
  return new Date(lastAuditMs);
}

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

@Injectable()
export class InquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
  ) {}

  // ───────────────────────── access rules ─────────────────────────

  /** Internal notes are visible only to roles that may work inquiries (Admin, Manager, Sales agent). */
  canSeeInternalNotes(role: UserRole): boolean {
    return hasPermission(role, 'INQUIRIES', 'UPDATE');
  }

  /** USR-04: a sales agent sees own and unassigned inquiries only. 404, so others' inquiries are not revealed. */
  private assertCanView(inquiry: { id: string; assignedTo: string | null }, actor: InquiryActor) {
    if (actor.role === UserRole.SALES_AGENT && inquiry.assignedTo && inquiry.assignedTo !== actor.id) {
      throw new NotFoundException(`Inquiry with ID ${inquiry.id} not found`);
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
      select: { id: true, fullName: true, passportNo: true, isActive: true },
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
        inq.createdAt.getTime() < now - OVERDUE_AFTER_MS,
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

    const { customer, ...rest } = inquiry;
    return {
      ...this.present(rest),
      // telegram chat_id is a BigInt, which JSON cannot serialise
      customer: { ...customer, telegramChats: customer.telegramChats.map((c) => ({ ...c, chatId: c.chatId?.toString() ?? null })) },
      ...(notes ? { internalNotes: notes } : {}),
    };
  }

  /** INQ-03 "My inquiries", INQ-08 overdue, status / agent / customer filters, search, follow-ups. */
  async findAll(query: InquiryListQueryDto, actor: InquiryActor) {
    const { page = 1, pageSize = 25, status, customerId, followUpDue, overdue } = query;
    const now = new Date();
    const and: Prisma.InquiryWhereInput[] = [];

    if (actor.role === UserRole.SALES_AGENT) {
      and.push({ OR: [{ assignedTo: actor.id }, { assignedTo: null }] });
    }

    const assigned = query.myInquiries === 'true' ? 'me' : query.assignedTo;
    if (assigned === 'me') and.push({ assignedTo: actor.id });
    else if (assigned === 'unassigned') and.push({ assignedTo: null });
    else if (assigned) and.push({ assignedTo: assigned });

    if (status) and.push({ status });
    if (customerId) and.push({ customerId });

    if (followUpDue === 'true') {
      and.push({ nextFollowUpAt: { lte: now }, status: { notIn: [...CLOSED_STATUSES] } });
    }
    if (overdue === 'true') {
      and.push({
        respondedAt: null,
        status: { in: [...AWAITING_RESPONSE_STATUSES] },
        createdAt: { lt: new Date(now.getTime() - OVERDUE_AFTER_MS) },
      });
    }

    const q = query.q?.trim();
    if (q) {
      const or: Prisma.InquiryWhereInput[] = [
        { reference: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { customer: { phone: { contains: q.replace(/[\s-]/g, '') } } },
        { preferredAirline: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
      ];
      if (/^[A-Za-z]{3}$/.test(q)) {
        or.push({ origin: q.toUpperCase() }, { destination: q.toUpperCase() });
      }
      and.push({ OR: or });
    }

    const where: Prisma.InquiryWhereInput = and.length ? { AND: and } : {};

    const [field, dir] = (query.sort ?? 'createdAt:desc').split(':') as [InquirySortField, 'asc' | 'desc' | undefined];
    const order = dir ?? 'desc';
    const orderBy: Prisma.InquiryOrderByWithRelationInput[] = [
      field === 'nextFollowUpAt' ? { nextFollowUpAt: { sort: order, nulls: 'last' } } : { [field]: order },
      { id: 'asc' },
    ];

    const [rows, total] = await Promise.all([
      this.prisma.inquiry.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy, include: LIST_INCLUDE }),
      this.prisma.inquiry.count({ where }),
    ]);

    return { data: rows.map((r) => this.present(r)), total, page, pageSize };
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
    const travelDate = dto.travelDate.slice(0, 10);
    const returnDate = dto.returnDate ? dto.returnDate.slice(0, 10) : null;
    validateTrip({
      tripType: dto.tripType,
      origin: dto.origin,
      destination: dto.destination,
      travelDate,
      returnDate,
      adults: dto.adults ?? 1,
      children: dto.children ?? 0,
      infants: dto.infants ?? 0,
    });
    if (travelDate < eatToday()) {
      throw bad('TRAVEL_DATE_IN_PAST', 'Travel date cannot be in the past');
    }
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
          origin: dto.origin,
          destination: dto.destination,
          travelDate: new Date(travelDate),
          returnDate: returnDate ? new Date(returnDate) : null,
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
      validateTrip(merged);
      if (dto.travelDate && merged.travelDate !== dateOnly(before.travelDate) && merged.travelDate < eatToday()) {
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
          break;
      }

      await tx.inquiry.update({ where: { id }, data });
      await this.auditStatus(tx, actor, id, before.status, dto.status, dto.reason);
    });

    return this.findOne(id, actor);
  }

  /** INQ-04: record an option; the total is calculated from fares x passengers unless overridden with a reason. */
  async addOption(inquiryId: string, dto: CreateInquiryOptionDto, actor: InquiryActor) {
    const departAt = new Date(dto.departAt);
    const arriveAt = new Date(dto.arriveAt);
    if (arriveAt < departAt) throw bad('ARRIVAL_BEFORE_DEPARTURE', 'Arrival cannot be before departure');
    if (dto.expiresAt && new Date(dto.expiresAt).getTime() <= Date.now()) {
      throw bad('OPTION_ALREADY_EXPIRED', 'Option expiry time must be in the future');
    }

    return this.prisma.$transaction(async (tx) => {
      const inquiry = await this.lockInquiry(tx, inquiryId);
      this.assertCanWork(inquiry, actor);
      this.assertOpen(inquiry);

      const steps = stepsToPriceConfirmed(inquiry.status);
      if (!steps) throw bad('ASSIGNEE_REQUIRED', 'Assign the inquiry before recording options (INQ-03)');

      const D = Prisma.Decimal;
      const calculated = new D(dto.fareAdult)
        .mul(inquiry.adults)
        .add(new D(dto.fareChild ?? 0).mul(inquiry.children))
        .add(new D(dto.fareInfant ?? 0).mul(inquiry.infants));
      const overridden = dto.overrideTotalPrice !== undefined && dto.overrideTotalPrice !== null;
      const totalPrice = overridden ? new D(dto.overrideTotalPrice!) : calculated;

      const option = await tx.inquiryOption.create({
        data: {
          inquiryId,
          airline: dto.airline,
          flightNumbers: dto.flightNumbers,
          departAt,
          arriveAt,
          stops: dto.stops ?? 0,
          travelClass: dto.travelClass,
          fareAdult: dto.fareAdult,
          fareChild: dto.fareChild ?? 0,
          fareInfant: dto.fareInfant ?? 0,
          totalPrice,
          currency: dto.currency ?? 'ETB',
          baggage: dto.baggage || null,
          // No override column exists: the reason and the calculated price are kept with the conditions.
          conditions: overridden
            ? [dto.conditions, `[Price override: calculated ${calculated.toFixed(2)}; reason: ${dto.overrideReason}]`]
                .filter(Boolean)
                .join('\n')
            : dto.conditions || null,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        },
      });

      await this.audit(tx, actor, 'OPTION_ADDED', inquiryId, null, {
        optionId: option.id,
        airline: option.airline,
        flightNumbers: option.flightNumbers,
        totalPrice: option.totalPrice,
        currency: option.currency,
        ...(overridden ? { calculatedPrice: calculated, overrideReason: dto.overrideReason } : {}),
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
   * INQ-07: convert an inquiry into a sale from a chosen option (pre-fills SAL-01).
   * One transaction: the sale (RESERVED, one segment, the customer as lead passenger), the selected
   * option, the inquiry status and both audit entries. Duplicate conversion is refused by the row lock
   * + status check, and in the database by the UNIQUE sales.inquiry_id and the converted-has-sale trigger.
   */
  async convertToSale(id: string, dto: ConvertInquiryToSaleDto, actor: InquiryActor) {
    if (!hasPermission(actor.role, 'SALES', 'CREATE')) {
      throw new ForbiddenException(`Forbidden: Role ${actor.role} lacks CREATE on SALES`);
    }

    let sale;
    try {
      sale = await this.prisma.$transaction(async (tx) => {
        const inquiry = await this.lockInquiry(tx, id);
        this.assertCanWork(inquiry, actor);

        const existing = await tx.sale.findUnique({ where: { inquiryId: id }, select: { id: true, reference: true } });
        if (existing || inquiry.status === InquiryStatus.CONVERTED_TO_SALE) throw this.alreadyConverted(inquiry.reference, existing);

        validateInquiryTransition(inquiry.status, InquiryStatus.CONVERTED_TO_SALE, actor.role);
        const customer = await this.assertActiveCustomer(tx, inquiry.customerId);

        const option = await tx.inquiryOption.findFirst({ where: { id: dto.optionId, inquiryId: id } });
        if (!option) throw new NotFoundException('Selected option not found in this inquiry');
        if (option.expiresAt && option.expiresAt.getTime() < Date.now()) {
          throw new ConflictException({ code: 'OPTION_EXPIRED', message: 'The selected option has expired; record a new option (INQ-04)' });
        }

        const created = await tx.sale.create({
          data: {
            reference: await this.references.next('SAL', tx),
            customerId: inquiry.customerId,
            inquiryId: id,
            amountDue: option.totalPrice,
            serviceFee: dto.serviceFee ?? 0,
            currency: option.currency,
            ticketStatus: 'RESERVED',
            salesAgentId: inquiry.assignedTo ?? actor.id,
            createdBy: actor.id,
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
            passengers: {
              create: {
                fullName: customer.fullName,
                passengerType: 'adult',
                passportNo: customer.passportNo,
                customerId: customer.id,
              },
            },
          },
          select: {
            id: true,
            reference: true,
            ticketStatus: true,
            amountDue: true,
            serviceFee: true,
            currency: true,
            salesAgentId: true,
            inquiryId: true,
            createdAt: true,
            segments: true,
          },
        });

        await tx.inquiryOption.updateMany({ where: { inquiryId: id, selected: true }, data: { selected: false } });
        await tx.inquiryOption.update({ where: { id: option.id }, data: { selected: true } });
        await tx.inquiry.update({
          where: { id },
          data: { status: InquiryStatus.CONVERTED_TO_SALE, nextFollowUpAt: null },
        });

        await this.auditStatus(tx, actor, id, inquiry.status, InquiryStatus.CONVERTED_TO_SALE);
        await this.audit(tx, actor, 'CONVERTED', id, null, {
          saleId: created.id,
          saleReference: created.reference,
          optionId: option.id,
        });
        await this.audit(tx, actor, 'CREATE', created.id, null, { ...created, source: 'inquiry', inquiryReference: inquiry.reference }, 'sales');
        return created;
      });
    } catch (err) {
      // A concurrent conversion that slipped past the lock still hits UNIQUE(sales.inquiry_id).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.sale.findUnique({ where: { inquiryId: id }, select: { id: true, reference: true } });
        throw this.alreadyConverted(undefined, existing);
      }
      throw err;
    }

    return { message: 'Inquiry converted to sale successfully (INQ-07)', sale, inquiry: await this.findOne(id, actor) };
  }

  private alreadyConverted(reference: string | undefined, sale: { id: string; reference: string } | null) {
    return new ConflictException({
      code: 'ALREADY_CONVERTED',
      message: `Inquiry ${reference ?? ''} has already been converted to sale ${sale?.reference ?? ''}`.replace(/\s+/g, ' ').trim(),
      fields: sale ? { saleId: sale.id, saleReference: sale.reference } : undefined,
    });
  }

  // ───────────────────────── options text and Telegram (INQ-05, INQ-09) ─────────────────────────

  async previewOptions(id: string, actor: InquiryActor) {
    const inquiry = await this.findOne(id, actor);
    if (!inquiry.options || inquiry.options.length === 0) {
      throw bad('OPTIONS_REQUIRED', 'Inquiry has no options recorded yet (INQ-04)');
    }

    const optionsText = inquiry.options
      .map(
        (opt, idx) =>
          `Option ${idx + 1}: ${opt.airline} (${opt.flightNumbers})\n` +
          `• Departs: ${opt.departAt.toISOString()}\n` +
          `• Price: ${opt.totalPrice} ${opt.currency}\n` +
          `• Baggage: ${opt.baggage || 'Standard'}\n` +
          `• Conditions: ${opt.conditions || 'Standard'}`,
      )
      .join('\n\n');

    const rendered =
      `Hello ${inquiry.customer.fullName},\n\n` +
      `Here are the flight options for route ${inquiry.origin} - ${inquiry.destination}:\n\n` +
      `${optionsText}\n\n` +
      `Sky Link Travel Agency`;

    const activeChat = inquiry.customer.telegramChats?.find((c) => c.chatId);
    const canSendViaTelegram = Boolean(activeChat);

    return {
      renderedText: rendered,
      canSendViaTelegram,
      customerName: inquiry.customer.fullName,
      recipientChatId: activeChat?.chatId ?? null,
      message: canSendViaTelegram
        ? 'Customer is linked to Telegram. Ready to send.'
        : 'Customer has no linked Telegram chat. You can copy the text to send via other channels (INQ-09).',
    };
  }

  /** INQ-05: queue the options for Telegram and move PRICE_CONFIRMED -> RESPONSE_SENT. */
  async sendOptions(id: string, actor: InquiryActor) {
    const preview = await this.previewOptions(id, actor);
    if (!preview.canSendViaTelegram || !preview.recipientChatId) {
      throw bad('NO_TELEGRAM_CHAT', 'Sending is blocked: the customer has no linked Telegram chat (INQ-05).');
    }

    await this.prisma.$transaction(async (tx) => {
      const inquiry = await this.lockInquiry(tx, id);
      this.assertCanWork(inquiry, actor);
      validateInquiryTransition(inquiry.status, InquiryStatus.RESPONSE_SENT, actor.role);

      const notification = await tx.notification.create({
        data: {
          type: 'PRICE_RESPONSE',
          customerId: inquiry.customerId,
          chatId: BigInt(preview.recipientChatId!),
          body: preview.renderedText,
          status: 'QUEUED',
          relatedType: 'inquiry',
          relatedId: id,
          createdBy: actor.id,
        },
        select: { id: true },
      });
      if (inquiry.status !== InquiryStatus.RESPONSE_SENT) {
        await tx.inquiry.update({
          where: { id },
          data: { status: InquiryStatus.RESPONSE_SENT, respondedAt: inquiry.respondedAt ?? new Date() },
        });
        await this.auditStatus(tx, actor, id, inquiry.status, InquiryStatus.RESPONSE_SENT, 'Options sent via Telegram');
      }
      await this.audit(tx, actor, 'OPTIONS_SENT', id, null, { notificationId: notification.id, channel: 'telegram' });
    });

    return { message: 'Price options queued for Telegram delivery', preview };
  }

  /**
   * INQ-02: Airport search by code or city
   */
  async searchAirports(q?: string) {
    if (!q) {
      return this.prisma.airport.findMany({ take: 20 });
    }
    return this.prisma.airport.findMany({
      where: {
        OR: [
          { iataCode: { contains: q, mode: 'insensitive' } },
          { city: { contains: q, mode: 'insensitive' } },
          { airportName: { contains: q, mode: 'insensitive' } },
        ],
      },
      take: 20,
    });
  }
}
