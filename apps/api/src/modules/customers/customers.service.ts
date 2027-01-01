import { FILE_FIELDS } from '../integrations/telegram/contact-buttons';
import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { AuditContext } from '../../common/decorators/audit-context.decorator';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  MergeCustomersDto,
  CustomerFilterDto,
  normalizePhone,
  CUSTOMER_SORT_FIELDS,
  CUSTOMER_SORT_PATTERN,
  CustomerSortField,
  HistoryQueryDto,
  AssignCustomerAgentDto,
  CUSTOMER_AGENT_ROLES,
} from './dto/customer.dto';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { NotificationChannel, Prisma, UserRole } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import { hashToken } from '../telegram-chats/telegram-chat-rules';
import { ProviderRegistry } from '../integrations/common/provider-registry';
import { formatDate } from '../integrations/telegram/telegram-templates';
import { PassportCryptoService, maskPassport } from '../../common/crypto/passport-crypto.service';
import { loginEmailColumns, rethrowEmailTaken } from './customer-login-email';
import { CUSTOMER_PASSPORT_SCOPE, customerPassportColumns } from './customer-passport';

const TELEGRAM_SUMMARY = {
  select: { chatId: true, username: true, status: true, linkedAt: true },
} as const;

/** The account agent as the API returns it. */
const AGENT_SUMMARY = { select: { id: true, name: true, email: true, role: true } } as const;

/** Admins and managers assign anyone; agents only claim / release themselves. */
const isManagerialRole = (role: UserRole) => role === UserRole.ADMIN || role === UserRole.MANAGER;

/** Deep OFFSET pagination gets slow and can overflow int4; cap it. */
const MAX_OFFSET = 1_000_000;

const SORT_COLUMNS: Record<CustomerSortField, string> = {
  createdAt: 'c.created_at',
  updatedAt: 'c.updated_at',
  fullName: 'c.full_name',
  email: 'c.email',
  phone: 'c.phone',
};

/** Escape LIKE wildcards so user input is matched literally. */
const escapeLike = (v: string) => v.replace(/[\\%_]/g, '\\$&');

const bigintReplacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

/** chatId is a BigInt, which JSON.stringify cannot serialize. */
function serializeChats<T extends { telegramChats?: Array<{ chatId: bigint | null }> }>(c: T) {
  if (!c.telegramChats) return c;
  return {
    ...c,
    telegramChats: c.telegramChats.map((t) => ({ ...t, chatId: t.chatId?.toString() ?? null })),
  };
}

/** Names of the top-level fields that differ between two audit JSON snapshots. */
export function changedFields(before: string | null, after: string | null): string[] {
  try {
    const b = before ? JSON.parse(before) : {};
    const a = after ? JSON.parse(after) : {};
    const skip = new Set(['updatedAt', 'createdAt']);
    return [...new Set([...Object.keys(b), ...Object.keys(a)])]
      .filter((k) => !skip.has(k) && JSON.stringify(b[k]) !== JSON.stringify(a[k]))
      .sort();
  } catch {
    return [];
  }
}

/** Notification.chatId / telegramMessageId are BigInt columns too. */
function serializeNotification<T extends { chatId: bigint | null; telegramMessageId: bigint | null }>(n: T) {
  return { ...n, chatId: n.chatId?.toString() ?? null, telegramMessageId: n.telegramMessageId?.toString() ?? null };
}

/** Sales a customer needs to count as VIP. Configurable; default 3. */
export const vipMinSales = () => {
  const n = Number(process.env.CUSTOMER_VIP_MIN_SALES);
  return Number.isInteger(n) && n >= 1 ? n : 3;
};

/** What became of sending a new Telegram link to the customer. `name` is the Telegram name of the person it went to. */
export interface LinkDelivery {
  /** no_contact: nobody who wrote to the bot matches this customer. unavailable: nothing can be sent at all. */
  status: 'sent' | 'failed' | 'no_contact' | 'unavailable';
  name: string | null;
}

@Injectable()
export class CustomersService {
  constructor(
    private prisma: PrismaService,
    private crypto: PassportCryptoService,
    @Optional() private providers?: ProviderRegistry,
  ) {}

  // ───────────── passport protection ─────────────

  /** Encrypted columns for a passport number: AES-256-GCM bound to this row, plus the keyed search hash. */
  private passportColumns(id: string, passportNumber: string) {
    return customerPassportColumns(this.crypto, id, passportNumber);
  }

  private plainPassport(row: { id: string; passportNoEnc?: string | null }): string | null {
    if (!row.passportNoEnc) return null;
    try {
      return this.crypto.decrypt(row.passportNoEnc, row.id);
    } catch {
      return null; // a value that cannot be decrypted is reported as absent, never as garbage or an error that leaks
    }
  }

  /**
   * The shape the API returns: no ciphertext, no hash, and the passport number MASKED ("*****4567") unless the caller
   * was explicitly allowed to reveal it. Everything that returns a customer goes through here.
   */
  private present<T extends { id: string; passportNoEnc?: string | null; passportHash?: string | null; telegramChats?: Array<{ chatId: bigint | null }> }>(c: T, reveal = false) {
    // passwordHash / login-security columns belong to the customer portal and must never reach the staff API.
    const { passportNoEnc, passportHash: _hash, passwordHash: _pw, failedLoginAttempts: _fa, lockedUntil: _lu, ...rest } = c as T & { passwordHash?: unknown; failedLoginAttempts?: unknown; lockedUntil?: unknown };
    const plain = this.plainPassport({ id: c.id, passportNoEnc });
    return { ...serializeChats(rest as Omit<T, 'passportNoEnc' | 'passportHash'>), passportNo: plain ? (reveal ? plain : maskPassport(plain)) : null, hasPassport: !!plain };
  }

  /**
   * SEC-09: passport data only reaches the roles that sell (the same rule as passengers). Every other role is told that it
   * is hidden, not that it is missing.
   */
  forRole<T extends object>(customer: T, role?: UserRole): T & { passportHidden?: true } {
    if (!role || hasPermission(role, 'SALES', 'UPDATE')) return customer;
    return { ...customer, passportNo: null, passportExpiry: null, passportHidden: true };
  }

  /**
   * The 409 carries only what the caller needs to link to the existing profile (id, name, phone).
   * It must never include the rest of the record (passport, date of birth, address, notes).
   */
  private duplicatePhone(existing: { id: string; fullName: string; phone?: string }, phone: string) {
    return new ConflictException({
      code: 'DUPLICATE_PHONE',
      message: `A customer with phone number ${phone} already exists (${existing.fullName})`,
      fields: {
        existingCustomerId: existing.id,
        existingCustomer: { id: existing.id, fullName: existing.fullName, phone: existing.phone ?? phone },
      },
    });
  }

  /** Audit snapshots hold the customer's own columns only, never joined relations, whatever the caller loaded. */
  private snapshot(v: unknown): string | null {
    if (!v) return null;
    // The passport number never reaches the audit log: not in clear, not as ciphertext, not as the full search hash.
    // A short keyed digest shows THAT it changed (and lets two entries be compared), never what it is.
    const { telegramChats: _chats, passportNoEnc, passportHash, passportNo: _legacy, passwordHash: _pw, ...columns } = v as Record<string, unknown>;
    return JSON.stringify(
      { ...columns, hasPassport: !!passportNoEnc, passportDigest: typeof passportHash === 'string' ? passportHash.slice(0, 10) : null },
      bigintReplacer,
    );
  }

  private async audit(
    tx: Prisma.TransactionClient,
    ctx: AuditContext | undefined,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        userId: ctx?.userId ?? null,
        action,
        entityType: 'customers',
        entityId,
        before: this.snapshot(before),
        after: this.snapshot(after),
        ipAddress: ctx?.ipAddress ?? null,
      },
    });
  }

  private isUniquePhoneViolation(err: unknown): boolean {
    return (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002' &&
      String((err.meta as any)?.target ?? '').includes('phone')
    );
  }

  /**
   * CUS-01 & CUS-02: Create customer with E.164 phone check.
   * Customer row and audit entry are written in one transaction.
   */
  async create(dto: CreateCustomerDto, audit?: AuditContext) {
    const phone = normalizePhone(dto.phone);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // CUS-02: Prevent duplicate customers by phone number
        const existing = await tx.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);

        const id = randomUUID(); // known up front: the passport ciphertext is bound to the row id
        const customer = await tx.customer.create({
          data: {
            id,
            fullName: dto.fullName,
            phone,
            email: dto.email,
            gender: dto.gender,
            dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
            nationality: dto.nationality,
            ...(dto.passportNo ? this.passportColumns(id, dto.passportNo) : {}),
            passportExpiry: dto.passportExpiry ? new Date(dto.passportExpiry) : null,
            address: dto.address,
            notes: dto.notes,
            createdBy: audit?.userId ?? undefined,
            isActive: true,
          },
          include: { telegramChats: TELEGRAM_SUMMARY },
        });
        await this.audit(tx, audit, 'CREATE', customer.id, null, customer);
        await recordEvent(tx, {
          type: EVENT.CUSTOMER_CREATED,
          aggregateType: 'customers',
          aggregateId: customer.id,
          actorId: audit?.userId ?? null,
          dedupeKey: `customer.created:${customer.id}`,
          payload: { customerId: customer.id, createdBy: audit?.userId ?? null },
        });
        return customer;
      });
      return this.present(created);
    } catch (err) {
      // Concurrent request won the race on the unique index
      if (this.isUniquePhoneViolation(err)) {
        const existing = await this.prisma.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);
      }
      throw err;
    }
  }

  /**
   * Resolves the sort clause from the allowlist. Only constant column names are
   * ever put in the SQL text; `id` is a tiebreaker so pages are stable.
   */
  private buildOrderBy(sort?: string): Prisma.Sql {
    if (!sort) return Prisma.sql`c.created_at DESC, c.id DESC`;
    if (!CUSTOMER_SORT_PATTERN.test(sort)) {
      throw new BadRequestException({
        code: 'INVALID_SORT',
        message: `sort must be one of: ${CUSTOMER_SORT_FIELDS.join(', ')} optionally suffixed with :asc or :desc`,
      });
    }
    const [field, dir = 'asc'] = sort.split(':') as [CustomerSortField, 'asc' | 'desc' | undefined];
    const column = Prisma.raw(SORT_COLUMNS[field]);
    return dir === 'desc' ? Prisma.sql`${column} DESC, c.id DESC` : Prisma.sql`${column} ASC, c.id ASC`;
  }

  /** Date-only `createdTo` means "through the end of that day". */
  private parseRange(createdFrom?: string, createdTo?: string) {
    const from = createdFrom ? new Date(createdFrom) : undefined;
    let to: Date | undefined;
    let toExclusive = false;
    if (createdTo) {
      to = new Date(createdTo);
      if (/^\d{4}-\d{2}-\d{2}$/.test(createdTo)) {
        to.setUTCDate(to.getUTCDate() + 1);
        toExclusive = true;
      }
    }
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'createdFrom must not be after createdTo',
      });
    }
    return { from, to, toExclusive };
  }

  /**
   * CUS-03: Search and list customers.
   *
   * The id page + total are computed with one parameterized SQL statement
   * (Prisma.sql: every value is a bound parameter, sort columns come from an
   * allowlist). The search is a UNION of index-friendly branches so the pg_trgm
   * GIN indexes are used; an OR with a relation subquery would force a seq scan.
   * Rows are then hydrated through Prisma in id order.
   */
  async findAll(query: PaginationQueryDto & CustomerFilterDto, actor?: { id: string; role?: UserRole }) {
    const {
      page = 1,
      pageSize = 25,
      q,
      sort,
      hasTelegram,
      hasUpcomingTravel,
      isActive,
      nationality,
      customerType,
      createdFrom,
      createdTo,
      assignedAgentId,
    } = query;
    const skip = (page - 1) * pageSize;
    if (skip > MAX_OFFSET) {
      throw new BadRequestException({
        code: 'INVALID_PAGINATION',
        message: 'page is too large; narrow your search with filters instead',
      });
    }

    const orderBy = this.buildOrderBy(sort);
    const { from, to, toExclusive } = this.parseRange(createdFrom, createdTo);
    const conds: Prisma.Sql[] = [];

    const term = q?.trim();
    if (term) {
      const like = `%${escapeLike(term)}%`;
      const tgLike = `%${escapeLike(term.replace(/^@/, ''))}%`;
      const fields = [
        Prisma.sql`full_name ILIKE ${like}`,
        Prisma.sql`phone ILIKE ${like}`,
        Prisma.sql`email ILIKE ${like}`,
      ];
      // The passport is stored encrypted, so it cannot be substring-searched: an EXACT number matches through its keyed hash.
      const asPassport = this.crypto.normalize(term);
      if (/^[A-Z0-9]{5,20}$/.test(asPassport) && /\d/.test(asPassport)) fields.push(Prisma.sql`passport_hash = ${this.crypto.index(asPassport, CUSTOMER_PASSPORT_SCOPE)}`);
      // Phones are stored as +251...; let "0911 22-33" and "911" match too.
      const digits = term.replace(/[\s\-()+]/g, '');
      if (/^\d{3,}$/.test(digits)) {
        const local = digits.replace(/^0+/, '');
        if (local.length >= 3 && local !== term) fields.push(Prisma.sql`phone ILIKE ${`%${local}%`}`);
      }
      conds.push(Prisma.sql`c.id IN (
        SELECT id FROM customers WHERE ${Prisma.join(fields, ' OR ')}
        UNION
        SELECT customer_id FROM telegram_chats WHERE username ILIKE ${tgLike} AND customer_id IS NOT NULL
      )`);
    }

    if (hasTelegram === 'true' || hasTelegram === 'false') {
      const exists = Prisma.sql`EXISTS (SELECT 1 FROM telegram_chats t WHERE t.customer_id = c.id AND t.status = 'active')`;
      conds.push(hasTelegram === 'true' ? exists : Prisma.sql`NOT ${exists}`);
    }

    if (hasUpcomingTravel === 'true' || hasUpcomingTravel === 'false') {
      const exists = Prisma.sql`EXISTS (
        SELECT 1 FROM sales s JOIN sale_segments g ON g.sale_id = s.id
        WHERE s.customer_id = c.id AND g.depart_at >= ${new Date()})`;
      conds.push(hasUpcomingTravel === 'true' ? exists : Prisma.sql`NOT ${exists}`);
    }

    if (isActive === 'true' || isActive === 'false') conds.push(Prisma.sql`c.is_active = ${isActive === 'true'}`);

    const nat = nationality?.trim();
    if (nat) conds.push(Prisma.sql`c.nationality ILIKE ${`%${escapeLike(nat)}%`}`);

    // VIP is derived from real sales, not stored: no schema change and it can never drift from the data.
    if (customerType === 'VIP' || customerType === 'REGULAR') {
      const vip = Prisma.sql`(SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id) >= ${vipMinSales()}`;
      conds.push(customerType === 'VIP' ? vip : Prisma.sql`NOT ${vip}`);
    }

    if (assignedAgentId === 'unassigned') conds.push(Prisma.sql`c.assigned_agent_id IS NULL`);
    else if (assignedAgentId === 'me') conds.push(actor ? Prisma.sql`c.assigned_agent_id = ${actor.id}::uuid` : Prisma.sql`FALSE`);
    else if (assignedAgentId) conds.push(Prisma.sql`c.assigned_agent_id = ${assignedAgentId}::uuid`);

    if (from) conds.push(Prisma.sql`c.created_at >= ${from}`);
    if (to) conds.push(toExclusive ? Prisma.sql`c.created_at < ${to}` : Prisma.sql`c.created_at <= ${to}`);

    const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT c.id FROM customers c ${where} ORDER BY ${orderBy} LIMIT ${pageSize} OFFSET ${skip}`,
      ),
      this.prisma.$queryRaw<Array<{ total: number }>>(
        Prisma.sql`SELECT count(*)::int AS total FROM customers c ${where}`,
      ),
    ]);
    const total = Number(countRows[0]?.total ?? 0);
    const ids = idRows.map((r) => r.id);

    // Counted for this page only: Prisma's own _count in an include counts the whole table for every page (PER-01).
    const by = { by: ['customerId' as const], where: { customerId: { in: ids } }, _count: { _all: true as const } };
    const [inquiries, sales, supportCases] = ids.length ? await Promise.all([this.prisma.inquiry.groupBy(by), this.prisma.sale.groupBy(by), this.prisma.supportCase.groupBy(by)]) : [[], [], []];
    const countOf = (groups: Array<{ customerId: string | null; _count: { _all: number } }>, id: string) => groups.find((g) => g.customerId === id)?._count._all ?? 0;

    const found = ids.length
      ? await this.prisma.customer.findMany({
          where: { id: { in: ids } },
          include: {
            telegramChats: TELEGRAM_SUMMARY,
            assignedAgent: AGENT_SUMMARY,
          },
        })
      : [];
    const rows = found.map((r) => ({ ...r, _count: { inquiries: countOf(inquiries, r.id), sales: countOf(sales, r.id), supportCases: countOf(supportCases, r.id) } }));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const data = ids.map((id) => byId.get(id)).filter((r): r is (typeof rows)[number] => !!r);

    const vipAt = vipMinSales();
    // customerType is derived from the sales count (same rule as the customerType filter); the threshold is returned so the UI can explain it.
    return { data: data.map((c) => ({ ...this.forRole(this.present(c), actor?.role), customerType: c._count.sales >= vipAt ? 'VIP' : 'REGULAR' })), total, page, pageSize, vipMinSales: vipAt };
  }

  /**
   * CUS-04 & CUS-05: Customer profile with tabs & link status
   */
  async findOne(id: string, actor?: { role: UserRole }, audit?: AuditContext, revealPassport = false) {
    // Only roles that sell may see the full number (same rule as passengers); everyone else gets 403, never a silent mask.
    if (revealPassport && !(actor && hasPermission(actor.role, 'SALES', 'UPDATE'))) {
      throw new ForbiddenException({ code: 'REVEAL_FORBIDDEN', message: 'Your role cannot view full passport numbers' });
    }
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        telegramChats: {
          select: {
            id: true,
            chatId: true,
            username: true,
            firstName: true,
            status: true,
            linkedAt: true,
          },
        },
        inquiries: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { options: true },
        },
        sales: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: {
            segments: true,
            // Names and type only: date of birth and passport data belong to the passenger endpoints,
            // which mask them and restrict them by role.
            passengers: { select: { id: true, fullName: true, passengerType: true, ticketNumber: true } },
            payments: true,
          },
        },
        supportCases: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { category: true },
        },
        notifications: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        assignedAgent: AGENT_SUMMARY,
      },
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    const linkedChat = customer.telegramChats.find((c) => c.status === 'active' && c.chatId != null);
    const telegramStatus = linkedChat
      ? { isLinked: true, username: linkedChat.username, chatId: linkedChat.chatId!.toString() }
      : { isLinked: false };

    const reveal = revealPassport && !!customer.passportNoEnc;
    if (reveal) {
      // Every disclosure is on record: who, when, from where. Never the number itself.
      await this.prisma.auditLog.create({
        data: { userId: audit?.userId ?? null, action: 'PASSPORT_REVEALED', entityType: 'customers', entityId: id, ipAddress: audit?.ipAddress ?? null },
      });
    }
    return {
      ...this.forRole(this.present(customer, reveal), actor?.role),
      notifications: customer.notifications.map(serializeNotification),
      telegramStatus,
    };
  }

  /**
   * Assigns, reassigns or releases the customer's account agent.
   *  - ADMIN / MANAGER: any active sales agent, support agent or manager, or null to unassign.
   *  - SALES_AGENT / SUPPORT_AGENT: claim an UNASSIGNED customer for themselves (assignedAgentId omitted or their own id),
   *    or release a customer assigned to them (null). They can never take another agent's customer.
   *  - Anyone else: refused (FINANCE_OFFICER cannot even reach this: CUSTOMERS:UPDATE).
   * The claim is a conditional update, so two agents claiming at once cannot both win.
   */
  async assignAgent(id: string, dto: AssignCustomerAgentDto, actor: { id: string; role: UserRole }, audit?: AuditContext) {
    const managerial = isManagerialRole(actor.role);
    const isAgent = actor.role === UserRole.SALES_AGENT || actor.role === UserRole.SUPPORT_AGENT;
    if (!managerial && !isAgent) {
      throw new ForbiddenException({ code: 'ASSIGN_FORBIDDEN', message: 'Your role cannot assign customer agents' });
    }
    // undefined = "assign me"; null = unassign
    const target = dto.assignedAgentId === undefined ? actor.id : dto.assignedAgentId;

    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, select: { id: true, assignedAgentId: true } });
      if (!before) throw new NotFoundException(`Customer with ID ${id} not found`);

      if (!managerial) {
        if (target !== null && target !== actor.id) {
          throw new ForbiddenException({ code: 'ASSIGN_FORBIDDEN', message: 'Agents can only assign customers to themselves; ask a manager to assign someone else' });
        }
        if (target === actor.id && before.assignedAgentId && before.assignedAgentId !== actor.id) {
          throw new ForbiddenException({ code: 'ALREADY_ASSIGNED', message: 'This customer already has an account agent; ask a manager to reassign' });
        }
        if (target === null && before.assignedAgentId !== actor.id) {
          throw new ForbiddenException({ code: 'ASSIGN_FORBIDDEN', message: 'You can only release customers assigned to you' });
        }
      }

      if (target) {
        const agent = await tx.user.findUnique({ where: { id: target }, select: { isActive: true, role: true } });
        if (!agent || !agent.isActive || !(CUSTOMER_AGENT_ROLES as readonly string[]).includes(agent.role)) {
          throw new BadRequestException({ code: 'INVALID_AGENT', message: 'The account agent must be an active sales agent, support agent or manager' });
        }
      }

      if (before.assignedAgentId === target) {
        return tx.customer.findUnique({ where: { id }, select: { id: true, assignedAgent: AGENT_SUMMARY } });
      }

      // Agents: only while the row still holds what we checked (no lost race with another claim).
      const { count } = await tx.customer.updateMany({
        where: managerial ? { id } : { id, assignedAgentId: before.assignedAgentId },
        data: { assignedAgentId: target },
      });
      if (count === 0) {
        throw new ConflictException({ code: 'ALREADY_ASSIGNED', message: "Someone else changed this customer's agent just now; reload and try again" });
      }

      await tx.auditLog.create({
        data: {
          userId: audit?.userId ?? actor.id,
          action: target === null ? 'UNASSIGN_AGENT' : before.assignedAgentId ? 'REASSIGN_AGENT' : 'ASSIGN_AGENT',
          entityType: 'customers',
          entityId: id,
          before: JSON.stringify({ assignedAgentId: before.assignedAgentId }),
          after: JSON.stringify({ assignedAgentId: target }),
          ipAddress: audit?.ipAddress ?? null,
        },
      });
      return tx.customer.findUnique({ where: { id }, select: { id: true, assignedAgent: AGENT_SUMMARY } });
    });
  }

  /**
   * CUS-01: Update customer profile (row + audit entry in one transaction).
   * Only fields that actually change are written. If nothing changes there is no write and no audit
   * entry. Returns the same shape as create / status (customer + Telegram chat summary).
   */
  async update(id: string, dto: UpdateCustomerDto, audit?: AuditContext) {
    const phone = dto.phone ? normalizePhone(dto.phone) : undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = await tx.customer.findUnique({ where: { id }, include: { telegramChats: TELEGRAM_SUMMARY } });
        if (!before) throw new NotFoundException(`Customer with ID ${id} not found`);

        if (phone && phone !== before.phone) {
          const conflict = await tx.customer.findFirst({
            where: { phone, NOT: { id } },
          });
          if (conflict) throw this.duplicatePhone(conflict, phone);
        }

        const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
        const changes: Prisma.CustomerUncheckedUpdateInput = {};
        if (dto.fullName !== undefined && dto.fullName !== before.fullName) changes.fullName = dto.fullName;
        if (phone && phone !== before.phone) changes.phone = phone;
        for (const k of ['email', 'gender', 'nationality', 'address', 'notes'] as const) {
          if (dto[k] !== undefined && dto[k] !== before[k]) changes[k] = dto[k];
        }
        if ('email' in changes && before.passwordHash) {
          if (!dto.email) throw new BadRequestException({ code: 'LOGIN_EMAIL_REQUIRED', message: 'This customer signs in with this email address. Enter a new address instead of removing it' });
          Object.assign(changes, await loginEmailColumns(tx, id, dto.email));
        }
        // Passport: compared by its keyed hash (never by decrypting for a comparison); an empty value clears it.
        if (dto.passportNo !== undefined) {
          if (!dto.passportNo.trim()) {
            if (before.passportNoEnc) Object.assign(changes, { passportNoEnc: null, passportHash: null });
          } else {
            const next = this.passportColumns(id, dto.passportNo);
            if (next.passportHash !== before.passportHash) Object.assign(changes, next);
          }
        }
        if (dto.dateOfBirth && dto.dateOfBirth.slice(0, 10) !== day(before.dateOfBirth)) {
          changes.dateOfBirth = new Date(dto.dateOfBirth);
        }
        if (dto.passportExpiry && dto.passportExpiry.slice(0, 10) !== day(before.passportExpiry)) {
          changes.passportExpiry = new Date(dto.passportExpiry);
        }
        if (dto.isActive !== undefined && dto.isActive !== before.isActive) changes.isActive = dto.isActive;

        if (Object.keys(changes).length === 0) return this.present(before);

        const after = await tx.customer.update({
          where: { id },
          data: changes,
          include: { telegramChats: TELEGRAM_SUMMARY },
        });
        const toggled = 'isActive' in changes;
        await this.audit(tx, audit, toggled ? (after.isActive ? 'REACTIVATE' : 'DEACTIVATE') : 'UPDATE', id, before, after);
        return this.present(after);
      });
    } catch (err) {
      rethrowEmailTaken(err);
      if (phone && this.isUniquePhoneViolation(err)) {
        const existing = await this.prisma.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);
      }
      throw err;
    }
  }

  /**
   * CUS-06: activate / deactivate. History is kept. Idempotent: asking for the status the customer
   * already has returns it unchanged and writes no audit entry. The change and its audit entry
   * (DEACTIVATE / REACTIVATE, with before/after) share one transaction.
   */
  async setStatus(id: string, isActive: boolean, audit?: AuditContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, include: { telegramChats: TELEGRAM_SUMMARY } });
      if (!before) throw new NotFoundException(`Customer with ID ${id} not found`);
      if (before.isActive === isActive) return this.present(before);

      const after = await tx.customer.update({
        where: { id },
        data: { isActive },
        include: { telegramChats: TELEGRAM_SUMMARY },
      });
      await this.audit(tx, audit, isActive ? 'REACTIVATE' : 'DEACTIVATE', id, before, after);
      return this.present(after);
    });
  }

  /**
   * CUS-06: permanent delete. Administrators only, and only when the customer has no sales
   * (sales are financial records and are never deleted). Deactivation is PATCH { isActive: false },
   * which keeps the full history. The delete and its audit entry share one transaction.
   */
  async remove(id: string, userRole: UserRole, audit?: AuditContext) {
    // Defence in depth: PermissionsGuard already restricts DELETE to administrators.
    if (userRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Only administrators can permanently delete customers');
    }
    const hasSales = () =>
      new ConflictException({
        code: 'CUSTOMER_HAS_SALES',
        message: 'This customer has sales records and cannot be deleted. Deactivate the customer instead.',
      });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const customer = await tx.customer.findUnique({ where: { id } });
        if (!customer) throw new NotFoundException(`Customer with ID ${id} not found`);

        if ((await tx.sale.count({ where: { customerId: id } })) > 0) throw hasSales();

        const chats = await tx.telegramChat.findMany({ where: { customerId: id, chatId: { not: null } }, select: { chatId: true } });
        await tx.telegramContact.deleteMany({ where: { chatId: { in: chats.map((c) => c.chatId!) } } }); // or they would be listed as a new contact again
        await tx.telegramRequest.deleteMany({ where: { chatId: { in: chats.map((c) => c.chatId!) } } });
        await tx.telegramChat.deleteMany({ where: { customerId: id } });
        await tx.inquiry.deleteMany({ where: { customerId: id } });
        await tx.supportCase.deleteMany({ where: { customerId: id } });
        await tx.notification.deleteMany({ where: { customerId: id } });
        await tx.incomingMessage.deleteMany({ where: { customerId: id } });
        await tx.customer.delete({ where: { id } });
        await this.audit(tx, audit, 'DELETE', id, customer, null);
        return { message: 'Customer deleted', id };
      });
    } catch (err) {
      // A sale created between the check and the delete trips the foreign key: same answer.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw hasSales();
      throw err;
    }
  }

  /**
   * CUS-07: Merge two duplicate customer records
   */
  async merge(dto: MergeCustomersDto, role: UserRole, audit?: AuditContext) {
    // A merge moves other agents' sales and inquiries, which table 3.8a leaves to managers and administrators.
    if (role !== UserRole.ADMIN && role !== UserRole.MANAGER) {
      throw new ForbiddenException({ code: 'MERGE_FORBIDDEN', message: 'Only a manager or administrator can merge customers' });
    }
    if (dto.targetId === dto.sourceId) {
      throw new BadRequestException('Target and source customers must be different');
    }

    return this.prisma.$transaction(async (tx) => {
      // Both rows locked in a fixed order: two opposite merges at once cannot interleave.
      await tx.$queryRaw`SELECT id FROM customers WHERE id IN (${dto.targetId}::uuid, ${dto.sourceId}::uuid) ORDER BY id FOR UPDATE`;
      const target = await tx.customer.findUnique({ where: { id: dto.targetId } });
      const source = await tx.customer.findUnique({ where: { id: dto.sourceId } });
      if (!target) throw new NotFoundException('Target customer not found');
      if (!source) throw new NotFoundException('Source customer not found');
      if (!target.isActive) throw new ConflictException({ code: 'CUSTOMER_INACTIVE', message: 'The customer to keep is deactivated; activate it first' });

      const where = { customerId: source.id };
      const data = { customerId: target.id };
      const moved = {
        inquiries: (await tx.inquiry.updateMany({ where, data })).count,
        sales: (await tx.sale.updateMany({ where, data })).count,
        supportCases: (await tx.supportCase.updateMany({ where, data })).count,
        conversations: (await tx.conversation.updateMany({ where, data })).count,
        incomingMessages: (await tx.incomingMessage.updateMany({ where, data })).count,
        notifications: (await tx.notification.updateMany({ where, data })).count,
        passengers: (await tx.passenger.updateMany({ where, data })).count,
      };
      await tx.message.updateMany({ where: { senderCustomerId: source.id }, data: { senderCustomerId: target.id } });
      await tx.userNotification.updateMany({ where, data });
      await tx.telegramRegistrationToken.updateMany({ where: { consumedByCustomerId: source.id }, data: { consumedByCustomerId: target.id } });

      // One Telegram account per customer: the kept record's own link wins; unused link codes are dropped.
      await tx.telegramChat.deleteMany({ where: { ...where, chatId: null } });
      const targetLinked = await tx.telegramChat.count({ where: { customerId: target.id, chatId: { not: null } } });
      if (targetLinked) await tx.telegramChat.deleteMany({ where });
      else {
        await tx.telegramChat.deleteMany({ where: { customerId: target.id, chatId: null } });
        await tx.telegramChat.updateMany({ where, data });
      }

      // The duplicate can no longer log in; its portal login moves when the kept record has none.
      await tx.customerRefreshToken.deleteMany({ where });
      const note = `[Merged into ${target.fullName} (${target.id}) on ${new Date().toISOString().slice(0, 10)}]`;
      await tx.customer.update({
        where: { id: source.id },
        data: { isActive: false, passwordHash: null, emailNormalized: null, notes: source.notes ? `${source.notes}\n${note}` : note },
      });
      if (source.passwordHash && !target.passwordHash) {
        await tx.customer.update({
          where: { id: target.id },
          data: { passwordHash: source.passwordHash, emailNormalized: source.emailNormalized, email: target.email ?? source.email, registeredVia: source.registeredVia, registeredAt: source.registeredAt },
        });
      }

      await this.audit(tx, audit, 'CUSTOMER_MERGED', target.id, { mergedFrom: source.id, fullName: source.fullName, phone: source.phone }, { mergedInto: target.id, moved });
      return { message: 'Customers successfully merged', targetId: target.id, moved };
    });
  }

  /**
   * CUS-04: Customer timeline of all activities
   */
  async getTimeline(id: string, query: HistoryQueryDto = new HistoryQueryDto(), role?: UserRole) {
    const customer = await this.findOne(id);
    const limit = query.limit ?? 50;
    const before = query.before ? new Date(query.before) : undefined;
    const older = before ? { lt: before } : undefined;
    // Internal audit data is only for roles allowed to read it (USERS_AUDIT:READ).
    const canSeeAudit = !!role && hasPermission(role, 'USERS_AUDIT', 'READ');

    const [inquiries, sales, supportCases, notifications, incoming, audits] = await Promise.all([
      this.prisma.inquiry.findMany({
        where: { customerId: id, ...(older && { createdAt: older }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, reference: true, status: true, tripType: true, origin: true, destination: true, createdAt: true },
      }),
      this.prisma.sale.findMany({
        where: { customerId: id, ...(older && { createdAt: older }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, reference: true, ticketStatus: true, amountDue: true, currency: true, createdAt: true },
      }),
      this.prisma.supportCase.findMany({
        where: { customerId: id, ...(older && { createdAt: older }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, reference: true, subject: true, status: true, priority: true, createdAt: true },
      }),
      this.prisma.notification.findMany({
        where: { customerId: id, ...(older && { createdAt: older }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, type: true, status: true, body: true, scheduledFor: true, sentAt: true, createdAt: true },
      }),
      this.prisma.incomingMessage.findMany({
        where: { customerId: id, ...(older && { receivedAt: older }) },
        orderBy: { receivedAt: 'desc' },
        take: limit,
        select: { id: true, text: true, receivedAt: true, file: { select: { ...FILE_FIELDS, messageId: true } } },
      }),
      canSeeAudit
        ? this.prisma.auditLog.findMany({
            where: { entityType: 'customers', entityId: id, ...(older && { createdAt: older }) },
            orderBy: { createdAt: 'desc' },
            take: limit,
            select: { id: true, action: true, before: true, after: true, createdAt: true, user: { select: { name: true } } },
          })
        : Promise.resolve([]),
    ]);

    const items: Array<{ type: string; data: Record<string, unknown>; timestamp: Date }> = [
      ...inquiries.map((i) => ({ type: 'INQUIRY', data: i, timestamp: i.createdAt })),
      ...sales.map((s) => ({ type: 'SALE', data: s, timestamp: s.createdAt })),
      ...supportCases.map((c) => ({ type: 'SUPPORT_CASE', data: c, timestamp: c.createdAt })),
      ...notifications.map((n) => ({ type: 'NOTIFICATION', data: n, timestamp: n.createdAt })),
      ...incoming.map(({ file, ...m }) => ({
        type: 'TELEGRAM_INCOMING',
        // A file that is in a chat is opened there, by the people who may see that chat; the others have no other place.
        data: { ...m, ...(file && !file.messageId ? { file: { id: file.id, kind: file.kind, fileName: file.fileName, sizeBytes: file.sizeBytes } } : {}) },
        timestamp: m.receivedAt,
      })),
      ...audits.map((a) => ({
        type: 'AUDIT',
        // Summary only: who/what/when and which fields changed. Never the before/after values.
        data: { id: a.id, action: a.action, actorName: a.user?.name ?? null, changedFields: changedFields(a.before, a.after) },
        timestamp: a.createdAt,
      })),
    ];

    // Static milestones from the profile itself (not sensitive).
    const milestones = [
      { type: 'CUSTOMER_CREATED', data: { id: `created-${id}` }, timestamp: customer.createdAt },
      ...customer.telegramChats
        .filter((c) => c.linkedAt)
        .map((c) => ({
          type: 'TELEGRAM_LINKED',
          data: { id: `tg-${c.id}`, username: c.username },
          timestamp: c.linkedAt as Date,
        })),
    ].filter((m) => !before || m.timestamp < before);
    items.push(...milestones);

    items.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    const page = items.slice(0, limit);
    // More may exist if we cut items off or any source filled its page.
    const sourceFull = [inquiries, sales, supportCases, notifications, incoming, audits].some((r) => r.length >= limit);
    const hasMore = items.length > limit || sourceFull;
    return {
      items: page,
      nextBefore: hasMore && page.length ? page[page.length - 1].timestamp.toISOString() : null,
    };
  }

  /**
   * CUS-05: Telegram conversation for a customer. Inbound messages and outbound
   * notifications, newest first.
   */
  async getTelegramMessages(id: string, query: HistoryQueryDto = new HistoryQueryDto()) {
    await this.findOne(id);
    const limit = query.limit ?? 50;
    const before = query.before ? new Date(query.before) : undefined;

    const [incoming, outgoing] = await Promise.all([
      this.prisma.incomingMessage.findMany({
        where: { customerId: id, ...(before && { receivedAt: { lt: before } }) },
        orderBy: { receivedAt: 'desc' },
        take: limit,
        select: { id: true, text: true, receivedAt: true },
      }),
      this.prisma.notification.findMany({
        where: { customerId: id, chatId: { not: null }, ...(before && { createdAt: { lt: before } }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, type: true, status: true, body: true, sentAt: true, createdAt: true },
      }),
    ]);

    const items = [
      ...incoming.map((m) => ({
        id: m.id,
        direction: 'INBOUND' as const,
        text: m.text,
        status: null as string | null,
        type: null as string | null,
        timestamp: m.receivedAt,
      })),
      ...outgoing.map((n) => ({
        id: n.id,
        direction: 'OUTBOUND' as const,
        text: n.body,
        status: n.status as string | null,
        type: n.type as string | null,
        timestamp: n.createdAt,
      })),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    const page = items.slice(0, limit);
    const hasMore = items.length > limit || incoming.length >= limit || outgoing.length >= limit;
    return {
      items: page,
      nextBefore: hasMore && page.length ? page[page.length - 1].timestamp.toISOString() : null,
    };
  }

  /**
   * Trips for this customer taken from their sale segments: upcoming (soonest first)
   * and past (most recent first).
   */
  async getTravelHistory(id: string) {
    await this.findOne(id);
    const now = new Date();
    const select = {
      id: true,
      airline: true,
      flightNo: true,
      origin: true,
      destination: true,
      departAt: true,
      arriveAt: true,
      travelClass: true,
      sale: { select: { id: true, reference: true, ticketStatus: true, pnr: true } },
    } as const;
    const [upcoming, past] = await Promise.all([
      this.prisma.saleSegment.findMany({
        where: { sale: { customerId: id }, departAt: { gte: now } },
        orderBy: { departAt: 'asc' },
        take: 50,
        select,
      }),
      this.prisma.saleSegment.findMany({
        where: { sale: { customerId: id }, departAt: { lt: now } },
        orderBy: { departAt: 'desc' },
        take: 100,
        select,
      }),
    ]);
    return { upcoming, past };
  }

  /**
   * CUS-05 & TG-02: Generate deep-link one-time code (valid 7 days), and send it to the customer when they already wrote to
   * the bot: `contactId` is the Telegram contact the agent came from, otherwise the one who shared this customer's number.
   */
  async generateTelegramLinkCode(id: string, audit?: AuditContext, contactId?: string) {
    const customer = await this.findOne(id);
    const linkCode = randomBytes(16).toString('hex'); // 128 random bits; valid as a Telegram /start payload
    const linkCodeExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await this.prisma.$transaction(async (tx) => {
      // One live code per customer: issuing a new one revokes earlier unused codes.
      await tx.telegramChat.deleteMany({ where: { customerId: customer.id, status: 'pending', chatId: null } });
      await tx.telegramChat.create({
        data: {
          chatId: null, // set when the customer opens the link and presses Start (TG-02)
          linkCode: hashToken(linkCode), // only the hash is stored, like POST /telegram-chats/link
          linkCodeExpiresAt,
          customerId: customer.id,
          status: 'pending',
        },
      });
      // The code itself is a credential and is never written to the audit log.
      await this.audit(tx, audit, 'LINK_CODE_ISSUED', customer.id, null, null);
    });

    const botUsername = process.env.TELEGRAM_BOT_USERNAME || 'TravelAgencyEtBot';
    const deepLink = `https://t.me/${botUsername}?start=${linkCode}`;

    return {
      linkCode,
      deepLink,
      expiresAt: linkCodeExpiresAt,
      telegram: await this.sendTelegramLink(customer, deepLink, linkCodeExpiresAt, audit, contactId),
    };
  }

  /**
   * The chat is not linked by this: the customer still opens the link and presses Start. Sent directly and not through the
   * message queue, which would store the link. A failure is reported, never thrown: the agent can still copy the link.
   */
  private async sendTelegramLink(customer: { id: string; phone: string; isActive: boolean }, deepLink: string, expiresAt: Date, audit?: AuditContext, contactId?: string): Promise<LinkDelivery> {
    const telegram = this.providers?.enabled(NotificationChannel.TELEGRAM);
    if (!telegram || !customer.isActive) return { status: 'unavailable', name: null };
    let name: string | null = null;
    try {
      const contact = await this.prisma.telegramContact.findFirst({ where: contactId ? { id: contactId } : { phone: customer.phone }, orderBy: { lastSeenAt: 'desc' } });
      const taken = contact && (await this.prisma.telegramChat.findFirst({ where: { telegramUserId: contact.telegramUserId, isVerified: true }, select: { id: true } }));
      if (!contact || taken) return { status: 'no_contact', name };
      name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || (contact.username && `@${contact.username}`) || null;
      await telegram.send({
        deliveryId: randomUUID(),
        channel: NotificationChannel.TELEGRAM,
        address: contact.chatId.toString(),
        format: 'text',
        body: `Your customer profile is ready. To connect this chat and get your trip updates here, open this link and press Start:\n\n${deepLink}\n\nThe link is only for you, works once, and is valid until ${formatDate(expiresAt)}.`,
      });
    } catch {
      return { status: 'failed', name }; // e.g. the person blocked the bot; the error may hold the message, so it is not logged
    }
    await this.prisma.$transaction((tx) => this.audit(tx, audit, 'LINK_CODE_SENT', customer.id, null, { to: name }));
    return { status: 'sent', name };
  }

  /**
   * Unlink Telegram chat(s). Audited as TELEGRAM_UNLINKED (not as a customer DELETE).
   */
  async unlinkTelegram(id: string, audit?: AuditContext) {
    await this.findOne(id);
    const removed = await this.prisma.$transaction(async (tx) => {
      const chats = await tx.telegramChat.findMany({ where: { customerId: id }, select: { chatId: true, username: true, status: true } });
      const { count } = await tx.telegramChat.deleteMany({ where: { customerId: id } });
      const before = { telegramChats: chats.map((c) => ({ ...c, chatId: c.chatId?.toString() ?? null })) };
      if (count > 0) await this.audit(tx, audit, 'TELEGRAM_UNLINKED', id, before, { telegramChats: [] });
      return count;
    });
    return { message: 'Telegram unlinked successfully', removed };
  }
}
