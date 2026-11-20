import { Injectable, Logger } from '@nestjs/common';
import { DomainEventStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { backoffMs, MAX_ATTEMPTS, STUCK_SENDING_MS, truncate } from '../notifications/notification-rules';
import { notificationsFor } from './event-notifications';
import { StoredEvent } from './event-types';

export interface DispatchResult {
  claimed: number;
  done: number;
  retried: number;
  failed: number;
}

/** DONE events are kept this long (for support and debugging), then purged. */
export const RETAIN_DONE_DAYS = 30;

/**
 * Turns recorded domain events into notifications.
 *
 * - Safe to run on several instances at once: rows are claimed with FOR UPDATE SKIP LOCKED.
 * - A crashed worker's claim expires (STUCK_SENDING_MS) and is picked up again.
 * - Each event is processed in ONE transaction: the notifications and the DONE mark commit together, so a
 *   half-processed event is never left behind; and notifications are idempotent per (eventKey, user, channel),
 *   so reprocessing never duplicates them.
 * - A failing event backs off (2, 4, 8, 16 min) and becomes FAILED after MAX_ATTEMPTS, visible for follow-up.
 */
@Injectable()
export class DomainEventsDispatcher {
  private readonly log = new Logger(DomainEventsDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async processDue(limit = 50, now = new Date()): Promise<DispatchResult> {
    const events = await this.claim(limit, now);
    const result: DispatchResult = { claimed: events.length, done: 0, retried: 0, failed: 0 };

    for (const row of events) {
      const event = row as unknown as StoredEvent & { attempts: number };
      try {
        await this.prisma.$transaction(async (tx) => {
          for (const input of notificationsFor(event)) await this.notifications.publish(input, tx);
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
          this.log.error(`Event ${row.type} (${row.id}) failed permanently after ${row.attempts} attempts: ${message}`);
        } else {
          result.retried++;
          this.log.warn(`Event ${row.type} (${row.id}) will be retried (attempt ${row.attempts}): ${message}`);
        }
      }
    }
    return result;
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

  /** Failed events waiting for a person (used by health / ops screens later). */
  failedCount() {
    return this.prisma.domainEvent.count({ where: { status: DomainEventStatus.FAILED } });
  }
}
