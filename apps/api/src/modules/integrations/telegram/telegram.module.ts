import { Module, forwardRef } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module';
import { TelegramChatsModule } from '../../telegram-chats/telegram-chats.module';
import { RegistrationCoreModule } from '../../customer-portal/registration-core.module';
import { ConversationsModule } from '../../conversations/conversations.module';
import { IntegrationsCommonModule } from '../common/integrations-common.module';
import { InboundWebhookService } from './inbound-webhook.service';
import { TelegramConnectionService } from './telegram-connection.service';
import { TelegramUpdateHandler } from './telegram-update.handler';
import { TelegramWebhookController, TelegramWebhookGuard } from './telegram-webhook.controller';
import { TelegramFilesController, TelegramFilesService } from './telegram-files.controller';
import { TelegramProvider } from './telegram.provider';

/**
 * Telegram integration: the DeliveryProvider (sending), and the way updates arrive (webhook or long polling).
 * Depends on integrations/common and on the existing chat-linking service; nothing depends on it.
 */
@Module({
  imports: [
    IntegrationsCommonModule,
    TelegramChatsModule,
    QueueModule,
    RegistrationCoreModule,
    forwardRef(() => ConversationsModule),
  ],
  controllers: [TelegramWebhookController, TelegramFilesController],
  providers: [TelegramProvider, TelegramUpdateHandler, InboundWebhookService, TelegramConnectionService, TelegramWebhookGuard, TelegramFilesService],
  exports: [TelegramProvider],
})
export class TelegramModule {}
