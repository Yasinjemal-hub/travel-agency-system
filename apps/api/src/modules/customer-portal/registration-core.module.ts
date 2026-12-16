import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { TelegramRegistrationService } from './telegram-registration.service';

/** Token issuing + registration, with no Telegram dependency: the bot (TelegramModule) and the portal both import it. */
@Module({ imports: [CryptoModule], providers: [TelegramRegistrationService], exports: [TelegramRegistrationService] })
export class RegistrationCoreModule {}
