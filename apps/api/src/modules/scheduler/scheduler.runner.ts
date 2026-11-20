import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { QueueService } from '../queue/queue.service';
import { FollowUpsService } from './follow-ups.service';
import { PaymentRemindersService } from './payment-reminders.service';

export const JOB_PAYMENT_REMINDERS = 'scheduler.payment_reminders';
export const JOB_FOLLOW_UPS = 'scheduler.follow_ups';

/**
 * Time-based facts nobody causes by clicking: they only record events (the same pipeline as everything else).
 * pg-boss gives each scheduled run to one worker, so several API instances never both run it; and the work itself
 * is idempotent anyway (unique keys), so an overlap or a retry is harmless.
 */
@Injectable()
export class SchedulerRunner implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly reminders: PaymentRemindersService,
    private readonly followUps: FollowUpsService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(JOB_PAYMENT_REMINDERS, async () => {
      await this.reminders.runDue();
    });
    await this.queue.work(JOB_FOLLOW_UPS, async () => {
      await this.followUps.runDue();
    });
    // Hourly: reminders are due on a calendar day, and the service itself only acts in the daytime window (08:00-19:00 EAT).
    await this.queue.schedule(JOB_PAYMENT_REMINDERS, '0 * * * *');
    await this.queue.schedule(JOB_FOLLOW_UPS, '*/5 * * * *');
  }
}
