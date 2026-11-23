import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { DepartureRemindersService } from './departure-reminders.service';
import { FollowUpsService } from './follow-ups.service';
import { CustomerFollowUpsService } from './customer-follow-ups.service';
import { PaymentRemindersController } from './payment-reminders.controller';
import { PaymentRemindersService } from './payment-reminders.service';
import { SchedulerRunner } from './scheduler.runner';

/**
 * Time-driven events (overdue-payment reminders, follow-ups due). It records events only; it never sends anything,
 * and no module depends on it, so it cannot take part in an import cycle.
 */
@Module({
  imports: [QueueModule],
  controllers: [PaymentRemindersController],
  providers: [DepartureRemindersService, PaymentRemindersService, FollowUpsService, CustomerFollowUpsService, SchedulerRunner],
  exports: [PaymentRemindersService, FollowUpsService, CustomerFollowUpsService],
})
export class SchedulerModule {}
