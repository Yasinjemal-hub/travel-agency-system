import { Injectable, Logger } from '@nestjs/common';
import { InquiryStatus, NotificationChannel, NotificationStatus, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeErrorMessage, shortHash } from '../../../common/logging/redact';
import { structuredLog } from '../../../common/logging/structured-log';
import { withCorrelation } from '../../../common/correlation/correlation';
import { asProviderError, ProviderError } from '../../integrations/common/provider-error';
import { ProviderRegistry } from '../../integrations/common/provider-registry';
import { recordEvent } from '../../events/record-event';
import { EVENT } from '../../events/event-types';
import { CLOSED_SALE_STATUSES } from '../../sales/sale-status-machine';
import { AWAITING_RESPONSE_STATUSES } from '../../inquiries/inquiry-status-machine';
import { ledgerBalance } from '../../payments/sale-balance';
import { renderStoredEmail } from '../../integrations/email/email-templates';
import { portalBaseUrl } from '../../customer-portal/portal-config';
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
  /** One breaker per channel: an e-mail outage must not pause Telegram, and the other way round. */
  private readonly breakers: Record<'TELEGRAM' | 'EMAIL', CircuitBreaker> = { TELEGRAM: new CircuitBreaker(5, 60_000), EMAIL: new CircuitBreaker(5, 60_000) };
  /** Telegram allows about 1 message/second per chat and about 30/second overall. */
  private readonly throttle = new Throttle(1000, 40);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
  ) {}

  /** Sends what is due on every channel that has an enabled provider (Telegram, then e-mail). */
  async processDue(limit = 25, now = new Date()): Promise<CustomerDeliveryResult> {
    const total: CustomerDeliveryResult = { ...EMPTY };
    for (const channel of ['TELEGRAM', 'EMAIL'] as const) {
      const r = await this.processChannel(channel, limit, now);
      for (const k of Object.keys(total) as Array<keyof CustomerDeliveryResult>) total[k] += r[k];
    }
    return total;
  }

  private async processChannel(channel: 'TELEGRAM' | 'EMAIL', limit: number, now: Date): Promise<CustomerDeliveryResult> {
    const provider = this.registry.enabled(channel as NotificationChannel);
    const breaker = this.breakers[channel];
    if (!provider || breaker.isOpen) return { ...EMPTY }; // rows simply wait

    const rows = await this.claim(limit, now, channel);
    const result: CustomerDeliveryResult = { ...EMPTY, claimed: rows.length };

    for (const row of rows) {
      if (breaker.isOpen) {
        await this.release(row.id); // provider went down mid-batch: put the rest back untouched
        continue;
      }
      await withCorrelation(async () => {
        const outcome = await this.deliverOne(row, provider, now, channel);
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

  private async claim(limit: number, now: Date, channel: 'TELEGRAM' | 'EMAIL') {
    const stuckBefore = new Date(now.getTime() - STUCK_CLAIM_MS);
    return this.prisma.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM notifications
        WHERE channel = ${channel}::"NotificationChannel"
          AND ((status = 'QUEUED' AND COALESCE(next_attempt_at, scheduled_for, created_at) <= ${now})
           OR (status = 'SENDING' AND locked_at < ${stuckBefore}))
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
    row: { id: string; attempts: number; correlationId: string | null; channel: NotificationChannel },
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
          channel: row.channel,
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

  private async deliverOne(row: Awaited<ReturnType<CustomerDeliveryService['claim']>>[number], provider: NonNullable<ReturnType<ProviderRegistry['enabled']>>, now: Date, channel: 'TELEGRAM' | 'EMAIL'): Promise<keyof Omit<CustomerDeliveryResult, 'claimed'>> {
    const breaker = this.breakers[channel];
    let address = '';
    const started = Date.now();
    const log = (level: 'log' | 'warn' | 'error', msg: string, f: Record<string, unknown> = {}) =>
      structuredLog(this.log, level, msg, { notificationId: row.id, channel, provider: provider.name, attempt: row.attempts, ...(channel === 'TELEGRAM' ? { chat: shortHash(row.chatId) } : {}), ...f });

    // 1. Is the recipient still reachable? (The customer may have unlinked, blocked the bot, changed or removed their e-mail,
    // or opted out since the message was queued: preferences are checked again at send time.)
    if (channel === 'TELEGRAM') {
      const chat = row.chatId ? await this.prisma.telegramChat.findUnique({ where: { chatId: row.chatId } }) : null;
      if (!chat || !chat.isVerified || !chat.isActive || chat.status !== 'active') {
        await this.finish(row.id, NotificationStatus.SKIPPED, { error: 'CHAT_NOT_ACTIVE', failureKind: 'CHAT_NOT_ACTIVE' });
        await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: 'CHAT_NOT_ACTIVE' });
        log('warn', 'customer message skipped: chat not active');
        return 'skipped';
      }
      address = row.chatId!.toString();
    } else {
      const c = row.customerId ? await this.prisma.customer.findUnique({ where: { id: row.customerId }, select: { email: true, isActive: true, emailOptOut: true } }) : null;
      const reason = !c ? 'CUSTOMER_GONE' : !c.isActive ? 'CUSTOMER_INACTIVE' : c.emailOptOut ? 'EMAIL_OPT_OUT' : !c.email ? 'NO_EMAIL'
        // e-mail test mode, checked again here: the address is read now and may have changed since the row was queued
        : provider.allowsRecipient && !provider.allowsRecipient(c.email) ? 'TEST_MODE_RECIPIENT_BLOCKED'
        : null;
      if (reason) {
        await this.finish(row.id, NotificationStatus.SKIPPED, { error: reason, failureKind: reason });
        await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: reason });
        log('log', 'customer e-mail skipped', { reason });
        return 'skipped';
      }
      address = c!.email!.trim();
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

    // 2c. The inquiry follow-up e-mail is only for an inquiry that is STILL unanswered and not converted: an answer, a sale,
    // a close or a cancel after it was queued cancels it.
    if (row.type === NotificationType.INQUIRY_FOLLOW_UP && row.relatedId) {
      const verdict = await this.inquiryFollowUpStillValid(row.relatedId);
      if (verdict !== 'OK') {
        await this.finish(row.id, NotificationStatus.CANCELLED, { error: verdict, failureKind: verdict });
        await this.attempt(row, provider.name, started, 'SKIPPED', { errorKind: verdict });
        log('log', 'inquiry follow-up cancelled before sending', { reason: verdict });
        return 'skipped';
      }
    }

    // 3. Never send twice.
    //  - Still our claim? A batch that ran longer than STUCK_CLAIM_MS (slow mail server) may have been taken over by another
    //    pass, which then owns the row: this worker must not send it as well.
    //  - Already sent? A worker that sent the message but crashed before recording it leaves a SENT attempt behind; a
    //    takeover then records the row as SENT instead of sending it again.
    const owned = await this.prisma.notification.count({ where: { id: row.id, status: NotificationStatus.SENDING, lockedAt: row.lockedAt ?? undefined } });
    if (!owned) {
      log('warn', 'claim taken over by another worker before sending: not sent by this worker');
      return 'skipped';
    }
    if (await this.prisma.deliveryAttempt.count({ where: { targetType: 'notification', targetId: row.id, outcome: 'SENT' } })) {
      await this.markSent(row.id, channel, undefined);
      log('warn', 'already sent by an earlier attempt: recorded as SENT, not sent again');
      return 'sent';
    }

    // 4. Send (no transaction is open here). Only the provider call is inside this try: a database error AFTER a successful
    // send must never be mistaken for a send failure and queue the message again.
    let sent: Awaited<ReturnType<typeof provider.send>>;
    try {
      let outbound: Parameters<typeof provider.send>[0];
      if (channel === 'TELEGRAM') {
        await this.throttle.acquire(address);
        outbound = { deliveryId: row.id, correlationId: row.correlationId, channel: NotificationChannel.TELEGRAM, address, body: row.body, format: 'text' };
      } else {
        // The template is rendered now, from the stored data; a render problem falls back to the plain text, never loses the message.
        const mail = renderStoredEmail(row.emailTemplate, row.emailData, { subject: row.subject, body: row.body, portalUrl: `${portalBaseUrl()}/portal/login` });
        outbound = { deliveryId: row.id, correlationId: row.correlationId, channel: NotificationChannel.EMAIL, address, title: mail.subject, body: mail.text, html: mail.html, format: 'html' };
      }
      sent = await provider.send(outbound);
    } catch (e) {
      const pe: ProviderError = asProviderError(e);
      breaker.onFailure(pe);
      const decision = decideRetry(pe, row.attempts, MAX_ATTEMPTS_CUSTOMER, now);
      const message = safeErrorMessage(pe, 500);

      if (channel === 'TELEGRAM' && pe.kind === 'RECIPIENT_UNREACHABLE' && row.chatId) {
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

    // 5. The message has left. The attempt is recorded first (it is what a takeover checks), then the row; neither can
    // re-queue it. If the database is unreachable even after retries the row stays SENDING, and the SENT attempt (if it
    // was written) stops a takeover from sending again.
    breaker.onSuccess();
    await this.attempt(row, provider.name, started, 'SENT', { providerMessageId: sent.providerMessageId });
    const recorded = await this.markSent(row.id, channel, sent.providerMessageId);
    if (recorded) log('log', 'customer message sent', { durationMs: Date.now() - started });
    else log('error', 'customer message SENT but the database could not record it (it will not be sent again by this worker)', { durationMs: Date.now() - started });
    return 'sent';
  }

  /** Records a delivered message as SENT, retrying briefly: a lost write must not make the message look unsent. */
  private async markSent(id: string, channel: 'TELEGRAM' | 'EMAIL', providerMessageId: string | undefined): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      try {
        await this.prisma.notification.update({
          where: { id },
          data: {
            status: NotificationStatus.SENT,
            sentAt: new Date(),
            lockedAt: null,
            error: null,
            failureKind: null,
            nextAttemptAt: null,
            telegramMessageId: channel === 'TELEGRAM' && providerMessageId && /^\d+$/.test(providerMessageId) ? BigInt(providerMessageId) : null,
          },
        });
        return true;
      } catch {
        await new Promise((r) => setTimeout(r, 500 * (i + 1)));
      }
    }
    return false;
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

  private async inquiryFollowUpStillValid(inquiryId: string): Promise<'OK' | 'INQUIRY_GONE' | 'ANSWERED' | 'CONVERTED'> {
    const inq = await this.prisma.inquiry.findUnique({ where: { id: inquiryId }, select: { status: true, respondedAt: true, sale: { select: { id: true } } } });
    if (!inq) return 'INQUIRY_GONE';
    if (inq.sale || inq.status === InquiryStatus.CONVERTED_TO_SALE) return 'CONVERTED';
    if (inq.respondedAt || !AWAITING_RESPONSE_STATUSES.includes(inq.status)) return 'ANSWERED';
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
