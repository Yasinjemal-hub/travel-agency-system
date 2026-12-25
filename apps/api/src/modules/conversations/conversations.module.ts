import { Module, forwardRef } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ReferenceService } from '../../common/references/reference.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { TelegramModule } from '../integrations/telegram/telegram.module';
import { CustomerPortalModule } from '../customer-portal/customer-portal.module';
import { ConversationsService } from './conversations.service';
import { ConversationEventsService } from './conversation-events.service';
import { ConversationsController } from './conversations.controller';
import { TelegramSendController } from './telegram-send.controller';
import { PortalConversationsController } from './portal-conversations.controller';

@Module({
  imports: [
    PrismaModule,
    NotificationsModule,
    forwardRef(() => TelegramModule),
    forwardRef(() => CustomerPortalModule),
  ],
  controllers: [ConversationsController, TelegramSendController, PortalConversationsController],
  providers: [ConversationsService, ConversationEventsService, ReferenceService],
  exports: [ConversationsService, ConversationEventsService],
})
export class ConversationsModule {}
