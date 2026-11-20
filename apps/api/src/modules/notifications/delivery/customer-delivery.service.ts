import { Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, NotificationStatus, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeErrorMessage, shortHash } from '../../../common/logging/redact';
import { structuredLog } from '../../../common/logging/structured-log';
import { withCorrelation } from '../../../common/correlation/correlation';
import { asProviderError, ProviderError } from '../../integrations/common/provider-error';
import { ProviderRegistry } from '../../integrations/common/provider-registry';
import { recordEvent } from '../../events/record-event';
import { EVENT } from '../../events/event-types';
import { CLOSED_SALE_STATUSES } from '../../sales/sale-status-machine';
import { ledgerBalance } from '../../payments/sale-balance';
import { CircuitBreaker, decideRetry, MAX_ATTEMPTS_CUSTOMER, STUCK_CLAIM_MS, Throttle } from './delivery-policy';

export interface CustomerDeliveryResult {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
}

const EMPTY: CustomerDeliveryResult = { claimed: 0, sent: 0, retried: 0, failed: 0, skipped: 0 };

/** How long a reminder is postponed while a payment awaits confirmation. */
const POSTPONE_MS = 6 * 3_600_000;

/**
 * Sends the customer outbound queue (`notifications`) through the registered Telegram provider.
 *
 *  - Claim in a short transaction (FOR UPDATE SKIP LOCKED); the network call happens with NO transaction open.
 *  - Every outcome is recorded: the row status, and one `delivery_attempts` row per attempt.
 *  - Blocked / unreachable recipients are not retried and the chat is marked blocked.
 *  - A message that ends FAILED raises `customer_message.failed` so staff know to use another channel.
 *  - A payment reminder is re-checked right before sending: it never goes out for a settled or cancelled sale.
 */
@Injectable()
export class CustomerDeliveryService {
  private readonly log = new Logger(CustomerDeliveryService.name);
  private readonly breaker = new CircuitBreaker(5, 60_000);
  /** Telegram allows about 1 message/second per chat and about 30/second overall. */
  private readonly throttle = new Throttle(1000, 40);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
  ) {}

  async processDue(limit = 25, now = new Date()): Promise<CustomerDeliveryResult> {
    const provider = this.registry.enabled(NotificationChannel.TELEGRAM);
    if (!provider || this.breaker.isOpen) return { ...EMPTY }; // rows simply wait

    const rows = await this.claim(limit, now);
    const result: CustomerDeliveryResult = { ...EMPTY, claimed: rows.length };

    for (const row of rows) {
      if (this.breaker.isOpen) {
        await this.release(row.id); // provider went down mid-batch: put the rest back untouched
        continue;
      }
      await withCorrelation(async () => {
        const outcome = await this.deliverOne(row, provider, now);
        result[outcome]++;
      }, row.correlationId ?? undefined);
    }
    return result;
  }

  /** Administrators re-queue a dead letter; the worker picks it up on its next pass. */
  async retryFailed(id: string): Promise<boolean> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, status: NotificationStatus.FAILED },
      data: { status: NotificationStatus.QUEUED, attempts: 0, nextAttemptAt: new Date(), error: null, failureKind: null, lockedAt: null },
    });
    return count === 1;
  }

  // ───────────── internals ─────────────

  private async claim(limit: number, now: Date) {
    const stuckBefore = new Date(now.getTime() - STUCK_CLAIM_MS);
    return this.prisma.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM notifications
        WHERE (status = 'QUEUED' AND COALESCE(next_attempt_at, scheduled_for, created_at) <= ${now})
           OR (status = 'SENDING' AND locked_at < ${stuckBefore})
        ORDER BY created_at, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`);
      if (!ids.length) return [];
      const list = ids.map((r) => r.id);
      await tx.notification.updateMany({ where: { id: { in: list } }, data: { status: NotificationStatus.SENDING, lockedAt: now, attempts: { increment: 1 } } });
      return tx.notification.findMany({ where: { id: { in: list } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    });
  }

  /** Puts a claimed-but-unsent row back, undoing the attempt that never happened. */
  private release(id: string) {
    return this.prisma.notification.update({ where: { id }, data: { status: NotificationStatus.QUEUED, lockedAt: null, attempts: { decrement: 1 } } });
  }

  private attempt(
    row: { id: string; attempts: number; correlationId: string | null },
    provider: string,
    started: number,
    outcome: 'SENT' | 'RETRY' | 'FAILED' | 'SKIPPED',
    extra: { errorKind?: string; errorCode?: string; providerMessageId?: string } = {},
  ) {
    return this.prisma.deliveryAttempt
      .create({
        data: {
          targetType: 'notification',
          targetId: row.id,
          channel: NotificationChannel.TELEGRAM,
          provider,
          attemptNo: row.attempts,
          outcome,
          durationMs: Date.now() - started,
          correlationId: row.correlationId,
          ...extra,
        },
      })
      .catch(() => undefined); // the history must never break delivery
  }

  private async deliverOne(row: Awaited<ReturnType<CustomerDeliveryService['claim']>>[number], provider: NonNullable<ReturnType<ProviderRegistry['enabled']>>, now: Date): Promise<keyof Omit<CustomerDeliveryResult, 'claimed'>> {
    const started = Date.now();
    const log = (level: 'log' | 'warn' | 'error', msg: string, f: Record<string, unknown> = {}) =>
      structuredLog(this.log, level, msg, { notificationId: row.id, channel: 'TELEGRAM', provider: provider.name, attempt: row.attempts, chat: shortHash(row.chatId), ...f });

    // 1. Is the recipient still reachable? (The customer may have unlinked or blocked the bot since it was queued.)
    const chat = row.chatId ? await this.prisma.telegramChat.findUnique({ where: { chatId: row.chatId } }) : null;
    if (!chat || !chat.isVerified || !chat.isActive || chat.status !== 'active') {
      await this.finish(row.id, NotificationStatus.SKIPPED, { error: 'CHAT_NOT_ACTIVE', failureKind: 'CHAT_NOT_ACTIVE' });
      await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: 'CHAT_NOT_ACTIVE' });
      log('warn', 'customer message skipped: chat not active');
      return 'skipped';
    }

    // 2. A payment reminder is only ever sent while the sale is still genuinely owed.
    if (row.type === NotificationType.PAYMENT_REMINDER && row.relatedId) {
      const verdict = await this.reminderStillValid(row.relatedId);
      if (verdict === 'POSTPONE') {
        await this.prisma.notification.update({
          where: { id: row.id },
          data: { status: NotificationStatus.QUEUED, lockedAt: null, attempts: { decrement: 1 }, nextAttemptAt: new Date(now.getTime() + POSTPONE_MS) },
        });
        log('log', 'payment reminder postponed: a payment awaits confirmation');
        return 'retried';
      }
      if (verdict !== 'OK') {
        await this.finish(row.id, NotificationStatus.CANCELLED, { error: verdict, failureKind: verdict });
        await this.prisma.paymentReminder
          .updateMany({ where: { notificationKey: row.idempotencyKey ?? '', status: 'SCHEDULED' }, data: { status: 'SKIPPED', skipReason: verdict } })
          .catch(() => undefined);
        await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: verdict });
        log('log', 'payment reminder cancelled before sending', { reason: verdict });
        return 'skipped';
      }
    }

    // 2b. A pre-departure reminder (TG-06 / SAL-08) is only sent for a live sale whose first departure is still the one
    // it was scheduled for and has not passed: a cancelled, refunded or rescheduled trip must never get it.
    if (row.type === NotificationType.PRE_DEPARTURE_REMINDER && row.relatedId) {
      const verdict = await this.departureReminderStillValid(row.relatedId, row.idempotencyKey ?? '', now);
      if (verdict !== 'OK') {
        await this.finish(row.id, NotificationStatus.CANCELLED, { error: verdict, failureKind: verdict });
        await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: verdict });
        log('log', 'departure reminder cancelled before sending', { reason: verdict });
        return 'skipped';
      }
    }

    // 3. Send (no transaction is open here).
    try {
      await this.throttle.acquire(row.chatId!.toString());
      const sent = await provider.send({ deliveryId: row.id, correlationId: row.correlationId, channel: NotificationChannel.TELEGRAM, address: row.chatId!.toString(), body: row.body, format: 'text' });
      this.breaker.onSuccess();
      await this.prisma.notification.update({
        where: { id: row.id },
        data: {
          status: NotificationStatus.SENT,
          sentAt: new Date(),
          lockedAt: null,
          error: null,
          failureKind: null,
          nextAttemptAt: null,
          telegramMessageId: sent.providerMessageId && /^\d+$/.test(sent.providerMessageId) ? BigInt(sent.providerMessageId) : null,
        },
      });
      await this.attempt(row, provider.name, started, 'SENT', { providerMessageId: sent.providerMessageId });
      log('log', 'customer message sent', { durationMs: Date.now() - started });
      return 'sent';
    } catch (e) {
      const pe: ProviderError = asProviderError(e);
      this.breaker.onFailure(pe);
      const decision = decideRetry(pe, row.attempts, MAX_ATTEMPTS_CUSTOMER, now);
      const message = safeErrorMessage(pe, 500);

      if (pe.kind === 'RECIPIENT_UNREACHABLE' && row.chatId) {
        // The customer blocked the bot / deleted the chat: stop trying this chat for every later message too.
        await this.prisma.telegramChat.updateMany({ where: { chatId: row.chatId }, data: { status: 'blocked', isActive: false } });
      }

      if (decision.action === 'retry') {
        await this.prisma.notification.update({
          where: { id: row.id },
          data: { status: NotificationStatus.QUEUED, lockedAt: null, nextAttemptAt: decision.at, error: message, failureKind: pe.kind },
        });
        await this.attempt(row, provider.name, started, 'RETRY', { errorKind: pe.kind, errorCode: pe.code });
        log('warn', 'customer message will be retried', { kind: pe.kind, retryAt: decision.at.toISOString() });
        return 'retried';
      }

      // Dead letter: kept as FAILED for an operator, and the staff member who caused it is told.
      await this.finish(row.id, NotificationStatus.FAILED, { error: message, failureKind: pe.kind });
      await this.attempt(row, provider.name, started, 'FAILED', { errorKind: pe.kind, errorCode: pe.code });
      await recordEvent(this.prisma, {
        type: EVENT.CUSTOMER_MESSAGE_FAILED,
        aggregateType: 'notifications',
        aggregateId: row.id,
        actorId: null,
        dedupeKey: `customer_message.failed:${row.id}`,
        payload: { notificationId: row.id, messageType: row.type, customerId: row.customerId, relatedType: row.relatedType, relatedId: row.relatedId, createdBy: row.createdBy, failureKind: pe.kind },
      }).catch(() => undefined);
      log('error', 'customer message failed permanently', { kind: pe.kind, reason: decision.reason });
      return 'failed';
    }
  }

  private finish(id: string, status: NotificationStatus, data: { error: string; failureKind: string }) {
    return this.prisma.notification.update({ where: { id }, data: { status, lockedAt: null, nextAttemptAt: null, error: data.error, failureKind: data.failureKind } });
  }

  /** OK | POSTPONE (a payment awaits confirmation) | SETTLED | CLOSED_SALE | SALE_GONE */
  /** The key ends in the departure time (ms) the reminder was scheduled for (see departureReminderKey). */
  private async departureReminderStillValid(saleId: string, key: string, now: Date): Promise<'OK' | 'SALE_GONE' | 'CLOSED_SALE' | 'DEPARTURE_CHANGED' | 'DEPARTED'> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      select: { ticketStatus: true, segments: { orderBy: { departAt: 'asc' }, take: 1, select: { departAt: true } } },
    });
    if (!sale) return 'SALE_GONE';
    if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) return 'CLOSED_SALE';
    const first = sale.segments[0]?.departAt;
    if (!first || first.getTime() <= now.getTime()) return 'DEPARTED';
    if (String(first.getTime()) !== key.split(':').pop()) return 'DEPARTURE_CHANGED';
    return 'OK';
  }

  private async reminderStillValid(saleId: string): Promise<'OK' | 'POSTPONE' | 'SETTLED' | 'CLOSED_SALE' | 'SALE_GONE'> {
    const sale = await this.prisma.sale.findUnique({ where: { id: saleId }, select: { id: true, amountDue: true, ticketStatus: true } });
    if (!sale) return 'SALE_GONE';
    if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) return 'CLOSED_SALE';
    const balance = await ledgerBalance(this.prisma, sale);
    if (balance.outstanding.lte(0)) return 'SETTLED';
    if (balance.pending.gt(0)) return 'POSTPONE';
    return 'OK';
  }
}
