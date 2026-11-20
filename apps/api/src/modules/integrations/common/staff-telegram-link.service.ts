import { BadRequestException, ConflictException, GoneException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationsConfig } from './integrations.config';
import { generateLinkToken, hashToken } from '../../telegram-chats/telegram-chat-rules';

/** Staff deep-link payloads are `staff_<token>` so the bot can tell them from customer tokens. */
export const STAFF_PAYLOAD_PREFIX = 'staff_';
const TTL_MS = 15 * 60_000;

const err = (E: new (b: object) => Error, code: string, message: string) => new E({ code, message });

/**
 * Links a STAFF member's Telegram chat, so they can opt into Telegram copies of their notifications.
 * Same proof as customers: a one-time, expiring token (stored only as a SHA-256 hash) issued to the logged-in user,
 * redeemed through the bot. The raw token is returned once.
 */
@Injectable()
export class StaffTelegramLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: IntegrationsConfig,
  ) {}

  async issue(userId: string) {
    if (!this.config.telegram.enabled) throw err(ConflictException, 'TELEGRAM_NOT_CONFIGURED', 'Telegram is not enabled on this server');
    const token = `${STAFF_PAYLOAD_PREFIX}${generateLinkToken()}`;
    const expiresAt = new Date(Date.now() + TTL_MS);
    await this.prisma.staffTelegramLink.upsert({
      where: { userId },
      create: { userId, tokenHash: hashToken(token), tokenExpiresAt: expiresAt },
      update: { tokenHash: hashToken(token), tokenExpiresAt: expiresAt }, // a new link revokes the previous unused one
    });
    return { token, deepLink: `https://t.me/${this.config.telegram.botUsername}?start=${token}`, expiresAt };
  }

  async status(userId: string) {
    const link = await this.prisma.staffTelegramLink.findUnique({ where: { userId } });
    return { linked: !!link?.chatId, linkedAt: link?.linkedAt ?? null };
  }

  async unlink(userId: string) {
    await this.prisma.staffTelegramLink.deleteMany({ where: { userId } });
    // external copies can no longer be delivered: turn the preference off so nothing is queued for a dead address
    await this.prisma.notificationPreference.deleteMany({ where: { userId, channel: 'TELEGRAM' } });
  }

  /** The bot proves the Telegram identity, the token proves the staff member. Both are required. */
  async verify(rawToken: string, chatId: bigint, telegramUserId: bigint): Promise<{ userId: string }> {
    const hash = hashToken(rawToken);
    const now = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const link = await tx.staffTelegramLink.findUnique({ where: { tokenHash: hash } });
        if (!link) throw err(BadRequestException, 'INVALID_TOKEN', 'This link is invalid or has already been used');
        if (!link.tokenExpiresAt || link.tokenExpiresAt <= now) throw err(GoneException, 'TOKEN_EXPIRED', 'This link has expired');

        // A chat that belongs to a customer can never also be a staff chat.
        const customerChat = await tx.telegramChat.findFirst({ where: { OR: [{ chatId }, { telegramUserId }] }, select: { id: true } });
        if (customerChat) throw err(ConflictException, 'TELEGRAM_ACCOUNT_IN_USE', 'This Telegram account is already linked to a customer');

        const claim = await tx.staffTelegramLink.updateMany({
          where: { id: link.id, tokenHash: hash, tokenExpiresAt: { gt: now } },
          data: { chatId, telegramUserId, linkedAt: now, tokenHash: null, tokenExpiresAt: null }, // single use
        });
        if (claim.count !== 1) throw err(BadRequestException, 'INVALID_TOKEN', 'This link is invalid or has already been used');
        return { userId: link.userId };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw err(ConflictException, 'TELEGRAM_ACCOUNT_IN_USE', 'This Telegram account is already linked to another staff member');
      }
      throw e;
    }
  }

  /** The user blocked the bot / left the chat: forget the address so nothing is sent to it. */
  forgetChat(chatId: bigint) {
    return this.prisma.staffTelegramLink.updateMany({ where: { chatId }, data: { chatId: null, telegramUserId: null, linkedAt: null } });
  }
}
