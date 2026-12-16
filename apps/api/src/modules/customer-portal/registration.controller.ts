import { Body, Controller, Get, HttpCode, HttpStatus, Logger, Optional, Param, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { structuredLog } from '../../common/logging/structured-log';
import { TelegramProvider } from '../integrations/telegram/telegram.provider';
import { SettingsService } from '../settings/settings.service';
import { RegisterCustomerDto } from './dto/register.dto';
import { portalLoginUrl } from './portal-config';
import { AGENCY_NAME } from '../integrations/telegram/telegram-templates';
import { TelegramRegistrationService } from './telegram-registration.service';

export const REGISTRATION_CONFIRMATION = (loginUrl: string, agency = AGENCY_NAME) =>
  `Registration successful!\n\nYour ${agency} customer account has been created and linked to your Telegram account.\n\nYou can now access your customer portal:\n${loginUrl}`;

/** Public by design: the unguessable single-use token in the URL is the credential (and it only authorises registering). */
@ApiExcludeController()
@Controller('register/telegram')
export class RegistrationController {
  private readonly log = new Logger(RegistrationController.name);

  constructor(
    private readonly registration: TelegramRegistrationService,
    private readonly telegram: TelegramProvider,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  @Get(':token')
  @RateLimit({ scope: 'register-check', limit: 60, windowSeconds: 300 })
  check(@Param('token') token: string) {
    return this.registration.peek(token);
  }

  @Post(':token')
  @SkipAutoAudit()
  @RateLimit({ scope: 'register-submit', limit: 10, windowSeconds: 900 })
  @HttpCode(HttpStatus.CREATED)
  async submit(@Param('token') token: string, @Body() dto: RegisterCustomerDto) {
    const { chatId } = await this.registration.register(token, dto);
    // After the commit. A Telegram failure must never undo (or fail) a registration that already happened.
    let telegramNotified = false;
    try {
      await this.telegram.api?.sendMessage(chatId.toString(), REGISTRATION_CONFIRMATION(portalLoginUrl(), (await this.settings?.get())?.agencyName?.trim() || undefined));
      telegramNotified = !!this.telegram.api;
    } catch (e) {
      structuredLog(this.log, 'warn', 'registration confirmation not delivered', { kind: (e as any)?.kind });
    }
    return { registered: true, telegramNotified };
  }
}
