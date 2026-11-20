import { BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, HttpCode, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipAutoAudit } from '../../../common/decorators/skip-audit.decorator';
import { safeEqual } from '../../telegram-chats/telegram-chat-rules';
import { IntegrationsConfig } from '../common/integrations.config';
import { InboundWebhookService } from './inbound-webhook.service';

/**
 * Verifies Telegram's `X-Telegram-Bot-Api-Secret-Token` header (set when the webhook is registered), in constant time.
 * Fails closed: not in webhook mode, or no secret configured, means every request is refused with no detail.
 */
@Injectable()
export class TelegramWebhookGuard implements CanActivate {
  constructor(private readonly config: IntegrationsConfig) {}

  canActivate(ctx: ExecutionContext): boolean {
    const { mode, webhookSecret } = this.config.telegram;
    const given = ctx.switchToHttp().getRequest().headers['x-telegram-bot-api-secret-token'];
    if (mode !== 'webhook' || !webhookSecret || typeof given !== 'string' || !safeEqual(given, webhookSecret)) {
      throw new ForbiddenException('Access denied');
    }
    return true;
  }
}

/** Public by design (Telegram cannot log in); protected only by the secret header. Not part of the API docs. */
@ApiExcludeController()
@Controller('integrations/telegram')
export class TelegramWebhookController {
  private readonly log = new Logger(TelegramWebhookController.name);

  constructor(private readonly inbound: InboundWebhookService) {}

  @Post('webhook')
  @HttpCode(200)
  @SkipAutoAudit()
  @UseGuards(TelegramWebhookGuard)
  async receive(@Body() body: Record<string, unknown>) {
    const updateId = body?.update_id;
    if (typeof updateId !== 'number' || !Number.isSafeInteger(updateId)) throw new BadRequestException('Malformed update');
    const stored = await this.inbound.receive(updateId, body);
    // Answer Telegram now; process right after (the queue worker also picks up anything this misses).
    if (stored) setImmediate(() => this.inbound.processDue().catch((e) => this.log.warn(`inbound processing failed: ${(e as Error).message}`)));
    return { ok: true };
  }
}
