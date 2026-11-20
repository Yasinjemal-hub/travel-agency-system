import { ConflictException, Injectable } from '@nestjs/common';
import { NotificationChannel, UserNotificationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { auditTime } from '../../common/utils/audit-time';
import { IntegrationsConfig } from '../integrations/common/integrations.config';
import { StaffTelegramLinkService } from '../integrations/common/staff-telegram-link.service';
import { PreferenceItemDto } from './dto/preferences.dto';

const err = (code: string, message: string) => new ConflictException({ code, message });

/** "a***@example.com": the address is shown to its owner only as a hint. */
export const maskEmail = (email: string) => email.replace(/^(.).*(@.*)$/, '$1***$2');

/**
 * A staff member's own notification settings. In-app is always on; Telegram and e-mail copies are opt-in per
 * notification type. External notifications are never required for the core workflow: with nothing enabled, a user
 * simply sees everything in the in-app inbox.
 */
@Injectable()
export class PreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: IntegrationsConfig,
    private readonly telegramLinks: StaffTelegramLinkService,
  ) {}

  async get(userId: string) {
    const [user, link, rows] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
      this.telegramLinks.status(userId),
      this.prisma.notificationPreference.findMany({ where: { userId }, orderBy: [{ type: 'asc' }, { channel: 'asc' }] }),
    ]);
    return {
      inApp: { enabled: true, changeable: false },
      channels: {
        telegram: { available: this.config.telegram.enabled, linked: link.linked, linkedAt: link.linkedAt },
        email: { available: this.config.smtp.enabled, address: maskEmail(user.email) },
      },
      types: Object.values(UserNotificationType),
      preferences: rows.map((r) => ({ type: r.type, channel: r.channel, enabled: r.enabled })),
    };
  }

  /** Applies the given settings (enabled = on, disabled = off). Turning TELEGRAM on needs a linked chat. */
  async update(userId: string, items: PreferenceItemDto[]) {
    const wantsTelegram = items.some((i) => i.enabled && i.channel === NotificationChannel.TELEGRAM);
    const wantsEmail = items.some((i) => i.enabled && i.channel === NotificationChannel.EMAIL);
    if (wantsTelegram) {
      if (!this.config.telegram.enabled) throw err('CHANNEL_NOT_AVAILABLE', 'Telegram is not enabled on this server');
      if (!(await this.telegramLinks.status(userId)).linked) throw err('TELEGRAM_NOT_LINKED', 'Link your Telegram account first');
    }
    if (wantsEmail && !this.config.smtp.enabled) throw err('CHANNEL_NOT_AVAILABLE', 'E-mail is not enabled on this server');

    await this.prisma.$transaction(async (tx) => {
      for (const i of items) {
        if (i.enabled) {
          await tx.notificationPreference.upsert({
            where: { userId_type_channel: { userId, type: i.type, channel: i.channel } },
            create: { userId, type: i.type, channel: i.channel, enabled: true },
            update: { enabled: true },
          });
        } else {
          await tx.notificationPreference.deleteMany({ where: { userId, type: i.type, channel: i.channel } });
        }
      }
      await tx.auditLog.create({
        data: {
          userId,
          action: 'NOTIFICATION_PREFERENCES_UPDATED',
          entityType: 'users',
          entityId: userId,
          after: JSON.stringify({ changes: items.map((i) => `${i.type}:${i.channel}=${i.enabled}`) }),
          createdAt: auditTime(),
        },
      });
    });
    return this.get(userId);
  }

  async issueTelegramLink(userId: string) {
    const issued = await this.telegramLinks.issue(userId);
    await this.prisma.auditLog.create({ data: { userId, action: 'TELEGRAM_LINK_ISSUED', entityType: 'users', entityId: userId, createdAt: auditTime() } }); // never the token
    return { deepLink: issued.deepLink, expiresAt: issued.expiresAt };
  }

  async unlinkTelegram(userId: string) {
    await this.telegramLinks.unlink(userId);
    await this.prisma.auditLog.create({ data: { userId, action: 'TELEGRAM_UNLINKED', entityType: 'users', entityId: userId, createdAt: auditTime() } });
  }
}
