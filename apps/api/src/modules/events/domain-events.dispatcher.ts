import { Injectable, Logger } from '@nestjs/common';
import { DomainEventStatus, NotificationStatus, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { withCorrelation } from '../../common/correlation/correlation';
import { structuredLog } from '../../common/logging/structured-log';
import { NotificationsService } from '../notifications/notifications.service';
import { CustomerMessagesService } from '../notifications/orchestrator/customer-messages.service';
import { backoffMs, MAX_ATTEMPTS, STUCK_SENDING_MS, truncate } from '../notifications/notification-rules';
import { ledgerBalance } from '../payments/sale-balance';
import { customerMessagesFor } from './customer-messages.rules';
import { customerEmailsFor } from './customer-emails.rules';
import { notificationsFor } from './event-notifications';
import { EVENT, PaymentPayload, StoredEvent } from './event-types';

export interface DispatchResult {
  claimed: number;
  done: number;
  retried: number;
  failed: number;
}

/** DONE events are kept this long (for support and debugging), then purged. */
export const RETAIN_DONE_DAYS = 30;

/**
 * The notification ORCHESTRATOR: turns recorded domain events into staff notifications (in-app, plus the external
 * copies people opted into) and customer messages (queued for the delivery worker).
 *
 * - Safe to run on several instances at once: rows are claimed with FOR UPDATE SKIP LOCKED.
 * - A crashed worker's claim expires (STUCK_SENDING_MS) and is picked up again.
 * - Each event is processed in ONE transaction: every notification, every queued customer message and the DONE mark
 *   commit together, so a half-processed event is never left behind; and everything it creates is idempotent
 *   (unique keys), so reprocessing never duplicates a message.
 * - A failing event backs off (2, 4, 8, 16 min) and becomes FAILED after MAX_ATTEMPTS, visible for follow-up.
 * - No network call happens here: sending is the delivery worker's job.
 */
@Injectable()
export class DomainEventsDispatcher {
  private readonly log = new Logger(DomainEventsDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly customerMessages: CustomerMessagesService,
  ) {}

  async processDue(limit = 50, now = new Date()): Promise<DispatchResult> {
    const events = await this.claim(limit, now);
    const result: DispatchResult = { claimed: events.length, done: 0, retried: 0, failed: 0 };

    for (const row of events) {
      const event = row as unknown as StoredEvent & { attempts: number };
      // everything derived from this event carries the correlation ID of the request that caused it
      await withCorrelation(async () => {
        try {
          await this.prisma.$transaction(async (tx) => {
            for (const input of notificationsFor(event)) await this.notifications.publish(input, tx);
            for (const draft of customerMessagesFor(event)) await this.customerMessages.enqueue(tx, draft, event.id);
            for (const draft of customerEmailsFor(event)) await this.customerMessages.enqueueEmail(tx, draft);
            if (event.type === EVENT.PAYMENT_CONFIRMED) await this.stopRemindersIfSettled(tx, (event.payload as PaymentPayload).saleId);
            await tx.domainEvent.update({
              where: { id: event.id },
              data: { status: DomainEventStatus.DONE, processedAt: new Date(), lockedAt: null, lastError: null },
            });
          });
          result.done++;
        } catch (err) {
          const final = row.attempts >= MAX_ATTEMPTS;
          const message = truncate(err instanceof Error ? err.message : String(err), 500);
          await this.prisma.domainEvent.update({
            where: { id: row.id },
            data: {
              status: final ? DomainEventStatus.FAILED : DomainEventStatus.PENDING,
              lockedAt: null,
              lastError: message,
              nextAttemptAt: new Date(now.getTime() + backoffMs(row.attempts)),
            },
          });
          if (final) {
            result.failed++;
            structuredLog(this.log, 'error', 'event failed permanently', { eventId: row.id, type: row.type, attempts: row.attempts });
          } else {
            result.retried++;
            structuredLog(this.log, 'warn', 'event will be retried', { eventId: row.id, type: row.type, attempt: row.attempts });
          }
        }
      }, row.correlationId ?? undefined);
    }
    return result;
  }

  /**
   * "Stop reminders immediately after payment confirmation": once a confirmation leaves nothing owed, queued reminders
   * for that sale are cancelled and their history rows are marked skipped. (The delivery worker re-checks too.)
   */
  private async stopRemindersIfSettled(tx: Prisma.TransactionClient, saleId: string) {
    const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { id: true, amountDue: true } });
    if (!sale) return;
    const balance = await ledgerBalance(tx, sale);
    if (balance.outstanding.gt(0)) return;
    await tx.notification.updateMany({
      where: { relatedType: 'sales', relatedId: saleId, type: NotificationType.PAYMENT_REMINDER, status: NotificationStatus.QUEUED },
      data: { status: NotificationStatus.CANCELLED, error: 'SETTLED', failureKind: 'SETTLED' },
    });
    await tx.paymentReminder.updateMany({ where: { saleId, status: 'SCHEDULED' }, data: { status: 'SKIPPED', skipReason: 'SETTLED' } });
  }

  /** Claims due events (and abandoned claims) so no other worker takes them. Increments `attempts`. */
  private async claim(limit: number, now: Date) {
    const stuckBefore = new Date(now.getTime() - STUCK_SENDING_MS);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM domain_events
        WHERE (status = 'PENDING' AND next_attempt_at <= ${now})
           OR (status = 'PROCESSING' AND locked_at < ${stuckBefore})
        ORDER BY created_at, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`);
      if (!rows.length) return [];
      const ids = rows.map((r) => r.id);
      await tx.domainEvent.updateMany({
        where: { id: { in: ids } },
        data: { status: DomainEventStatus.PROCESSING, lockedAt: now, attempts: { increment: 1 } },
      });
      return tx.domainEvent.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    });
  }

  /** Housekeeping: removes DONE events older than the retention period. FAILED ones are kept for follow-up. */
  async purgeDone(now = new Date(), days = RETAIN_DONE_DAYS): Promise<number> {
    const { count } = await this.prisma.domainEvent.deleteMany({
      where: { status: DomainEventStatus.DONE, processedAt: { lt: new Date(now.getTime() - days * 86_400_000) } },
    });
    return count;
  }

  /** Failed events waiting for a person (used by health / ops screens). */
  failedCount() {
    return this.prisma.domainEvent.count({ where: { status: DomainEventStatus.FAILED } });
  }
}
