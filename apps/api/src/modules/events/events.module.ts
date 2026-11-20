import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { DomainEventsDispatcher } from './domain-events.dispatcher';
import { EventsRunner } from './events.runner';

/**
 * Phase 4 event delivery. Business modules do NOT import this: they only call `recordEvent(tx, …)`, which needs no
 * injection. This module depends on Notifications and nothing depends on it, so no import cycle can form.
 */
@Module({
  imports: [NotificationsModule],
  providers: [DomainEventsDispatcher, EventsRunner],
  exports: [DomainEventsDispatcher],
})
export class EventsModule {}
