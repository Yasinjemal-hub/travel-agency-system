import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { recordEvent } from '../events/record-event';
import { ledgerBalance } from './sale-balance';
import { EVENT } from '../events/event-types';
import { ReferenceService } from '../../common/references/reference.service';
import { LOCKING_TX } from '../../common/utils/tx-options';
import { auditTime } from '../../common/utils/audit-time';
import { CLOSED_SALE_STATUSES } from '../sales/sale-status-machine';
import {
  ChangePaymentStatusDto,
  CreatePaymentDto,
  PaymentFilterDto,
  PaymentListQueryDto,
  PaymentSortField,
  RefundPaymentDto,
} from './dto/payment.dto';
import {
  COUNTED_PAYMENTS_WHERE,
  SaleBalance,
  assertMethodEnabled,
  assertReason,
  computeBalance,
  money,
  normalizeTransactionReference,
  parsePositiveAmount,
  presentBalance,
  validatePaymentTransition,
} from './payment-rules';

export interface PaymentsActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

type Tx = Prisma.TransactionClient;
const D = Prisma.Decimal;

const HISTORY_LIMIT = 500;
/** paidAt may not be later than this far ahead of the server clock (clock skew, not back-dating a future payment). */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });
const conflict = (code: string, message: string, fields?: Record<string, unknown>) =>
  new ConflictException({ code, message, ...(fields ? { fields } : {}) });

const PAYMENT_INCLUDE = {
  sale: { select: { id: true, reference: true, currency: true, salesAgentId: true, customerId: true } },
  receiver: { select: { id: true, name: true } },
  confirmer: { select: { id: true, name: true } },
} satisfies Prisma.PaymentInclude;
type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

interface LockedSale {
  id: string;
  reference: string;
  customerId: string;
  salesAgentId: string | null;
  ticketStatus: TicketStatus;
  amountDue: Prisma.Decimal;
  currency: string;
  version: number;
}
const SALE_SELECT = { id: true, reference: true, customerId: true, salesAgentId: true, ticketStatus: true, amountDue: true, currency: true, version: true } as const;

/** The audit snapshot of a payment: the facts, never anything the client could use to forge one. */
function snapshot(p: {
  paymentReference: string;
  saleId: string;
  amount: Prisma.Decimal;
  currency: string;
  method: string;
  status: PaymentStatus;
  referenceNo: string | null;
  paidAt: Date;
  isRefund: boolean;
  refundOfId: string | null;
}) {
  return {
    paymentReference: p.paymentReference,
    saleId: p.saleId,
    amount: money(p.amount),
    currency: p.currency,
    method: p.method,
    status: p.status,
    transactionReference: p.referenceNo,
    paidAt: p.paidAt,
    isRefund: p.isRefund,
    refundOf: p.refundOfId,
  };
}

function parseJson(v: string | null): Record<string, unknown> | null {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** Start / end of an East Africa (UTC+3) calendar day. */
const eatDayStart = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00.000+03:00`);
const eatDayEnd = (d: string) => new Date(`${d.slice(0, 10)}T23:59:59.999+03:00`);

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
  ) {}

  // ───────────────────────── helpers ─────────────────────────

  /** USR-04: a sales agent works with payments of own sales only. 404 so other sales are not revealed. */
  private assertCanAccess(sale: { id: string; salesAgentId: string | null }, actor: PaymentsActor) {
    if (actor.role === UserRole.SALES_AGENT && sale.salesAgentId !== actor.id) {
      throw new NotFoundException(`Sale with ID ${sale.id} not found`);
    }
  }

  /** Loads the sale with a row lock: every money movement on one sale runs one after another. */
  private async lockSale(tx: Tx, id: string): Promise<LockedSale> {
    await tx.$queryRaw`SELECT id FROM sales WHERE id = ${id}::uuid FOR UPDATE`;
    const sale = await tx.sale.findUnique({ where: { id }, select: SALE_SELECT });
    if (!sale) throw new NotFoundException(`Sale with ID ${id} not found`);
    return sale;
  }

  /**
   * Balance of a sale, always calculated here from the ledger: confirmed money only (see
   * COUNTED_PAYMENTS_WHERE). Nothing the client sends is ever used.
   */
  private balanceOf(db: Tx | PrismaService, sale: { id: string; amountDue: Prisma.Decimal.Value }): Promise<SaleBalance> {
    return ledgerBalance(db, sale);
  }

  private async audit(tx: Tx, actor: PaymentsActor, entityType: 'payments' | 'sales', action: string, entityId: string, before: unknown, after: unknown) {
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

  private assertSalePayable(sale: LockedSale) {
    if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) {
      throw conflict('SALE_NOT_PAYABLE', `Sale ${sale.reference} is ${sale.ticketStatus}; no payment can be recorded or confirmed on it`, {
        status: sale.ticketStatus,
      });
    }
  }

  private duplicateTransaction(reference: string) {
    return conflict('DUPLICATE_TRANSACTION_REFERENCE', `Transaction reference ${reference} has already been recorded`, {
      transactionReference: reference,
    });
  }

  /** The unique index is the real guard; a concurrent duplicate surfaces as P2002 once the transaction fails. */
  private translateUniqueViolation(err: unknown, txRef: string | null): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && txRef) {
      const target = JSON.stringify(err.meta?.target ?? '');
      if (!target.includes('payment_reference')) throw this.duplicateTransaction(txRef);
    }
    throw err;
  }

  private present(p: PaymentRow) {
    return {
      id: p.id,
      paymentReference: p.paymentReference,
      saleId: p.saleId,
      saleReference: p.sale.reference,
      amount: money(p.amount),
      currency: p.currency,
      method: p.method,
      status: p.status,
      isRefund: p.isRefund,
      refundOfId: p.refundOfId,
      transactionReference: p.referenceNo,
      channel: p.channel,
      paidAt: p.paidAt,
      receivedBy: p.receiver,
      confirmedAt: p.confirmedAt,
      confirmedBy: p.confirmer,
      reason: p.statusReason,
      note: p.note,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  /** SAL-03: confirmed payments move the sale along Reserved -> Payment Pending -> Paid, in the same transaction. */
  private async syncSaleStatus(tx: Tx, sale: LockedSale, balance: SaleBalance, payment: { paymentReference: string }, actor: PaymentsActor) {
    let next: TicketStatus | null = null;
    const open = sale.ticketStatus === TicketStatus.RESERVED || sale.ticketStatus === TicketStatus.PAYMENT_PENDING;
    if (open && balance.netPaid.gte(balance.amountDue)) next = TicketStatus.PAID;
    else if (sale.ticketStatus === TicketStatus.RESERVED && balance.netPaid.gt(0)) next = TicketStatus.PAYMENT_PENDING;
    if (!next) return;

    await tx.sale.update({ where: { id: sale.id }, data: { ticketStatus: next, version: { increment: 1 } } });
    await this.audit(
      tx,
      actor,
      'sales',
      'STATUS_CHANGE',
      sale.id,
      { ticketStatus: sale.ticketStatus },
      { ticketStatus: next, reason: `Payment ${payment.paymentReference} confirmed (${money(balance.netPaid)} of ${money(balance.amountDue)} received)` },
    );
  }

  private async reload(db: Tx | PrismaService, id: string): Promise<PaymentRow> {
    const row = await db.payment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!row) throw new NotFoundException(`Payment with ID ${id} not found`);
    return row;
  }

  // ───────────────────────── record ─────────────────────────

  /** POST /sales/:saleId/payments: records a PENDING payment. It is not money until Finance confirms it. */
  async record(saleId: string, dto: CreatePaymentDto, actor: PaymentsActor) {
    const amount = parsePositiveAmount(dto.amount);
    assertMethodEnabled(dto.method);
    const txRef = normalizeTransactionReference(dto.transactionReference);
    const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    if (paidAt.getTime() > Date.now() + FUTURE_TOLERANCE_MS) throw bad('PAID_AT_IN_FUTURE', 'paidAt cannot be in the future');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const sale = await this.lockSale(tx, saleId);
        this.assertCanAccess(sale, actor);
        this.assertSalePayable(sale);

        if (dto.currency && dto.currency !== sale.currency) {
          throw bad('CURRENCY_MISMATCH', `Sale ${sale.reference} is in ${sale.currency}; a ${dto.currency} payment cannot be recorded (no conversion)`, {
            saleCurrency: sale.currency,
            paymentCurrency: dto.currency,
          });
        }

        if (txRef) {
          const dup = await tx.payment.findFirst({
            where: { referenceNo: txRef, status: { notIn: [PaymentStatus.FAILED, PaymentStatus.CANCELLED] } },
            select: { id: true },
          });
          if (dup) throw this.duplicateTransaction(txRef);
        }

        // Pending payments are reserved, so two of them can never add up to more than is owed.
        const balance = await this.balanceOf(tx, sale);
        if (amount.gt(balance.available)) {
          throw conflict(
            'OVERPAYMENT',
            `Payment of ${money(amount)} ${sale.currency} exceeds the ${money(balance.available)} still payable on ${sale.reference}`,
            { amountDue: money(balance.amountDue), outstanding: money(balance.outstanding), pending: money(balance.pending), maxAllowed: money(balance.available) },
          );
        }

        const created = await tx.payment.create({
          data: {
            paymentReference: await this.references.next('PAY', tx),
            saleId,
            amount,
            currency: sale.currency,
            method: dto.method,
            status: PaymentStatus.PENDING,
            channel: dto.channel || null,
            referenceNo: txRef,
            paidAt,
            receivedBy: actor.id,
            note: dto.note || null,
          },
        });
        await this.audit(tx, actor, 'payments', 'RECORD', created.id, null, snapshot(created));
        await recordEvent(tx, {
          type: EVENT.PAYMENT_RECORDED,
          aggregateType: 'payments',
          aggregateId: created.id,
          actorId: actor.id,
          dedupeKey: `payment.recorded:${created.id}`,
          payload: {
            paymentId: created.id,
            paymentReference: created.paymentReference,
            saleId: sale.id,
            saleReference: sale.reference,
            customerId: sale.customerId,
            salesAgentId: sale.salesAgentId,
            receivedBy: created.receivedBy,
            amount: money(created.amount),
            currency: created.currency,
            method: created.method,
          },
        });

        return {
          payment: this.present(await this.reload(tx, created.id)),
          balance: presentBalance(await this.balanceOf(tx, sale), sale.currency),
        };
      }, LOCKING_TX);
    } catch (err) {
      this.translateUniqueViolation(err, txRef);
    }
  }

  // ───────────────────────── status ─────────────────────────

  /** PATCH /payments/:id/status: confirm, fail or cancel a PENDING payment. */
  async changeStatus(id: string, dto: ChangePaymentStatusDto, actor: PaymentsActor) {
    const found = await this.prisma.payment.findUnique({ where: { id }, select: { saleId: true } });
    if (!found) throw new NotFoundException(`Payment with ID ${id} not found`);

    return this.prisma.$transaction(async (tx) => {
      const sale = await this.lockSale(tx, found.saleId);
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.reload(tx, id);
      this.assertCanAccess(sale, actor);

      validatePaymentTransitionTarget(before.status, dto.status, before.paymentReference);
      if (before.status === dto.status) {
        // already there (double click, retry): nothing to write, nothing to audit
        return { payment: this.present(before), balance: presentBalance(await this.balanceOf(tx, sale), sale.currency) };
      }
      assertReason(dto.reason, dto.status);

      const data: Prisma.PaymentUncheckedUpdateInput = { status: dto.status };
      if (dto.status === PaymentStatus.CONFIRMED) {
        this.assertSalePayable(sale);
        // Re-check against confirmed money only: refunds and other confirmations since recording count.
        const balance = await this.balanceOf(tx, sale);
        if (before.amount.gt(balance.outstanding)) {
          throw conflict(
            'OVERPAYMENT',
            `Confirming ${money(before.amount)} ${sale.currency} would exceed the ${money(balance.outstanding)} still outstanding on ${sale.reference}`,
            { amountDue: money(balance.amountDue), outstanding: money(balance.outstanding) },
          );
        }
        data.confirmedAt = new Date();
        data.confirmedBy = actor.id;
      } else {
        data.statusReason = dto.reason!.trim();
      }

      await tx.payment.update({ where: { id }, data });

      const action = { CONFIRMED: 'CONFIRM', FAILED: 'FAIL', CANCELLED: 'CANCEL' }[dto.status as 'CONFIRMED' | 'FAILED' | 'CANCELLED'];
      await this.audit(
        tx,
        actor,
        'payments',
        action,
        id,
        { status: before.status, paymentReference: before.paymentReference, amount: money(before.amount), transactionReference: before.referenceNo },
        { status: dto.status, ...(dto.reason ? { reason: dto.reason.trim() } : {}) },
      );

      const balance = await this.balanceOf(tx, sale);
      if (dto.status === PaymentStatus.CONFIRMED) {
        await this.syncSaleStatus(tx, sale, balance, before, actor);
        await recordEvent(tx, {
          type: EVENT.PAYMENT_CONFIRMED,
          aggregateType: 'payments',
          aggregateId: id,
          actorId: actor.id,
          dedupeKey: `payment.confirmed:${id}`,
          payload: {
            paymentId: id,
            paymentReference: before.paymentReference,
            saleId: sale.id,
            saleReference: sale.reference,
            customerId: sale.customerId,
            salesAgentId: sale.salesAgentId,
            receivedBy: before.receivedBy,
            amount: money(before.amount),
            currency: before.currency,
            method: before.method,
          },
        });
      }

      return { payment: this.present(await this.reload(tx, id)), balance: presentBalance(balance, sale.currency) };
    }, LOCKING_TX);
  }

  // ───────────────────────── refund ─────────────────────────

  /**
   * POST /payments/:id/refund. The original payment is never edited: a refund is a new, negative,
   * CONFIRMED row that points back at it. Once everything the payment brought in is handed back, the
   * original is marked REFUNDED. The ticket status of the sale is NOT changed here: cancelling or
   * refunding the booking is a separate, explicit decision (PATCH /sales/:id/status).
   */
  async refund(id: string, dto: RefundPaymentDto, actor: PaymentsActor) {
    const amount = parsePositiveAmount(dto.amount);
    if (!dto.reason?.trim()) throw bad('REASON_REQUIRED', 'A refund needs a reason');
    if (dto.method) assertMethodEnabled(dto.method);
    const txRef = normalizeTransactionReference(dto.transactionReference);

    const found = await this.prisma.payment.findUnique({ where: { id }, select: { saleId: true } });
    if (!found) throw new NotFoundException(`Payment with ID ${id} not found`);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const sale = await this.lockSale(tx, found.saleId);
        await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
        const original = await this.reload(tx, id);
        this.assertCanAccess(sale, actor);

        if (original.isRefund) throw conflict('PAYMENT_NOT_REFUNDABLE', 'A refund entry cannot itself be refunded');
        if (original.status !== PaymentStatus.CONFIRMED) {
          throw conflict('PAYMENT_NOT_REFUNDABLE', `Only a CONFIRMED payment can be refunded; ${original.paymentReference} is ${original.status}`, {
            status: original.status,
          });
        }

        if (txRef) {
          const dup = await tx.payment.findFirst({
            where: { referenceNo: txRef, status: { notIn: [PaymentStatus.FAILED, PaymentStatus.CANCELLED] } },
            select: { id: true },
          });
          if (dup) throw this.duplicateTransaction(txRef);
        }

        const already = await tx.payment.aggregate({ where: { refundOfId: id, status: PaymentStatus.CONFIRMED }, _sum: { amount: true } });
        const remaining = original.amount.add(already._sum.amount ?? 0); // refund rows are negative
        if (amount.gt(remaining)) {
          throw conflict(
            'REFUND_EXCEEDS_PAYMENT',
            `Refund of ${money(amount)} exceeds the ${money(remaining)} still refundable on ${original.paymentReference}`,
            { paymentAmount: money(original.amount), refundable: money(remaining) },
          );
        }

        const now = new Date();
        const refundRow = await tx.payment.create({
          data: {
            paymentReference: await this.references.next('PAY', tx),
            saleId: original.saleId,
            amount: amount.neg(),
            currency: original.currency,
            method: dto.method ?? original.method,
            status: PaymentStatus.CONFIRMED,
            channel: dto.channel || original.channel,
            referenceNo: txRef,
            paidAt: now,
            receivedBy: actor.id,
            confirmedAt: now,
            confirmedBy: actor.id,
            statusReason: dto.reason.trim(),
            note: dto.note || null,
            isRefund: true,
            refundOfId: original.id,
          },
        });
        await this.audit(tx, actor, 'payments', 'REFUND_RECORD', refundRow.id, null, { ...snapshot(refundRow), reason: dto.reason.trim() });

        const fullyRefunded = amount.eq(remaining);
        if (fullyRefunded) await tx.payment.update({ where: { id }, data: { status: PaymentStatus.REFUNDED } });

        await this.audit(
          tx,
          actor,
          'payments',
          'REFUND',
          id,
          { status: original.status, paymentReference: original.paymentReference, amount: money(original.amount) },
          {
            status: fullyRefunded ? PaymentStatus.REFUNDED : original.status,
            refundReference: refundRow.paymentReference,
            refundAmount: money(amount),
            reason: dto.reason.trim(),
          },
        );

        return {
          refund: this.present(await this.reload(tx, refundRow.id)),
          payment: this.present(await this.reload(tx, id)),
          balance: presentBalance(await this.balanceOf(tx, sale), sale.currency),
        };
      }, LOCKING_TX);
    } catch (err) {
      this.translateUniqueViolation(err, txRef);
    }
  }

  // ───────────────────────── queries ─────────────────────────

  private filterWhere(f: PaymentFilterDto, actor: PaymentsActor): Prisma.PaymentWhereInput[] {
    const and: Prisma.PaymentWhereInput[] = [];
    if (f.status) and.push({ status: f.status });
    if (f.method) and.push({ method: f.method });
    if (f.currency) and.push({ currency: f.currency });
    if (f.isRefund !== undefined) and.push({ isRefund: f.isRefund === 'true' });
    if (f.receivedBy) and.push({ receivedBy: f.receivedBy === 'me' ? actor.id : f.receivedBy });
    if (f.transactionReference) and.push({ referenceNo: f.transactionReference });
    if (f.paidFrom) and.push({ paidAt: { gte: eatDayStart(f.paidFrom) } });
    if (f.paidTo) and.push({ paidAt: { lte: eatDayEnd(f.paidTo) } });
    if (f.minAmount !== undefined) and.push({ amount: { gte: f.minAmount } });
    if (f.maxAmount !== undefined) and.push({ amount: { lte: f.maxAmount } });
    return and;
  }

  /** GET /sales/:saleId/payments: the whole payment history of a sale plus its calculated balance. */
  async listForSale(saleId: string, filter: PaymentFilterDto, actor: PaymentsActor) {
    const sale = await this.prisma.sale.findUnique({ where: { id: saleId }, select: SALE_SELECT });
    if (!sale) throw new NotFoundException(`Sale with ID ${saleId} not found`);
    this.assertCanAccess(sale, actor);

    const rows = await this.prisma.payment.findMany({
      where: { AND: [{ saleId }, ...this.filterWhere(filter, actor)] },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      include: PAYMENT_INCLUDE,
    });
    return {
      sale: { id: sale.id, reference: sale.reference, ticketStatus: sale.ticketStatus },
      balance: presentBalance(await this.balanceOf(this.prisma, sale), sale.currency),
      data: rows.map((r) => this.present(r)),
    };
  }

  /** GET /payments: filter / search / paginate across sales, with the net of what matches per currency. */
  async findAll(query: PaymentListQueryDto, actor: PaymentsActor) {
    const { page = 1, pageSize = 25 } = query;
    const and = this.filterWhere(query, actor);
    if (actor.role === UserRole.SALES_AGENT) and.push({ sale: { salesAgentId: actor.id } });
    if (query.saleId) and.push({ saleId: query.saleId });
    if (query.customerId) and.push({ sale: { customerId: query.customerId } });
    const q = query.q?.trim();
    if (q) {
      and.push({
        OR: [
          { paymentReference: { contains: q, mode: 'insensitive' } },
          { referenceNo: { contains: q, mode: 'insensitive' } },
          { sale: { reference: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    const where: Prisma.PaymentWhereInput = and.length ? { AND: and } : {};
    const [field, dir] = (query.sort ?? 'paidAt:desc').split(':') as [PaymentSortField, 'asc' | 'desc' | undefined];

    const [rows, total, sums] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ [field]: dir ?? 'desc' }, { id: 'asc' }],
        include: PAYMENT_INCLUDE,
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.groupBy({
        by: ['currency'],
        where: { AND: [where, COUNTED_PAYMENTS_WHERE] },
        _sum: { amount: true },
        orderBy: { currency: 'asc' },
      }),
    ]);

    return {
      data: rows.map((r) => this.present(r)),
      total,
      page,
      pageSize,
      // confirmed money only, refunds subtracted; currencies are never mixed
      netByCurrency: sums.map((s) => ({ currency: s.currency, net: money(s._sum.amount ?? 0) })),
    };
  }

  /** GET /payments/:id: the payment, the refunds against it, its sale balance and its audit trail. */
  async findOne(id: string, actor: PaymentsActor) {
    const row = await this.prisma.payment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!row) throw new NotFoundException(`Payment with ID ${id} not found`);
    this.assertCanAccess(row.sale, actor);

    const refunds = await this.prisma.payment.findMany({
      where: { refundOfId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: PAYMENT_INCLUDE,
    });
    const sale = await this.prisma.sale.findUniqueOrThrow({ where: { id: row.saleId }, select: SALE_SELECT });
    const refundIds = refunds.map((r) => r.id);
    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'payments', entityId: { in: [id, ...refundIds] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: HISTORY_LIMIT,
      include: { user: { select: { id: true, name: true } } },
    });

    return {
      ...this.present(row),
      refunds: refunds.map((r) => this.present(r)),
      refundable: row.isRefund || row.status !== PaymentStatus.CONFIRMED ? '0.00' : money(row.amount.add(refunds.reduce((s, r) => s.add(r.amount), new D(0)))),
      balance: presentBalance(await this.balanceOf(this.prisma, sale), sale.currency),
      history: logs.map((l) => ({
        id: l.id,
        action: l.action,
        at: l.createdAt,
        user: l.user,
        entityId: l.entityId,
        before: parseJson(l.before),
        after: parseJson(l.after),
      })),
    };
  }
}

/** PATCH only offers CONFIRMED / FAILED / CANCELLED; a repeat of the current status is a no-op, not an error. */
function validatePaymentTransitionTarget(from: PaymentStatus, to: PaymentStatus, reference: string) {
  if (to === PaymentStatus.REFUNDED) return validatePaymentTransition(from, to, reference); // always throws USE_REFUND_ENDPOINT
  if (from === to) return;
  validatePaymentTransition(from, to, reference);
}
