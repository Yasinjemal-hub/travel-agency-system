import { Module } from '@nestjs/common';
import { TelegramChatsController } from './telegram-chats.controller';
import { TelegramChatsService } from './telegram-chats.service';
import { TelegramBotGuard } from './telegram-bot.guard';

/** Chat/link management only. Sending Telegram messages is a separate concern and lives elsewhere. */
@Module({ controllers: [TelegramChatsController], providers: [TelegramChatsService, TelegramBotGuard], exports: [TelegramChatsService] })
export class TelegramChatsModule {}
