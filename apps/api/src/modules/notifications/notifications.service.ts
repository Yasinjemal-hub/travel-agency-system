import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { NotificationChannel, Prisma, UserNotification, UserNotificationStatus, UserNotificationType, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ListNotificationsQueryDto } from './dto/notification.dto';
import { ESSENTIAL_TYPES, MAX_ATTEMPTS, scrubPersonalData, STUCK_QUEUED_MS, STUCK_SENDING_MS, truncate } from './notification-rules';
import { currentCorrelationId } from '../../common/correlation/correlation';
import { safeErrorMessage } from '../../common/logging/redact';
import { asProviderError } from '../integrations/common/provider-error';
import { decideRetry } from './delivery/delivery-policy';
import { NO_DISPATCH, NOTIFICATION_DISPATCH, NotificationDispatch } from './delivery/notification-dispatch';

export const NOTIFICATION_ADAPTERS = Symbol('NOTIFICATION_ADAPTERS');

/** What an external channel (Telegram bot, e-mail provider...) must implement. It throws on failure. */
export interface NotificationChannelAdapter {
  channel: NotificationChannel;
  /** Provider name for the attempt history (optional). */
  name?: string;
  /** False while the provider is not configured: rows stay queued instead of failing. Absent = enabled. */
  isEnabled?(): boolean;
  send(n: { id: string; userId: string; customerId: string | null; type: UserNotificationType; title: string; message: string; relatedType: string | null; relatedId: string | null }): Promise<{ providerMessageId?: string } | void>;
}

export interface Viewer {
  id: string;
  role: UserRole;
}

export interface PublishInput {
  type: UserNotificationType;
  title: string;
  message: string;
  /** Identifies the business event, e.g. `payment.confirmed:<paymentId>`; reprocessing it never duplicates. */
  eventKey: string;
  userIds?: string[];
  roles?: UserRole[];
  /** The person who caused the event does not need to be told about it. */
  excludeUserIds?: string[];
  customerId?: string | null;
  relatedType?: string;
  relatedId?: string;
  channels?: NotificationChannel[];
  /** Add the external channels each recipient opted into (default true). Staff always get IN_APP. */
  respectPreferences?: boolean;
}

const err = (E: new (b: object) => Error, code: string, message: string) => new E({ code, message });

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_ADAPTERS) private readonly adapters: NotificationChannelAdapter[],
    @Optional() @Inject(NOTIFICATION_DISPATCH) private readonly dispatch: NotificationDispatch = NO_DISPATCH,
  ) {}

  /** True when delivery runs through the queue (Redis configured and reachable at start). */
  get queueMode() {
    return this.dispatch.enabled;
  }

  // ───────────── creation (separate from delivery) ─────────────

  /**
   * Records notifications; never talks to Telegram / e-mail. IN_APP rows are SENT immediately, external rows are
   * PENDING until `processDue` / `retry` hands them to an adapter. Idempotent per (eventKey, user, channel).
   */
  async publish(input: PublishInput, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const eventKey = input.eventKey?.trim();
    const title = truncate(scrubPersonalData(input.title ?? ''), 200);
    const message = truncate(scrubPersonalData(input.message ?? ''), 1000);
    if (!eventKey || eventKey.length > 200) throw err(BadRequestException, 'INVALID_EVENT_KEY', 'eventKey is required (max 200 characters)');
    if (!title || !message) throw err(BadRequestException, 'INVALID_NOTIFICATION', 'title and message are required');

    const wanted = new Set(input.userIds ?? []);
    if (input.roles?.length) {
      const byRole = await tx.user.findMany({ where: { role: { in: input.roles }, isActive: true }, select: { id: true } });
      byRole.forEach((u) => wanted.add(u.id));
    }
    (input.excludeUserIds ?? []).forEach((id) => wanted.delete(id));
    const users = wanted.size ? await tx.user.findMany({ where: { id: { in: [...wanted] }, isActive: true }, select: { id: true } }) : [];
    const channels = [...new Set(input.channels?.length ? input.channels : [NotificationChannel.IN_APP])];

    // A user may switch the in-app copy off for a type (stored as an opt-out row); essential types are never skipped.
    const inAppOff = new Set<string>();
    if (channels.includes(NotificationChannel.IN_APP) && users.length && !ESSENTIAL_TYPES.includes(input.type)) {
      const off = await tx.notificationPreference.findMany({ where: { userId: { in: users.map((u) => u.id) }, type: input.type, channel: NotificationChannel.IN_APP, enabled: false }, select: { userId: true } });
      off.forEach((p) => inAppOff.add(p.userId));
    }

    // Optional external copies: only where the person opted in (and, for Telegram, has linked a chat).
    const userIdList = users.map((u) => u.id);
    const prefs = input.respectPreferences === false || !userIdList.length ? [] : await tx.notificationPreference.findMany({ where: { userId: { in: userIdList }, type: input.type, enabled: true } });
    const linked = prefs.some((p) => p.channel === NotificationChannel.TELEGRAM)
      ? new Set((await tx.staffTelegramLink.findMany({ where: { userId: { in: userIdList }, chatId: { not: null } }, select: { userId: true } })).map((l) => l.userId))
      : new Set<string>();
    const extra = prefs.filter((p) => p.channel === NotificationChannel.EMAIL || (p.channel === NotificationChannel.TELEGRAM && linked.has(p.userId)));

    const now = new Date();
    const correlationId = currentCorrelationId() ?? null;
    const rowFor = (userId: string, channel: NotificationChannel): Prisma.UserNotificationCreateManyInput => ({
      userId,
      correlationId,
      customerId: input.customerId ?? null,
      type: input.type,
      title,
      message,
      channel,
      status: channel === NotificationChannel.IN_APP ? UserNotificationStatus.SENT : UserNotificationStatus.PENDING,
      sentAt: channel === NotificationChannel.IN_APP ? now : null,
      eventKey,
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
    });
    const data: Prisma.UserNotificationCreateManyInput[] = [
      ...users.flatMap((u) => channels.filter((channel) => channel !== NotificationChannel.IN_APP || !inAppOff.has(u.id)).map((channel) => rowFor(u.id, channel))),
      ...extra.map((p) => rowFor(p.userId, p.channel)),
    ];
    if (!data.length) return { created: 0, duplicates: 0, recipients: 0 };
    const { count } = await tx.userNotification.createMany({ data, skipDuplicates: true });
    return { created: count, duplicates: data.length - count, recipients: users.length };
  }

  // ───────────── reading ─────────────

  async list(viewer: Viewer, q: ListNotificationsQueryDto) {
    const isAdmin = viewer.role === UserRole.ADMIN;
    if (q.userId && q.userId !== viewer.id && !isAdmin) {
      throw err(ForbiddenException, 'NOT_YOUR_NOTIFICATIONS', 'You can only read your own notifications');
    }
    const userId = q.userId ?? viewer.id;
    const where: Prisma.UserNotificationWhereInput = {
      userId,
      channel: q.channel ?? NotificationChannel.IN_APP,
      ...(q.type ? { type: q.type } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.unread === true ? { readAt: null } : q.unread === false ? { readAt: { not: null } } : {}),
      ...(q.includeArchived ? {} : { archivedAt: null }),
    };
    const [total, data, unreadCount] = await this.prisma.$transaction([
      this.prisma.userNotification.count({ where }),
      this.prisma.userNotification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.userNotification.count({ where: { userId, channel: NotificationChannel.IN_APP, readAt: null, archivedAt: null } }),
    ]);
    return { data: data.map((n) => this.view(n, isAdmin)), total, unreadCount, page: q.page, pageSize: q.pageSize };
  }

  /** Someone else's notification is indistinguishable from a missing one (404) unless the viewer is an administrator. */
  async get(viewer: Viewer, id: string) {
    const n = await this.prisma.userNotification.findUnique({ where: { id } });
    const isAdmin = viewer.role === UserRole.ADMIN;
    if (!n || (n.userId !== viewer.id && !isAdmin)) throw err(NotFoundException, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    return this.view(n, isAdmin);
  }

  // ───────────── state changes (always on the caller's OWN notifications) ─────────────

  async markRead(viewer: Viewer, id: string) {
    await this.prisma.userNotification.updateMany({ where: { id, userId: viewer.id, readAt: null }, data: { readAt: new Date() } });
    return this.ownOrThrow(viewer, id); // idempotent: an already-read notification keeps its original readAt
  }

  async markAllRead(viewer: Viewer) {
    const { count } = await this.prisma.userNotification.updateMany({
      where: { userId: viewer.id, channel: NotificationChannel.IN_APP, readAt: null, archivedAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }

  /** "Delete" = archive: hidden from the inbox, kept for the record. */
  async archive(viewer: Viewer, id: string) {
    await this.prisma.userNotification.updateMany({ where: { id, userId: viewer.id, archivedAt: null }, data: { archivedAt: new Date() } });
    return this.ownOrThrow(viewer, id);
  }

  // ───────────── external delivery (a worker calls processDue; adapters do the sending) ─────────────

  /**
   * Outbox relay (queue mode). The notification rows ARE the outbox: they were committed together with the business
   * change, so nothing is lost if the process dies before Redis is reached. This moves due rows to QUEUED and
   * submits them; a QUEUED row nobody picked up (Redis restarted, job lost) is submitted again, which is safe
   * because a job is identified by (notification, attempt).
   */
  async enqueueDue(limit = 100, now = new Date()) {
    const channels = this.adapters.filter((a) => a.isEnabled?.() ?? true).map((a) => a.channel);
    if (!this.dispatch.enabled || !channels.length) return { queued: 0, resubmitted: 0 };
    const stale = new Date(now.getTime() - STUCK_QUEUED_MS);
    const due = await this.prisma.userNotification.findMany({
      where: { channel: { in: channels }, OR: [...this.eligible(now, false), { status: UserNotificationStatus.QUEUED, updatedAt: { lt: stale } }] },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, status: true, attempts: true },
    });
    let queued = 0, resubmitted = 0;
    for (const n of due) {
      if (n.status === UserNotificationStatus.QUEUED) {
        resubmitted++;
      } else {
        // Compare-and-set, so two relays never queue the same row (a stale PROCESSING row is taken over here too).
        const c = await this.prisma.userNotification.updateMany({ where: { id: n.id, status: n.status, attempts: n.attempts }, data: { status: UserNotificationStatus.QUEUED, nextAttemptAt: null } });
        if (c.count !== 1) continue;
        queued++;
      }
      try {
        await this.dispatch.enqueue(n.id, n.attempts + 1);
      } catch {
        // The queue is unreachable: put the row back so the next pass tries again; nothing is lost.
        await this.prisma.userNotification.updateMany({ where: { id: n.id, status: UserNotificationStatus.QUEUED }, data: { status: UserNotificationStatus.PENDING } });
        if (n.status !== UserNotificationStatus.QUEUED) queued--;
        break;
      }
    }
    return { queued, resubmitted };
  }

  /** Called by the queue worker for one job. Does nothing if the row was cancelled, already sent or is held by another worker. */
  async deliverQueued(id: string) {
    return this.deliver(id, new Date(), true);
  }

  /**
   * Provider evidence that a message reached the person (a delivery receipt). Only a SENT row can become DELIVERED;
   * "accepted by the provider" is never promoted to "delivered" on its own. Returns whether a row changed.
   */
  async recordDeliveryReceipt(channel: NotificationChannel, providerMessageId: string, at = new Date()) {
    if (!providerMessageId) return false;
    const r = await this.prisma.userNotification.updateMany({
      where: { channel, providerMessageId, status: UserNotificationStatus.SENT },
      data: { status: UserNotificationStatus.DELIVERED, deliveredAt: at },
    });
    return r.count > 0;
  }

  /** Direct (no queue) delivery loop, used when Redis is not configured. */
  async processDue(limit = 50, now = new Date()) {
    const channels = this.adapters.filter((a) => a.isEnabled?.() ?? true).map((a) => a.channel);
    if (!channels.length) return { attempted: 0, sent: 0, failed: 0 };
    const due = await this.prisma.userNotification.findMany({
      where: { channel: { in: channels }, OR: this.eligible(now, false) },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    let attempted = 0, sent = 0, failed = 0;
    for (const { id } of due) {
      const r = await this.deliver(id, now);
      if (!r) continue; // claimed by another worker
      attempted++;
      r.status === UserNotificationStatus.SENT ? sent++ : failed++;
    }
    return { attempted, sent, failed };
  }

  /** Administrators re-queue a permanently failed external notification and try it right away. */
  async retry(id: string) {
    const n = await this.prisma.userNotification.findUnique({ where: { id } });
    if (!n) throw err(NotFoundException, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    if (n.channel === NotificationChannel.IN_APP) throw err(ConflictException, 'NOT_RETRYABLE', 'In-app notifications are not delivered externally');
    if (n.status !== UserNotificationStatus.FAILED) throw err(ConflictException, 'NOT_RETRYABLE', 'Only failed notifications can be retried');
    const reset = await this.prisma.userNotification.updateMany({
      where: { id, status: UserNotificationStatus.FAILED },
      data: { status: UserNotificationStatus.PENDING, attempts: 0, nextAttemptAt: null, lastError: null },
    });
    if (reset.count !== 1) throw err(ConflictException, 'NOT_RETRYABLE', 'Only failed notifications can be retried');
    if (this.dispatch.enabled) await this.enqueueDue(); // queue mode: hand it to the queue (the relay does this every few seconds anyway)
    else if (this.adapters.some((a) => a.channel === n.channel && (a.isEnabled?.() ?? true))) await this.deliver(id);
    return this.view(await this.prisma.userNotification.findUniqueOrThrow({ where: { id } }), true);
  }

  /** Claims one row atomically (two workers never send the same one), sends, and records the outcome. */
  private async deliver(id: string, now = new Date(), fromQueue = false) {
    const row = await this.prisma.userNotification.findUnique({ where: { id } });
    const adapter = row && this.adapters.find((a) => a.channel === row.channel && (a.isEnabled?.() ?? true));
    if (!row || !adapter) return null;

    // An external copy only goes out while the user still has that channel switched on for this type: switching it
    // off after the message was queued withdraws it (CANCELLED, never retried). In-app rows are never touched here.
    if (row.channel !== NotificationChannel.IN_APP) {
      const optedIn = await this.prisma.notificationPreference.findFirst({
        where: { userId: row.userId, type: row.type, channel: row.channel, enabled: true },
        select: { id: true },
      });
      if (!optedIn) {
        await this.prisma.userNotification.updateMany({
          where: { id, status: { in: [UserNotificationStatus.PENDING, UserNotificationStatus.QUEUED, UserNotificationStatus.FAILED] } },
          data: { status: UserNotificationStatus.CANCELLED, failureKind: 'OPT_OUT', nextAttemptAt: null },
        });
        return null;
      }
    }

    const claim = await this.prisma.userNotification.updateMany({
      where: { id, OR: this.eligible(now, fromQueue) },
      data: { status: UserNotificationStatus.PROCESSING, attempts: { increment: 1 } },
    });
    if (claim.count !== 1) return null;
    const attempts = row.attempts + 1;
    const started = Date.now();
    const attempt = (outcome: string, extra: { errorKind?: string; errorCode?: string; providerMessageId?: string } = {}) =>
      this.prisma.deliveryAttempt
        .create({
          data: {
            targetType: 'user_notification',
            targetId: id,
            channel: row.channel,
            provider: adapter.name ?? 'adapter',
            attemptNo: attempts,
            outcome,
            durationMs: Date.now() - started,
            correlationId: row.correlationId,
            ...extra,
          },
        })
        .catch(() => undefined); // the history must never break delivery

    try {
      const sent = await adapter.send({ id: row.id, userId: row.userId, customerId: row.customerId, type: row.type, title: row.title, message: row.message, relatedType: row.relatedType, relatedId: row.relatedId });
      await attempt('SENT', { providerMessageId: (sent && sent.providerMessageId) || undefined });
      return await this.prisma.userNotification.update({
        where: { id },
        data: { status: UserNotificationStatus.SENT, sentAt: new Date(), lastError: null, failureKind: null, nextAttemptAt: null, providerMessageId: (sent && sent.providerMessageId) || null },
      });
    } catch (e: any) {
      // The failure is recorded (scrubbed: provider errors can echo addresses); the row waits for its next attempt,
      // unless the error says retrying cannot help (blocked recipient, bad credentials).
      const pe = asProviderError(e);
      const decision = decideRetry(pe, attempts, MAX_ATTEMPTS, now);
      await attempt(decision.action === 'retry' ? 'RETRY' : 'FAILED', { errorKind: pe.kind, errorCode: pe.code });
      return await this.prisma.userNotification.update({
        where: { id },
        data: {
          status: UserNotificationStatus.FAILED,
          lastError: truncate(scrubPersonalData(safeErrorMessage(pe, 500)), 500),
          failureKind: pe.kind,
          nextAttemptAt: decision.action === 'retry' ? decision.at : null,
        },
      });
    }
  }

  /** `includeQueued`: a queue worker may claim QUEUED rows; the direct loop must not take what the queue owns. */
  private eligible(now: Date, includeQueued: boolean): Prisma.UserNotificationWhereInput[] {
    return [
      ...(includeQueued ? [{ status: UserNotificationStatus.QUEUED }] : []),
      { status: UserNotificationStatus.PENDING, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      { status: UserNotificationStatus.FAILED, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: now } },
      { status: UserNotificationStatus.PROCESSING, updatedAt: { lt: new Date(now.getTime() - STUCK_SENDING_MS) } },
    ];
  }

  // ───────────── helpers ─────────────

  private async ownOrThrow(viewer: Viewer, id: string) {
    const n = await this.prisma.userNotification.findFirst({ where: { id, userId: viewer.id } });
    if (!n) throw err(NotFoundException, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    return this.view(n, viewer.role === UserRole.ADMIN);
  }

  /** Delivery internals (attempts, provider errors) are for administrators; nobody gets customer data, only a reference. */
  private view(n: UserNotification, admin: boolean) {
    return {
      id: n.id,
      userId: n.userId,
      customerId: n.customerId,
      type: n.type,
      title: n.title,
      message: n.message,
      channel: n.channel,
      status: n.status,
      readAt: n.readAt,
      archivedAt: n.archivedAt,
      relatedType: n.relatedType,
      relatedId: n.relatedId,
      createdAt: n.createdAt,
      ...(admin ? { attempts: n.attempts, lastError: n.lastError, nextAttemptAt: n.nextAttemptAt, sentAt: n.sentAt, deliveredAt: n.deliveredAt, eventKey: n.eventKey, providerMessageId: n.providerMessageId } : {}),
    };
  }
}
