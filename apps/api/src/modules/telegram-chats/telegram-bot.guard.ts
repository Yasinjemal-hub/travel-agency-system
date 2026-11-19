import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { safeEqual } from './telegram-chat-rules';

/**
 * Authenticates the Telegram bot service, the only party that can prove a Telegram identity.
 * Fails closed: with no TELEGRAM_BOT_SECRET configured (or one shorter than 16 chars) every call is refused.
 * Browsers and staff cannot satisfy it, so nobody can "verify" an account on someone else's behalf.
 */
@Injectable()
export class TelegramBotGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const secret = process.env.TELEGRAM_BOT_SECRET;
    const given = ctx.switchToHttp().getRequest().headers['x-telegram-bot-secret'];
    if (!secret || secret.length < 16 || typeof given !== 'string' || !safeEqual(given, secret)) {
      throw new ForbiddenException('Access denied');
    }
    return true;
  }
}
