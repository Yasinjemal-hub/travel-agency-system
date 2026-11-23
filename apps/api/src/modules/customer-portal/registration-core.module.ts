import { Module } from '@nestjs/common';
import { TelegramRegistrationService } from './telegram-registration.service';

/** Token issuing + registration, with no Telegram dependency: the bot (TelegramModule) and the portal both import it. */
@Module({ providers: [TelegramRegistrationService], exports: [TelegramRegistrationService] })
export class RegistrationCoreModule {}
