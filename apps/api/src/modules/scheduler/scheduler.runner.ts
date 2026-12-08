import { Injectable, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { QueueService } from '../queue/queue.service';
import { FollowUpsService } from './follow-ups.service';
import { CustomerFollowUpsService } from './customer-follow-ups.service';
import { DepartureRemindersService } from './departure-reminders.service';
import { PaymentRemindersService } from './payment-reminders.service';
import { UpcomingPaymentRemindersService } from './upcoming-payment-reminders.service';
import { OverdueInquiriesService } from './overdue-inquiries.service';
import { PeriodicCleanupService } from './periodic-cleanup.service';
import { LifecycleService } from './lifecycle.service';
import { SupportSlaService } from './support-sla.service';
import {
  JOB_CUSTOMER_FOLLOW_UPS,
  JOB_DEPARTURE_REMINDERS,
  JOB_FOLLOW_UPS,
  JOB_OVERDUE_INQUIRIES,
  JOB_PAYMENT_REMINDERS,
  JOB_PERIODIC_CLEANUP,
  JOB_SUPPORT_SLA,
  JOB_UPCOMING_PAYMENT_REMINDERS,
} from './scheduler.constants';

export {
  JOB_PAYMENT_REMINDERS,
  JOB_FOLLOW_UPS,
  JOB_DEPARTURE_REMINDERS,
  JOB_CUSTOMER_FOLLOW_UPS,
};

/**
 * PHASE 4.6 — Scheduler Runner
 *
 * Registers and schedules all automated background workflows:
 *  - Overdue payment reminders (hourly during working hours)
 *  - Upcoming payment reminders (hourly during working hours)
 *  - Inquiry follow-up reminders (every 5 min)
 *  - Overdue inquiries detection (every 15 min)
 *  - Pre-departure reminders (every 5 min)
 *  - Customer follow-up emails (every 5 min)
 *  - Controlled periodic cleanup (daily at 02:00 AM)
 */
@Injectable()
export class SchedulerRunner implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly reminders: PaymentRemindersService,
    private readonly upcomingReminders: UpcomingPaymentRemindersService,
    private readonly followUps: FollowUpsService,
    private readonly overdueInquiries: OverdueInquiriesService,
    private readonly departures: DepartureRemindersService,
    private readonly customerFollowUps: CustomerFollowUpsService,
    private readonly cleanup: PeriodicCleanupService,
    private readonly supportSla: SupportSlaService,
    @Optional() private readonly lifecycle?: LifecycleService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(JOB_PAYMENT_REMINDERS, async () => {
      await this.reminders.runDue();
    });
    await this.queue.work(JOB_UPCOMING_PAYMENT_REMINDERS, async () => {
      await this.upcomingReminders.runDue();
    });
    await this.queue.work(JOB_FOLLOW_UPS, async () => {
      await this.followUps.runDue();
    });
    await this.queue.work(JOB_OVERDUE_INQUIRIES, async () => {
      await this.overdueInquiries.detectAndAnnounceOverdue();
    });
    await this.queue.work(JOB_DEPARTURE_REMINDERS, async () => {
      await this.departures.runDue();
    });
    await this.queue.work(JOB_CUSTOMER_FOLLOW_UPS, async () => {
      await this.customerFollowUps.runDue();
    });
    await this.queue.work(JOB_PERIODIC_CLEANUP, async () => {
      await this.cleanup.runCleanup();
      // SAL-09 travel completed, SUP-03 auto-close: nightly, with the cleanup
      await this.lifecycle?.run();
    });
    await this.queue.work(JOB_SUPPORT_SLA, async () => {
      await this.supportSla.runSlaCheck();
      await this.supportSla.autoEscalate(); // SUP-05
    });

    // Schedule regular cron jobs
    await this.queue.schedule(JOB_PAYMENT_REMINDERS, '0 * * * *');
    await this.queue.schedule(JOB_UPCOMING_PAYMENT_REMINDERS, '15 * * * *');
    await this.queue.schedule(JOB_FOLLOW_UPS, '*/5 * * * *');
    await this.queue.schedule(JOB_OVERDUE_INQUIRIES, '*/15 * * * *');
    await this.queue.schedule(JOB_DEPARTURE_REMINDERS, '*/5 * * * *');
    await this.queue.schedule(JOB_CUSTOMER_FOLLOW_UPS, '*/5 * * * *');
    await this.queue.schedule(JOB_SUPPORT_SLA, '*/10 * * * *');
    await this.queue.schedule(JOB_PERIODIC_CLEANUP, '0 2 * * *'); // 02:00 AM daily
  }
}
