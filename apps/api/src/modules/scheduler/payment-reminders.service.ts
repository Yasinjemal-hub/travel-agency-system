import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { eatToday } from '../../common/utils/eat-date';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { reminderKey } from '../events/customer-messages.rules';
import { ledgerBalance } from '../payments/sale-balance';
import { money } from '../payments/payment-rules';
import { evaluateReminder, ReminderStopReason, withinSendingWindow } from './payment-reminder-rules';

export interface ReminderRunResult {
  checked: number;
  scheduled: number;
  stopped: number;
  waiting: number;
  /** true when the run did nothing because it is night time in the agency's time zone. */
  outsideWindow: boolean;
}

const BATCH = 200;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Overdue-payment reminders: 1, 4 and 7 days after a sale's due date, at most 3 per sale.
 *
 * Each reminder is ONE database transaction that creates its history row (UNIQUE per sale + sequence) and records
 * a `payment.overdue` event (UNIQUE key). The event then becomes the customer's Telegram message and the staff
 * notifications through the normal pipeline. So running the scheduler twice, or on two servers at once, can never
 * produce a second reminder, and a crash in the middle leaves nothing half-done: safe to retry.
 *
 * Nothing is sent here, and nothing depends on Telegram being reachable.
 */
@Injectable()
export class PaymentRemindersService {
  private readonly log = new Logger(PaymentRemindersService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runDue(now = new Date(), limit = BATCH): Promise<ReminderRunResult> {
    const result: ReminderRunResult = { checked: 0, scheduled: 0, stopped: 0, waiting: 0, outsideWindow: false };
    if (!withinSendingWindow(now)) return { ...result, outsideWindow: true };

    const today = eatToday(now);
    const candidates = await this.candidates(today, limit);
    result.checked = candidates.length;

    for (const id of candidates) {
      try {
        const outcome = await this.evaluateAndSchedule(id, today, now);
        if (outcome === 'scheduled') result.scheduled++;
        else if (outcome === 'stop') result.stopped++;
        else result.waiting++;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          result.waiting++; // another instance scheduled it first: exactly what the unique key is for
          continue;
        }
        structuredLog(this.log, 'error', 'payment reminder evaluation failed', { saleId: id, error: (e as Error).message });
      }
    }
    if (result.scheduled) structuredLog(this.log, 'log', 'payment reminders scheduled', { ...result });
    return result;
  }

  /**
   * Sales that might need a reminder. A pre-filter only (the authoritative decision is made per sale, under a lock,
   * from the real ledger): due date passed, sale not cancelled / refunded, money still owed, fewer than 3 reminders.
   */
  private async candidates(today: string, limit: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT s.id
      FROM sales s
      WHERE s.payment_due_date < ${today}::date
        AND s.ticket_status NOT IN ('CANCELLED', 'REFUNDED')
        AND s.amount_due > COALESCE((
              SELECT SUM(p.amount) FROM payments p
              WHERE p.sale_id = s.id
                AND ((NOT p.is_refund AND p.status IN ('CONFIRMED', 'REFUNDED')) OR (p.is_refund AND p.status = 'CONFIRMED'))
            ), 0)
        AND NOT EXISTS (SELECT 1 FROM payment_reminders r WHERE r.sale_id = s.id AND r.sequence = 3)
      ORDER BY s.payment_due_date, s.id
      LIMIT ${limit}`);
    return rows.map((r) => r.id);
  }

  private async evaluateAndSchedule(saleId: string, today: string, now: Date): Promise<'scheduled' | 'stop' | 'wait'> {
    return this.prisma.$transaction(async (tx) => {
      // The same lock payments take: a payment being confirmed right now is either fully counted or not at all.
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId}::uuid FOR UPDATE`;
      const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { paymentReminders: { orderBy: { sequence: 'asc' } } } });
      if (!sale) return 'stop';

      const balance = await ledgerBalance(tx, sale);
      const last = sale.paymentReminders.at(-1);
      const decision = evaluateReminder({
        dueDate: sale.paymentDueDate ? iso(sale.paymentDueDate) : null,
        today,
        existingCount: sale.paymentReminders.length,
        lastSentOn: last ? eatToday(last.createdAt) : null,
        ticketStatus: sale.ticketStatus,
        outstanding: balance.outstanding.toNumber(),
        pending: balance.pending.toNumber(),
      });

      if (decision.action === 'stop') return 'stop';
      if (decision.action === 'wait') return 'wait';

      const key = reminderKey(sale.id, decision.sequence);
      await tx.paymentReminder.create({
        data: {
          saleId: sale.id,
          sequence: decision.sequence,
          dueDate: sale.paymentDueDate!,
          remindOn: new Date(decision.remindOn),
          outstanding: balance.outstanding,
          currency: sale.currency,
          notificationKey: key,
          createdAt: now, // the run's own clock: "already reminded today" is judged on the same calendar the scheduler uses
        },
      });
      await recordEvent(tx, {
        type: EVENT.PAYMENT_OVERDUE,
        aggregateType: 'sales',
        aggregateId: sale.id,
        actorId: null,
        dedupeKey: `payment.overdue:${sale.id}:${decision.sequence}`,
        payload: {
          saleId: sale.id,
          saleReference: sale.reference,
          customerId: sale.customerId,
          salesAgentId: sale.salesAgentId,
          outstanding: money(balance.outstanding),
          currency: sale.currency,
          dueDate: iso(sale.paymentDueDate!),
          sequence: decision.sequence,
        },
      });
      return 'scheduled';
    });
  }

  /** The reminder history of a sale with the delivery status of each message (for the sale screen). */
  async historyFor(saleId: string) {
    const reminders = await this.prisma.paymentReminder.findMany({ where: { saleId }, orderBy: { sequence: 'asc' } });
    const messages = reminders.length
      ? await this.prisma.notification.findMany({
          where: { idempotencyKey: { in: reminders.map((r) => r.notificationKey) } },
          select: { idempotencyKey: true, status: true, attempts: true, failureKind: true, sentAt: true, nextAttemptAt: true },
        })
      : [];
    const byKey = new Map(messages.map((m) => [m.idempotencyKey, m]));
    return {
      data: reminders.map((r) => {
        const m = byKey.get(r.notificationKey);
        return {
          sequence: r.sequence,
          dueDate: iso(r.dueDate),
          remindOn: iso(r.remindOn),
          outstanding: money(r.outstanding),
          currency: r.currency,
          scheduledAt: r.createdAt,
          status: r.status === 'SKIPPED' ? 'SKIPPED' : (m?.status ?? 'PENDING'),
          skipReason: r.skipReason ?? (m && ['SKIPPED', 'CANCELLED', 'FAILED'].includes(m.status) ? m.failureKind : null),
          delivery: m ? { status: m.status, attempts: m.attempts, sentAt: m.sentAt, nextAttemptAt: m.nextAttemptAt, failureKind: m.failureKind } : null,
        };
      }),
    };
  }
}

export type { ReminderStopReason };
