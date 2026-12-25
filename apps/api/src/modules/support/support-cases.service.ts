import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CasePriority, CaseStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { auditTime } from '../../common/utils/audit-time';
import { recordEvent } from '../events/record-event';
import { EVENT, SupportCasePayload } from '../events/event-types';
import { changedFields } from '../customers/customers.service';
import {
  AssignSupportCaseDto,
  ChangeSupportCaseStatusDto,
  CreateSupportCaseDto,
  CreateSupportCaseNoteDto,
  CreateSupportCategoryDto,
  EscalateSupportCaseDto,
  SupportCaseListQueryDto,
  UpdateSupportCaseDto,
  UpdateSupportCategoryDto,
} from './dto/support-case.dto';
import { isClosed, isFinished, minutesBetween, OWNER_REQUIRED_STATUSES, validateCaseTransition } from './support-status-machine';

/** The authenticated user acting on a support case, plus request info for the audit log. */
export interface SupportActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

type Tx = Prisma.TransactionClient;
type CaseRow = Prisma.SupportCaseGetPayload<{}>;

const ENTITY = 'support_cases';
const DEFAULT_CATEGORY = 'General';
const HISTORY_LIMIT = 500;

const eventPayload = (c: CaseRow, previousAssignee?: string | null): SupportCasePayload => ({
  caseId: c.id,
  caseNumber: c.reference,
  customerId: c.customerId,
  subject: c.subject,
  priority: c.priority,
  createdBy: c.createdBy,
  assignedTo: c.assignedTo,
  ...(previousAssignee !== undefined ? { previousAssignee } : {}),
});

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });
const conflict = (code: string, message: string) => new ConflictException({ code, message });

const parseJson = (v: string | null): Record<string, unknown> | null => {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

const LIST_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true } },
  category: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true, role: true } },
  sale: { select: { id: true, reference: true } },
  escalatee: { select: { id: true, name: true, role: true } },
} satisfies Prisma.SupportCaseInclude;

/**
 * SUP-06: statuses whose change is itself a message to the customer (customer-messages.rules), so they stop the first-response
 * clock like a public reply does. IN_PROGRESS is not one: work has started, but the customer has heard nothing.
 */
const RESPONDS_TO_CUSTOMER: readonly CaseStatus[] = [CaseStatus.WAITING_FOR_CUSTOMER, CaseStatus.RESOLVED];

const SORTABLE: Record<string, string> = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  priority: 'priority',
  status: 'status',
  caseNumber: 'reference',
  resolvedAt: 'resolvedAt',
};

/** Marks the case, writes its history and raises the event; used by people and by the scheduler (by = null). */
export async function escalateCase(tx: Tx, c: CaseRow, e: { escalatedTo: string; reason: string; by: SupportActor | null }) {
  const after = await tx.supportCase.update({
    where: { id: c.id },
    data: { escalatedTo: e.escalatedTo, escalatedAt: new Date(), escalatedBy: e.by?.id ?? null, escalationReason: e.reason },
  });
  await tx.auditLog.create({
    data: {
      userId: e.by?.id ?? null,
      action: 'ESCALATE',
      entityType: ENTITY,
      entityId: c.id,
      before: JSON.stringify({ escalatedTo: c.escalatedTo }),
      after: JSON.stringify({ escalatedTo: e.escalatedTo, reason: e.reason, automatic: !e.by }),
      ipAddress: e.by?.ipAddress ?? null,
      createdAt: auditTime(),
    },
  });
  await recordEvent(tx, {
    type: EVENT.SUPPORT_CASE_ESCALATED,
    aggregateType: 'support_cases',
    aggregateId: c.id,
    actorId: e.by?.id ?? null,
    payload: { ...eventPayload(after), escalatedTo: e.escalatedTo, automatic: !e.by },
  });
}

@Injectable()
export class SupportCasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
  ) {}

  // ───────────────────────── access rules ─────────────────────────

  /** Internal notes are visible only to roles that may work cases (Admin, Manager, Support agent). */
  canSeeInternalNotes(role: UserRole): boolean {
    return hasPermission(role, 'SUPPORT', 'UPDATE');
  }

  /** Staff who may own a case: active users whose role can update support cases. */
  isAssignableRole(role: UserRole): boolean {
    return hasPermission(role, 'SUPPORT', 'UPDATE');
  }

  /**
   * Which cases a role can see. Admin / Manager / Finance: all. Support agent: assigned to them or unassigned.
   * Sales agent: the cases they opened. Anyone else: none.
   */
  private scopeWhere(actor: SupportActor): Prisma.SupportCaseWhereInput {
    switch (actor.role) {
      case UserRole.ADMIN:
      case UserRole.MANAGER:
      case UserRole.FINANCE_OFFICER:
        return {};
      case UserRole.SUPPORT_AGENT:
        return { OR: [{ assignedTo: actor.id }, { assignedTo: null }] };
      case UserRole.SALES_AGENT:
        return { createdBy: actor.id };
      default:
        return { id: { in: [] } };
    }
  }

  private canView(row: Pick<CaseRow, 'assignedTo' | 'createdBy'>, actor: SupportActor): boolean {
    switch (actor.role) {
      case UserRole.ADMIN:
      case UserRole.MANAGER:
      case UserRole.FINANCE_OFFICER:
        return true;
      case UserRole.SUPPORT_AGENT:
        return row.assignedTo === null || row.assignedTo === actor.id;
      case UserRole.SALES_AGENT:
        return row.createdBy === actor.id;
      default:
        return false;
    }
  }

  /** A case outside the caller's scope does not exist as far as they are concerned (404, not 403). */
  private assertCanView(row: Pick<CaseRow, 'id' | 'assignedTo' | 'createdBy'>, actor: SupportActor) {
    if (!this.canView(row, actor)) throw new NotFoundException(`Support case with ID ${row.id} not found`);
  }

  private assertOpen(row: CaseRow) {
    if (isClosed(row.status)) {
      throw conflict('CASE_CLOSED', 'This support case is closed; a Manager or Administrator must reopen it first');
    }
  }

  private async assertAssignable(tx: Tx, userId: string) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, isActive: true } });
    if (!user) throw new NotFoundException('Assignee not found');
    if (!user.isActive) throw bad('ASSIGNEE_INACTIVE', `${user.name} is deactivated and cannot be assigned support cases`);
    if (!this.isAssignableRole(user.role)) {
      throw bad('ASSIGNEE_NOT_SUPPORT', `${user.name} (${user.role}) cannot be assigned support cases; choose support staff, a manager or an administrator`);
    }
    return user;
  }

  /** A Support agent may only take unassigned cases or hand their own over to themselves; Admin / Manager may assign anyone. */
  private assertMayAssign(actor: SupportActor, targetId: string, current: string | null) {
    if (actor.role === UserRole.ADMIN || actor.role === UserRole.MANAGER) return;
    if (actor.role === UserRole.SUPPORT_AGENT && targetId === actor.id && (current === null || current === actor.id)) return;
    throw new ForbiddenException({
      code: 'ASSIGN_FORBIDDEN',
      message: 'Support agents can only take unassigned cases for themselves; ask a manager to assign or reassign',
    });
  }

  // ───────────────────────── transaction helpers ─────────────────────────

  /** Loads the case with a row lock, so concurrent changes to the same case run one after another. */
  private async lockCase(tx: Tx, id: string): Promise<CaseRow> {
    await tx.$queryRaw`SELECT id FROM support_cases WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.supportCase.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(`Support case with ID ${id} not found`);
    return row;
  }

  private async audit(tx: Tx, actor: SupportActor, action: string, id: string, before: unknown, after: unknown) {
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType: ENTITY,
        entityId: id,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
        createdAt: auditTime(),
      },
    });
  }

  // ───────────────────────── presentation ─────────────────────────

  private present<T extends CaseRow>(row: T) {
    const { reference, ...rest } = row;
    return {
      ...rest,
      caseNumber: reference,
      /** Time from opening to RESOLVED / CLOSED, in whole minutes; null while the case is unfinished. */
      resolutionTimeMinutes: minutesBetween(row.createdAt, row.resolvedAt),
      firstResponseMinutes: minutesBetween(row.createdAt, row.firstResponseAt),
    };
  }

  // ───────────────────────── queries ─────────────────────────

  async categories() {
    const data = await this.prisma.supportCategory.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    return { data };
  }

  async findAll(query: SupportCaseListQueryDto, actor: SupportActor) {
    const { page = 1, pageSize = 25, status, priority, categoryId, customerId, assignedTo, open } = query;
    const and: Prisma.SupportCaseWhereInput[] = [this.scopeWhere(actor)];

    if (status) and.push({ status });
    if (priority) and.push({ priority });
    if (categoryId) and.push({ categoryId });
    if (customerId) and.push({ customerId });
    if (assignedTo === 'me') and.push({ assignedTo: actor.id });
    else if (assignedTo === 'unassigned') and.push({ assignedTo: null });
    else if (assignedTo) and.push({ assignedTo });
    if (open === 'true') and.push({ status: { notIn: [CaseStatus.RESOLVED, CaseStatus.CLOSED] } });
    if (query.escalated === 'true') and.push({ escalatedAt: { not: null } });
    if (open === 'false') and.push({ status: { in: [CaseStatus.RESOLVED, CaseStatus.CLOSED] } });

    const q = query.q?.trim();
    if (q) {
      and.push({
        OR: [
          { reference: { contains: q, mode: 'insensitive' } }, // search by case number
          { subject: { contains: q, mode: 'insensitive' } },
          { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const [field, dir] = (query.sort ?? 'createdAt:desc').split(':');
    const orderBy = [{ [SORTABLE[field] ?? 'createdAt']: dir === 'asc' ? 'asc' : 'desc' }, { id: 'asc' }] as Prisma.SupportCaseOrderByWithRelationInput[];
    const where: Prisma.SupportCaseWhereInput = { AND: and };

    const [rows, total] = await Promise.all([
      this.prisma.supportCase.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy, include: LIST_INCLUDE }),
      this.prisma.supportCase.count({ where }),
    ]);
    return { data: rows.map((r) => this.present(r)), total, page, pageSize };
  }

  async findOne(id: string, actor: SupportActor) {
    const row = await this.prisma.supportCase.findUnique({
      where: { id },
      include: {
        ...LIST_INCLUDE,
        comments: {
          // Internal notes never reach a role that may not work cases.
          where: this.canSeeInternalNotes(actor.role) ? {} : { isInternal: false },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!row) throw new NotFoundException(`Support case with ID ${id} not found`);
    this.assertCanView(row, actor);
    return this.present(row);
  }

  async history(id: string, actor: SupportActor) {
    const row = await this.prisma.supportCase.findUnique({ where: { id }, select: { id: true, assignedTo: true, createdBy: true } });
    if (!row) throw new NotFoundException(`Support case with ID ${id} not found`);
    this.assertCanView(row, actor);

    const logs = await this.prisma.auditLog.findMany({
      where: {
        entityType: ENTITY,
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

  async create(dto: CreateSupportCaseDto, actor: SupportActor) {
    const id = await this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: dto.customerId }, select: { id: true } });
      if (!customer) throw new NotFoundException(`Customer with ID ${dto.customerId} not found`);

      const category = dto.categoryId
        ? await tx.supportCategory.findUnique({ where: { id: dto.categoryId } })
        : await tx.supportCategory.findUnique({ where: { name: DEFAULT_CATEGORY } });
      if (!category) throw dto.categoryId ? new NotFoundException('Support category not found') : bad('DEFAULT_CATEGORY_MISSING', 'The default support category does not exist');
      if (!category.isActive) throw bad('CATEGORY_INACTIVE', `Support category "${category.name}" is no longer in use`);

      if (dto.saleId) await this.assertSaleOfCustomer(tx, dto.saleId, dto.customerId);

      if (dto.assignedTo) {
        this.assertMayAssign(actor, dto.assignedTo, null);
        await this.assertAssignable(tx, dto.assignedTo);
      }

      const created = await tx.supportCase.create({
        data: {
          reference: await this.references.next('SUP', tx),
          customerId: dto.customerId,
          saleId: dto.saleId ?? null,
          categoryId: category.id,
          priority: dto.priority ?? CasePriority.MEDIUM,
          subject: dto.subject,
          description: dto.description,
          channel: dto.channel ?? 'other',
          status: dto.assignedTo ? CaseStatus.ASSIGNED : CaseStatus.OPEN,
          assignedTo: dto.assignedTo ?? null,
          createdBy: actor.id,
        },
      });
      await this.audit(tx, actor, 'CREATE', created.id, null, {
        caseNumber: created.reference,
        customerId: created.customerId,
        categoryId: created.categoryId,
        priority: created.priority,
        status: created.status,
        assignedTo: created.assignedTo,
        saleId: created.saleId,
        subject: created.subject,
      });
      await recordEvent(tx, { type: EVENT.SUPPORT_CASE_CREATED, aggregateType: 'support_cases', aggregateId: created.id, actorId: actor.id, dedupeKey: `support_case.created:${created.id}`, payload: eventPayload(created) });
      return created.id;
    });
    return this.findOne(id, actor);
  }

  async update(id: string, dto: UpdateSupportCaseDto, actor: SupportActor) {
    if (Object.values(dto).every((v) => v === undefined)) throw bad('NOTHING_TO_UPDATE', 'Send at least one field to change');

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockCase(tx, id);
      this.assertCanView(before, actor);
      this.assertOpen(before);

      const data: Prisma.SupportCaseUncheckedUpdateInput = {};
      if (dto.subject !== undefined) data.subject = dto.subject;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.priority !== undefined) data.priority = dto.priority;
      if (dto.categoryId !== undefined) {
        const category = await tx.supportCategory.findUnique({ where: { id: dto.categoryId } });
        if (!category) throw new NotFoundException('Support category not found');
        if (!category.isActive && category.id !== before.categoryId) throw bad('CATEGORY_INACTIVE', `Support category "${category.name}" is no longer in use`);
        data.categoryId = category.id;
      }
      if (dto.saleId !== undefined) {
        if (dto.saleId !== null) await this.assertSaleOfCustomer(tx, dto.saleId, before.customerId);
        data.saleId = dto.saleId;
      }

      const pick = (r: Record<string, unknown>) => Object.fromEntries(Object.keys(data).map((k) => [k, r[k]]));
      const after = await tx.supportCase.update({ where: { id }, data });
      const b = pick(before as unknown as Record<string, unknown>);
      const a = pick(after as unknown as Record<string, unknown>);
      if (JSON.stringify(b) === JSON.stringify(a)) return; // nothing really changed: no history entry
      await this.audit(tx, actor, 'UPDATE', id, b, a);
    });

    return this.findOne(id, actor);
  }

  async assign(id: string, dto: AssignSupportCaseDto, actor: SupportActor) {
    const targetId = dto.assignedTo ?? actor.id;

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockCase(tx, id);
      this.assertCanView(before, actor);
      this.assertOpen(before);
      this.assertMayAssign(actor, targetId, before.assignedTo);
      await this.assertAssignable(tx, targetId);
      if (before.assignedTo === targetId) return; // already theirs: nothing to log

      const after = await tx.supportCase.update({ where: { id }, data: { assignedTo: targetId, ...(before.status === CaseStatus.OPEN ? { status: CaseStatus.ASSIGNED } : {}) } });
      await this.audit(
        tx,
        actor,
        before.assignedTo ? 'REASSIGN' : 'ASSIGN',
        id,
        { assignedTo: before.assignedTo, ...(after.status !== before.status ? { status: before.status } : {}) },
        { assignedTo: after.assignedTo, ...(after.status !== before.status ? { status: after.status } : {}) },
      );
      // repeatable (a case can be reassigned many times): every occurrence gets its own key
      await recordEvent(tx, { type: EVENT.SUPPORT_CASE_ASSIGNED, aggregateType: 'support_cases', aggregateId: id, actorId: actor.id, payload: eventPayload(after, before.assignedTo) });
    });

    return this.findOne(id, actor);
  }

  /** SUP-05: hand a case to a manager or administrator; it is flagged and the target is notified in the portal. */
  async escalate(id: string, dto: EscalateSupportCaseDto, actor: SupportActor) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockCase(tx, id);
      this.assertCanView(before, actor);
      if (isFinished(before.status)) throw conflict('CASE_FINISHED', 'A resolved or closed case cannot be escalated; reopen it first');
      const target = await tx.user.findUnique({ where: { id: dto.escalatedTo }, select: { name: true, role: true, isActive: true } });
      if (!target) throw new NotFoundException('User not found');
      if (!target.isActive || (target.role !== UserRole.MANAGER && target.role !== UserRole.ADMIN)) {
        throw bad('ESCALATION_TARGET_INVALID', `${target.name} cannot receive escalations; choose an active manager or administrator`);
      }
      await escalateCase(tx, before, { escalatedTo: dto.escalatedTo, reason: dto.reason, by: actor });
    });
    return this.findOne(id, actor);
  }

  /** Who can receive an escalation (staff lists are closed to support agents, so this returns names only). */
  async escalationTargets() {
    const data = await this.prisma.user.findMany({
      where: { isActive: true, role: { in: [UserRole.MANAGER, UserRole.ADMIN] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, role: true },
    });
    return { data };
  }

  // SUP-02: categories, managed by the administrator
  async allCategories() {
    const rows = await this.prisma.supportCategory.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { cases: true } } } });
    return { data: rows.map(({ _count, ...c }) => ({ ...c, cases: _count.cases, isDefault: c.name === DEFAULT_CATEGORY })) };
  }

  async createCategory(dto: CreateSupportCategoryDto, actor: SupportActor) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertCategoryNameFree(tx, dto.name);
      const c = await tx.supportCategory.create({ data: { name: dto.name } });
      await this.auditCategory(tx, actor, 'CREATE', c.id, null, { name: c.name, isActive: c.isActive });
      return c;
    });
  }

  async updateCategory(id: string, dto: UpdateSupportCategoryDto, actor: SupportActor) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.supportCategory.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Support category not found');
      const name = dto.name ?? before.name;
      const isActive = dto.isActive ?? before.isActive;
      if (before.name === DEFAULT_CATEGORY && (name !== before.name || !isActive)) {
        throw conflict('DEFAULT_CATEGORY', `"${DEFAULT_CATEGORY}" is used when no category is chosen, so it cannot be renamed or switched off`);
      }
      if (name === before.name && isActive === before.isActive) return before;
      if (name !== before.name) await this.assertCategoryNameFree(tx, name, id);
      const after = await tx.supportCategory.update({ where: { id }, data: { name, isActive } });
      await this.auditCategory(tx, actor, 'UPDATE', id, { name: before.name, isActive: before.isActive }, { name, isActive });
      return after;
    });
  }

  private async assertCategoryNameFree(tx: Tx, name: string, exceptId?: string) {
    const taken = await tx.supportCategory.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (taken) throw conflict('CATEGORY_EXISTS', `A support category named "${name}" already exists`);
  }

  private auditCategory(tx: Tx, actor: SupportActor, action: string, entityId: string, before: unknown, after: unknown) {
    return tx.auditLog.create({
      data: { userId: actor.id, action, entityType: 'support_categories', entityId, before: before ? JSON.stringify(before) : null, after: JSON.stringify(after), ipAddress: actor.ipAddress ?? null },
    });
  }

  async changeStatus(id: string, dto: ChangeSupportCaseStatusDto, actor: SupportActor) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockCase(tx, id);
      this.assertCanView(before, actor);
      if (before.status === dto.status) return; // no-op

      validateCaseTransition(before.status, dto.status, actor.role);

      if (OWNER_REQUIRED_STATUSES.includes(dto.status) && !before.assignedTo) {
        throw bad('ASSIGNEE_REQUIRED', 'Assign the case first: PATCH /support-cases/:id/assign');
      }

      const now = new Date();
      const data: Prisma.SupportCaseUncheckedUpdateInput = { status: dto.status };
      if (isFinished(dto.status)) {
        if (dto.status === CaseStatus.RESOLVED) {
          if (!dto.resolution) throw bad('RESOLUTION_REQUIRED', 'Describe how the case was resolved (resolution) before marking it RESOLVED');
          data.resolution = dto.resolution;
        } else if (dto.resolution) {
          data.resolution = dto.resolution;
        }
        // RESOLVED -> CLOSED keeps the original resolution time.
        data.resolvedAt = isFinished(before.status) ? before.resolvedAt : now;
      } else {
        // Reopened: the resolution clock restarts; the old resolution stays in the history.
        data.resolvedAt = null;
        data.resolution = null;
      }
      if (!before.firstResponseAt && RESPONDS_TO_CUSTOMER.includes(dto.status)) {
        data.firstResponseAt = now;
      }

      const after = await tx.supportCase.update({ where: { id }, data });
      await this.audit(
        tx,
        actor,
        'STATUS_CHANGE',
        id,
        { status: before.status, resolvedAt: before.resolvedAt },
        {
          status: after.status,
          resolvedAt: after.resolvedAt,
          ...(dto.reason ? { reason: dto.reason } : {}),
          ...(after.resolution && isFinished(after.status) ? { resolution: after.resolution } : {}),
          ...(before.resolution && !isFinished(after.status) ? { reopenedFromResolution: before.resolution } : {}),
        },
      );
      // only a real resolution is announced (closing a duplicate straight from OPEN is not); a reopened case can be resolved again
      if (after.status === CaseStatus.RESOLVED) {
        await recordEvent(tx, { type: EVENT.SUPPORT_CASE_RESOLVED, aggregateType: 'support_cases', aggregateId: id, actorId: actor.id, payload: eventPayload(after) });
      } else {
        await recordEvent(tx, {
          type: EVENT.SUPPORT_CASE_STATUS_CHANGED,
          aggregateType: 'support_cases',
          aggregateId: id,
          actorId: actor.id,
          payload: {
            ...eventPayload(after),
            previousStatus: before.status,
            newStatus: after.status,
            reason: dto.reason ?? null,
            resolution: after.resolution ?? null,
          },
        });
      }
    });

    return this.findOne(id, actor);
  }

  async addNote(id: string, dto: CreateSupportCaseNoteDto, actor: SupportActor) {
    const isInternal = dto.isInternal ?? true;
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockCase(tx, id);
      this.assertCanView(row, actor);
      this.assertOpen(row);

      const note = await tx.caseComment.create({
        // Staff-authored text is never pushed to the customer from here: sentViaTelegram stays false.
        data: { caseId: id, body: dto.body, isInternal, createdBy: actor.id },
      });
      if (!isInternal && !row.firstResponseAt) {
        await tx.supportCase.update({ where: { id }, data: { firstResponseAt: note.createdAt } });
      }
      await this.audit(tx, actor, isInternal ? 'NOTE_ADDED' : 'RESPONSE_ADDED', id, null, { commentId: note.id, isInternal });

      if (!isInternal) {
        await recordEvent(tx, {
          type: EVENT.SUPPORT_CASE_RESPONSE_ADDED,
          aggregateType: 'support_cases',
          aggregateId: id,
          actorId: actor.id,
          dedupeKey: `support_case.response:${note.id}`,
          payload: {
            ...eventPayload(row),
            commentId: note.id,
            response: note.body,
            authorId: actor.id,
            isCustomerReply: false,
          },
        });
      }

      return note;
    });
  }

  // ───────────────────────── helpers ─────────────────────────

  private async assertSaleOfCustomer(tx: Tx, saleId: string, customerId: string) {
    const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { id: true, customerId: true } });
    if (!sale) throw new NotFoundException(`Sale with ID ${saleId} not found`);
    if (sale.customerId !== customerId) throw bad('SALE_CUSTOMER_MISMATCH', 'The sale belongs to a different customer');
  }
}
