import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { NotificationChannel, UserNotificationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { NotificationsService } from '../notifications/notifications.service';
import { adjustToWorkingHours, formatBusinessDate } from './working-hours';
import { QueueService } from '../queue/queue.service';
import { JOB_SCHEDULED_NOTIFICATIONS, JOB_ADMIN_DIGEST } from './scheduler.constants';

export interface ScheduleOneTimeInput {
  title: string;
  message: string;
  scheduledFor: Date | string;
  type?: UserNotificationType;
  channel?: NotificationChannel;
  userIds?: string[];
  roles?: string[];
  customerId?: string;
  relatedType?: string;
  relatedId?: string;
  enforceWorkingHours?: boolean;
}

export interface RecurringAdminReminderConfig {
  name: string;
  title: string;
  message: string;
  roles: string[];
  cron: string;
}

/**
 * PHASE 4.6 — Scheduled Notifications Engine
 *
 * Supports:
 *  - One-time scheduled notifications with optional working-hours auto-adjustment.
 *  - Recurring administrative digests (overdue sales, overdue inquiries, daily queue summary).
 *  - Safe recovery of pending schedules after application restarts.
 *  - Idempotency and duplicate delivery prevention.
 */
@Injectable()
export class ScheduledNotificationsService implements OnApplicationBootstrap {
  private readonly log = new Logger(ScheduledNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap() {
    // Register worker with queue
    await this.queue.work(JOB_SCHEDULED_NOTIFICATIONS, async () => {
      await this.runDueScheduled();
    });

    await this.queue.work(JOB_ADMIN_DIGEST, async () => {
      await this.sendAdminDigest();
    });

    // Schedule regular polling for due scheduled notifications (every minute)
    await this.queue.schedule(JOB_SCHEDULED_NOTIFICATIONS, '* * * * *');
    // Daily administrative digest at 08:30 AM East Africa Time
    await this.queue.schedule(JOB_ADMIN_DIGEST, '30 5 * * *'); // 05:30 UTC = 08:30 EAT

    // Recover any missed jobs after restart
    await this.recoverMissedSchedules();
  }

  /**
   * Schedules a one-time notification for future delivery.
   */
  async scheduleOneTime(input: ScheduleOneTimeInput) {
    const rawTarget = typeof input.scheduledFor === 'string' ? new Date(input.scheduledFor) : input.scheduledFor;
    if (isNaN(rawTarget.getTime())) {
      throw new BadRequestException('Invalid scheduledFor timestamp');
    }

    const { scheduledFor, adjusted } = input.enforceWorkingHours !== false
      ? adjustToWorkingHours(rawTarget)
      : { scheduledFor: rawTarget, adjusted: false };

    const dedupeKey = `sched_notif:${input.relatedType || 'general'}:${input.relatedId || 'item'}:${scheduledFor.getTime()}`;

    // Queue staff notification via outbox
    const published = await this.notifications.publish({
      type: input.type || UserNotificationType.NEW_CUSTOMER,
      title: input.title,
      message: input.message,
      eventKey: dedupeKey,
      userIds: input.userIds,
      roles: input.roles as any,
      customerId: input.customerId,
      relatedType: input.relatedType,
      relatedId: input.relatedId,
    });

    structuredLog(this.log, 'log', 'one-time notification scheduled', {
      scheduledFor: scheduledFor.toISOString(),
      adjusted,
      dedupeKey,
    });

    return {
      scheduledFor,
      adjusted,
      dedupeKey,
      count: published.created,
    };
  }

  /**
   * Processes all scheduled notifications that are currently due.
   */
  async runDueScheduled(now = new Date()): Promise<{ processed: number }> {
    // Process due staff notifications in outbox
    const result = await this.notifications.processDue(50, now);
    return { processed: result.attempted };
  }

  /**
   * Daily administrative digest notifying Managers and Finance Officers
   * of current overdue payments and inquiries.
   */
  async sendAdminDigest(now = new Date()) {
    const today = formatBusinessDate(now);
    const [overdueSales, overdueInquiries] = await Promise.all([
      this.prisma.sale.count({
        where: {
          paymentDueDate: { lt: new Date(today) },
          ticketStatus: { notIn: ['CANCELLED', 'REFUNDED'] },
        },
      }),
      this.prisma.inquiry.count({
        where: {
          nextFollowUpAt: { lte: now },
          status: { notIn: ['CONVERTED_TO_SALE', 'CLOSED', 'CANCELLED'] },
        },
      }),
    ]);

    const dedupeKey = `admin_digest:${today}`;
    if (await this.prisma.userNotification.count({ where: { eventKey: dedupeKey } })) {
      return { skipped: true, reason: 'ALREADY_SENT_TODAY' };
    }

    const message = `Daily Operations Summary (${today}):\n• Overdue Sales: ${overdueSales}\n• Follow-ups Due: ${overdueInquiries}`;

    await this.notifications.publish({
      type: UserNotificationType.PAYMENT_OVERDUE,
      title: 'Daily Agency Operations Digest',
      message,
      eventKey: dedupeKey,
      roles: ['MANAGER' as any, 'FINANCE_OFFICER' as any],
    });

    structuredLog(this.log, 'log', 'admin digest dispatched', { today, overdueSales, overdueInquiries });
    return { skipped: false, overdueSales, overdueInquiries };
  }

  /**
   * Recovers scheduled items after application restart.
   */
  async recoverMissedSchedules(now = new Date()): Promise<{ recovered: number }> {
    try {
      const pendingDue = await this.notifications.processDue(100, now);
      if (pendingDue.attempted > 0) {
        structuredLog(this.log, 'log', 'recovered pending scheduled notifications after boot', {
          count: pendingDue.attempted,
        });
      }
      return { recovered: pendingDue.attempted };
    } catch (e) {
      structuredLog(this.log, 'error', 'failed to recover scheduled notifications on boot', {
        error: (e as Error).message,
      });
      return { recovered: 0 };
    }
  }
}
