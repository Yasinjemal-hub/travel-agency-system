import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NOTIFICATION_ADAPTERS, NotificationsService } from './notifications.service';

/**
 * Notification Management: creation (`NotificationsService.publish`, called by other modules when business events
 * happen), the per-user inbox API, and delivery bookkeeping. Actual Telegram / e-mail sending is NOT here: provide
 * adapters under NOTIFICATION_ADAPTERS and call `processDue()` from a worker or scheduler.
 */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, { provide: NOTIFICATION_ADAPTERS, useValue: [] }],
  exports: [NotificationsService],
})
export class NotificationsModule {}
