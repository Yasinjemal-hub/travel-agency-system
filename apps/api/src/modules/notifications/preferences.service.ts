import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { NotificationChannel, UserNotificationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { auditTime } from '../../common/utils/audit-time';
import { IntegrationsConfig } from '../integrations/common/integrations.config';
import { StaffTelegramLinkService } from '../integrations/common/staff-telegram-link.service';
import { PreferenceItemDto } from './dto/preferences.dto';
import { categoryTypes, ESSENTIAL_TYPES, NOTIFICATION_CATEGORIES } from './notification-rules';

const err = (code: string, message: string) => new ConflictException({ code, message });
const bad = (code: string, message: string) => new BadRequestException({ code, message });

/** "a***@example.com": the address is shown to its owner only as a hint. */
export const maskEmail = (email: string) => email.replace(/^(.).*(@.*)$/, '$1***$2');

/**
 * A staff member's own notification settings, per notification type (or a whole category of types).
 *  - IN_APP is on by default; switching it off is stored as a row with enabled=false (opt-out), except for essential
 *    operational types, which stay on.
 *  - TELEGRAM and EMAIL are opt-in: a row with enabled=true means on, no row means off.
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
      inApp: { defaultEnabled: true, essentialTypes: ESSENTIAL_TYPES },
      channels: {
        telegram: { available: this.config.telegram.enabled, linked: link.linked, linkedAt: link.linkedAt },
        email: { available: this.config.smtp.enabled, address: maskEmail(user.email) },
      },
      types: Object.values(UserNotificationType),
      categories: Object.fromEntries(Object.entries(NOTIFICATION_CATEGORIES).map(([k, v]) => [k, [...v]])),
      preferences: rows.map((r) => ({ type: r.type, channel: r.channel, enabled: r.enabled })),
    };
  }

  /** Applies the given settings (a type or a category, per channel). Turning TELEGRAM on needs a linked chat. */
  async update(userId: string, rawItems: PreferenceItemDto[]) {
    const items = rawItems.flatMap((i) => {
      if (!!i.type === !!i.category) throw bad('INVALID_PREFERENCE', 'Give exactly one of type or category');
      return (i.type ? [i.type] : [...categoryTypes(i.category!)]).map((type) => ({ type, channel: i.channel, enabled: i.enabled }));
    });
    if (items.some((i) => i.channel === NotificationChannel.IN_APP && !i.enabled && ESSENTIAL_TYPES.includes(i.type))) {
      throw err('ESSENTIAL_NOTIFICATION', 'Essential operational notifications cannot be switched off in the app');
    }
    const wantsTelegram = items.some((i) => i.enabled && i.channel === NotificationChannel.TELEGRAM);
    const wantsEmail = items.some((i) => i.enabled && i.channel === NotificationChannel.EMAIL);
    if (wantsTelegram) {
      if (!this.config.telegram.enabled) throw err('CHANNEL_NOT_AVAILABLE', 'Telegram is not enabled on this server');
      if (!(await this.telegramLinks.status(userId)).linked) throw err('TELEGRAM_NOT_LINKED', 'Link your Telegram account first');
    }
    if (wantsEmail && !this.config.smtp.enabled) throw err('CHANNEL_NOT_AVAILABLE', 'E-mail is not enabled on this server');

    await this.prisma.$transaction(async (tx) => {
      for (const i of items) {
        const where = { userId_type_channel: { userId, type: i.type, channel: i.channel } };
        if (i.channel === NotificationChannel.IN_APP) {
          // In-app is on unless a row says otherwise: "on" removes the opt-out row.
          if (i.enabled) await tx.notificationPreference.deleteMany({ where: { userId, type: i.type, channel: i.channel } });
          else await tx.notificationPreference.upsert({ where, create: { userId, type: i.type, channel: i.channel, enabled: false }, update: { enabled: false } });
        } else if (i.enabled) {
          await tx.notificationPreference.upsert({ where, create: { userId, type: i.type, channel: i.channel, enabled: true }, update: { enabled: true } });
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
