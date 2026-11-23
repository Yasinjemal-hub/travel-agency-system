import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { eatToday } from '../../common/utils/eat-date';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { ledgerBalance } from '../payments/sale-balance';
import { money } from '../payments/payment-rules';
import { CLOSED_SALE_STATUSES } from '../sales/sale-status-machine';
import { isWithinWorkingHours } from './working-hours';
import { UPCOMING_PAYMENT_OFFSET_DAYS } from './scheduler.constants';

export interface UpcomingReminderResult {
  checked: number;
  scheduled: number;
  skipped: number;
  waiting: number;
  outsideWindow: boolean;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDaysIso = (dateStr: string, days: number): string => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * PHASE 4.6 — Upcoming Payment Reminders Service
 *
 * Reminds customers and notifies sales agents / accountants ahead of payment due dates
 * (default: 2 days before paymentDueDate).
 *
 *  - Calculates outstanding balance using confirmed financial records (ledgerBalance).
 *  - Does NOT send reminders for fully paid, refunded, or cancelled sales.
 *  - Pauses if a customer payment is currently recorded and awaiting confirmation.
 *  - Respects working hours window (08:00 - 18:00 EAT) to prevent sending messages at night.
 *  - Idempotent: Deduplication key ensures each upcoming reminder is recorded at most once per sale.
 */
@Injectable()
export class UpcomingPaymentRemindersService {
  private readonly log = new Logger(UpcomingPaymentRemindersService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runDue(now = new Date(), limit = 200): Promise<UpcomingReminderResult> {
    const result: UpcomingReminderResult = { checked: 0, scheduled: 0, skipped: 0, waiting: 0, outsideWindow: false };

    // Respect working hours (08:00 - 18:00 EAT)
    if (!isWithinWorkingHours(now)) {
      return { ...result, outsideWindow: true };
    }

    const today = eatToday(now);
    // Candidates are sales due within the upcoming window (e.g. today through today + 2 days)
    const horizon = addDaysIso(today, Math.abs(UPCOMING_PAYMENT_OFFSET_DAYS));

    const candidates = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT s.id
      FROM sales s
      WHERE s.payment_due_date >= ${today}::date
        AND s.payment_due_date <= ${horizon}::date
        AND s.ticket_status NOT IN ('CANCELLED', 'REFUNDED')
        AND s.amount_due > COALESCE((
              SELECT SUM(p.amount) FROM payments p
              WHERE p.sale_id = s.id
                AND ((NOT p.is_refund AND p.status IN ('CONFIRMED', 'REFUNDED')) OR (p.is_refund AND p.status = 'CONFIRMED'))
            ), 0)
      ORDER BY s.payment_due_date, s.id
      LIMIT ${limit}`);

    result.checked = candidates.length;

    for (const c of candidates) {
      try {
        const outcome = await this.evaluateAndSchedule(c.id, today, now);
        if (outcome === 'scheduled') result.scheduled++;
        else if (outcome === 'skipped') result.skipped++;
        else result.waiting++;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          result.waiting++;
          continue;
        }
        structuredLog(this.log, 'error', 'upcoming payment reminder evaluation failed', { saleId: c.id, error: (e as Error).message });
      }
    }

    if (result.scheduled) {
      structuredLog(this.log, 'log', 'upcoming payment reminders scheduled', { scheduled: result.scheduled });
    }
    return result;
  }

  private async evaluateAndSchedule(saleId: string, today: string, now: Date): Promise<'scheduled' | 'skipped' | 'waiting'> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId}::uuid FOR UPDATE`;
      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: { customer: { select: { id: true, email: true, fullName: true } } },
      });
      if (!sale || !sale.paymentDueDate) return 'skipped';
      if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) return 'skipped';

      const balance = await ledgerBalance(tx, sale);
      // Already fully settled: no reminder
      if (balance.outstanding.lte(0)) return 'skipped';
      // Payment recorded and awaiting finance confirmation: wait
      if (balance.pending.gt(0)) return 'waiting';

      const dueDateStr = iso(sale.paymentDueDate);
      const dedupeKey = `payment.reminder_upcoming:${sale.id}:${dueDateStr}`;

      const exists = await tx.domainEvent.count({ where: { dedupeKey } });
      if (exists) return 'skipped';

      await recordEvent(tx, {
        type: EVENT.PAYMENT_REMINDER_UPCOMING,
        aggregateType: 'sales',
        aggregateId: sale.id,
        actorId: null,
        dedupeKey,
        payload: {
          saleId: sale.id,
          saleReference: sale.reference,
          customerId: sale.customerId,
          salesAgentId: sale.salesAgentId,
          outstanding: money(balance.outstanding),
          currency: sale.currency,
          dueDate: dueDateStr,
          sequence: 0,
          isUpcoming: true,
        },
      });

      return 'scheduled';
    });
  }
}
