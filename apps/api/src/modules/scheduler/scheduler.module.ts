import { LifecycleService } from './lifecycle.service';
import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DepartureRemindersService } from './departure-reminders.service';
import { FollowUpsService } from './follow-ups.service';
import { CustomerFollowUpsService } from './customer-follow-ups.service';
import { PaymentRemindersController } from './payment-reminders.controller';
import { PaymentRemindersService } from './payment-reminders.service';
import { UpcomingPaymentRemindersService } from './upcoming-payment-reminders.service';
import { OverdueInquiriesService } from './overdue-inquiries.service';
import { ScheduledNotificationsService } from './scheduled-notifications.service';
import { PeriodicCleanupService } from './periodic-cleanup.service';
import { SupportSlaService } from './support-sla.service';
import { BullMqSchedulerService } from './bullmq-scheduler.service';
import { RemindersAdminController } from './reminders-admin.controller';
import { SchedulerRunner } from './scheduler.runner';

/**
 * PHASE 4.6 — Automated Reminders and Scheduling Module
 *
 * Implements:
 *  - Overdue payment reminders (approved cadence +1, +4, +7 days, max 3)
 *  - Upcoming payment reminders (-2 days before payment due date)
 *  - Inquiry follow-up tracking and overdue inquiry detection
 *  - Follow-up rescheduling and cancellation workflows
 *  - Scheduled notifications (one-time & recurring admin digests)
 *  - Controlled periodic cleanup for temporary records & expired tokens
 *  - BullMQ & Redis scheduler with graceful database fallback
 *  - Comprehensive monitoring and operations endpoints
 */
@Module({
  imports: [QueueModule, NotificationsModule],
  controllers: [PaymentRemindersController, RemindersAdminController],
  providers: [
    LifecycleService,
    DepartureRemindersService,
    PaymentRemindersService,
    UpcomingPaymentRemindersService,
    FollowUpsService,
    OverdueInquiriesService,
    CustomerFollowUpsService,
    ScheduledNotificationsService,
    PeriodicCleanupService,
    SupportSlaService,
    BullMqSchedulerService,
    SchedulerRunner,
  ],
  exports: [
    PaymentRemindersService,
    UpcomingPaymentRemindersService,
    FollowUpsService,
    OverdueInquiriesService,
    CustomerFollowUpsService,
    ScheduledNotificationsService,
    PeriodicCleanupService,
    SupportSlaService,
    BullMqSchedulerService,
  ],
})
export class SchedulerModule {}
