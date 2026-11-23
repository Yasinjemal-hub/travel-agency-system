import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { DOMAIN_EVENT_RETENTION_DAYS, NOTIFICATION_LOG_RETENTION_DAYS } from './scheduler.constants';

export interface CleanupResult {
  cleanedCustomerTokens: number;
  cleanedStaffTokens: number;
  cleanedTelegramLinks: number;
  cleanedDomainEvents: number;
  cleanedNotifications: number;
  timestamp: string;
}

/**
 * PHASE 4.6 — Periodic Cleanup Service
 *
 * Implements controlled, safe cleanup for transient temporary records:
 *  - Expired Customer and Staff refresh tokens.
 *  - Unverified/expired Telegram verification link codes.
 *  - Completed domain events older than retention period (default 30 days).
 *  - Old completed/cancelled temporary notification records (> 90 days).
 *
 * SAFETY GUARANTEE:
 *  Never automatically deletes financial records (sales, payments, balances)
 *  or audit logs.
 */
@Injectable()
export class PeriodicCleanupService {
  private readonly log = new Logger(PeriodicCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runCleanup(now = new Date()): Promise<CleanupResult> {
    const eventsCutoff = new Date(now.getTime() - DOMAIN_EVENT_RETENTION_DAYS * 86_400_000);
    const notificationsCutoff = new Date(now.getTime() - NOTIFICATION_LOG_RETENTION_DAYS * 86_400_000);

    let cleanedCustomerTokens = 0;
    let cleanedStaffTokens = 0;
    let cleanedTelegramLinks = 0;
    let cleanedDomainEvents = 0;
    let cleanedNotifications = 0;

    // 1. Expired Customer Refresh Tokens
    try {
      const res = await this.prisma.customerRefreshToken.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      cleanedCustomerTokens = res.count;
    } catch (e) {
      structuredLog(this.log, 'warn', 'customer tokens cleanup failed', { error: (e as Error).message });
    }

    // 2. Expired Staff Refresh Tokens
    try {
      const res = await this.prisma.refreshToken.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      cleanedStaffTokens = res.count;
    } catch (e) {
      structuredLog(this.log, 'warn', 'staff tokens cleanup failed', { error: (e as Error).message });
    }

    // 3. Expired Telegram Chat Link Codes (unlinked & expired)
    try {
      const res = await this.prisma.telegramChat.deleteMany({
        where: {
          chatId: null,
          linkCodeExpiresAt: { lt: now },
        },
      });
      cleanedTelegramLinks = res.count;
    } catch (e) {
      structuredLog(this.log, 'warn', 'telegram links cleanup failed', { error: (e as Error).message });
    }

    // 4. Completed Domain Events older than retention period
    try {
      const res = await this.prisma.domainEvent.deleteMany({
        where: {
          status: 'DONE',
          createdAt: { lt: eventsCutoff },
        },
      });
      cleanedDomainEvents = res.count;
    } catch (e) {
      structuredLog(this.log, 'warn', 'domain events cleanup failed', { error: (e as Error).message });
    }

    // 5. Old Completed/Cancelled Notifications (> 90 days)
    try {
      const res = await this.prisma.notification.deleteMany({
        where: {
          status: { in: ['SENT', 'SKIPPED', 'CANCELLED'] },
          createdAt: { lt: notificationsCutoff },
        },
      });
      cleanedNotifications = res.count;
    } catch (e) {
      structuredLog(this.log, 'warn', 'notifications cleanup failed', { error: (e as Error).message });
    }

    const result: CleanupResult = {
      cleanedCustomerTokens,
      cleanedStaffTokens,
      cleanedTelegramLinks,
      cleanedDomainEvents,
      cleanedNotifications,
      timestamp: now.toISOString(),
    };

    structuredLog(this.log, 'log', 'periodic cleanup completed safely', result as any);
    return result;
  }
}
