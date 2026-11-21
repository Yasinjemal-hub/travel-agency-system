import { Module } from '@nestjs/common';
import { NotificationChannel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueModule } from '../queue/queue.module';
import { IntegrationsCommonModule } from '../integrations/common/integrations-common.module';
import { ProviderRegistry } from '../integrations/common/provider-registry';
import { NotificationsController } from './notifications.controller';
import { DeliveryAdminController } from './admin/delivery-admin.controller';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { NOTIFICATION_ADAPTERS, NotificationsService } from './notifications.service';
import { BullNotificationQueue } from './delivery/bull-notification-queue';
import { NOTIFICATION_DISPATCH } from './delivery/notification-dispatch';
import { StaffChannelAdapter } from './delivery/staff-channel-adapter';
import { CustomerDeliveryService } from './delivery/customer-delivery.service';
import { DeliveryRunner } from './delivery/delivery.runner';
import { CustomerMessagesService } from './orchestrator/customer-messages.service';

/**
 * Notification Management: creation (`NotificationsService.publish`, called by the event dispatcher), the per-user
 * inbox API, and delivery for both queues.
 *
 *  - Staff: in-app rows are written already SENT; Telegram / e-mail copies (only for people who opted in) are sent by
 *    `NotificationsService.processDue` through the providers registered in the ProviderRegistry.
 *  - Customers: messages are queued in `notifications` and sent by `CustomerDeliveryService`.
 * Staff external copies go through a BullMQ queue when REDIS_URL is set (the rows are the transactional outbox; a relay
 * in DeliveryRunner submits them), otherwise they are sent directly from the polling worker.
 * Providers (Telegram, SMTP) live in their own modules and register themselves; nothing here imports a vendor.
 */
@Module({
  imports: [IntegrationsCommonModule, QueueModule],
  controllers: [PreferencesController, DeliveryAdminController, NotificationsController], // preferences first: '/notifications/preferences' must not match ':id'
  providers: [
    NotificationsService,
    PreferencesService,
    {
      provide: NOTIFICATION_ADAPTERS,
      inject: [ProviderRegistry, PrismaService],
      useFactory: (registry: ProviderRegistry, prisma: PrismaService) => [
        new StaffChannelAdapter(NotificationChannel.TELEGRAM, registry, prisma),
        new StaffChannelAdapter(NotificationChannel.EMAIL, registry, prisma),
      ],
    },
    BullNotificationQueue,
    { provide: NOTIFICATION_DISPATCH, useExisting: BullNotificationQueue },
    CustomerMessagesService,
    CustomerDeliveryService,
    DeliveryRunner,
  ],
  exports: [NotificationsService, CustomerMessagesService, CustomerDeliveryService, DeliveryRunner],
})
export class NotificationsModule {}
