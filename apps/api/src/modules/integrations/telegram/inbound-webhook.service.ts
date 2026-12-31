import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeErrorMessage } from '../../../common/logging/redact';
import { structuredLog } from '../../../common/logging/structured-log';
import { TelegramUpdateHandler } from './telegram-update.handler';

export const PROVIDER = 'telegram';
const MAX_ATTEMPTS = 5;
const STUCK_MS = 5 * 60_000;
/** Processed updates are kept this long, then purged. */
export const RETAIN_PROCESSED_DAYS = 7;

/**
 * Durable inbound work. A provider update is STORED first (the unique key drops replays: Telegram re-sends an update
 * until it is acknowledged), the HTTP request is answered at once, and processing happens afterwards. A slow or
 * failing handler therefore never causes a retry storm from Telegram, and nothing is lost if the process dies.
 */
@Injectable()
export class InboundWebhookService {
  private readonly log = new Logger(InboundWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly handler: TelegramUpdateHandler,
  ) {}

  /** Stores an update. Returns false for a replay (already stored). */
  async receive(updateId: number | string, payload: Record<string, unknown>): Promise<boolean> {
    const { count } = await this.prisma.inboundWebhookEvent.createMany({
      data: [{ provider: PROVIDER, externalId: String(updateId), payload: payload as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async processDue(limit = 20, now = new Date()): Promise<{ claimed: number; processed: number; failed: number }> {
    const rows = await this.claim(limit, now);
    let processed = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.handler.handle(row.payload as Record<string, any>);
        await this.prisma.inboundWebhookEvent.update({ where: { id: row.id }, data: { status: 'PROCESSED', processedAt: new Date(), lockedAt: null, lastError: null } });
        processed++;
      } catch (e) {
        const final = row.attempts >= MAX_ATTEMPTS;
        await this.prisma.inboundWebhookEvent.update({
          where: { id: row.id },
          data: { status: final ? 'FAILED' : 'RECEIVED', lockedAt: null, lastError: safeErrorMessage(e, 500) },
        });
        failed++;
        structuredLog(this.log, final ? 'error' : 'warn', 'inbound update failed', { inboundId: row.id, provider: PROVIDER, attempt: row.attempts });
      }
    }
    return { claimed: rows.length, processed, failed };
  }

  /** Flight requests that were started in the bot and left. A failure must not hold up the updates waiting above. */
  async sendForgottenRequests() {
    await this.handler.sendForgotten().catch((e) => structuredLog(this.log, 'warn', 'unfinished flight requests not checked', { error: safeErrorMessage(e, 200) }));
  }

  private claim(limit: number, now: Date) {
    const stuckBefore = new Date(now.getTime() - STUCK_MS);
    return this.prisma.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM inbound_webhook_events
        WHERE provider = ${PROVIDER}
          AND ((status = 'RECEIVED') OR (status = 'PROCESSING' AND locked_at < ${stuckBefore}))
        ORDER BY received_at, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`);
      if (!ids.length) return [];
      const list = ids.map((r) => r.id);
      await tx.inboundWebhookEvent.updateMany({ where: { id: { in: list } }, data: { status: 'PROCESSING', lockedAt: now, attempts: { increment: 1 } } });
      return tx.inboundWebhookEvent.findMany({ where: { id: { in: list } }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] });
    });
  }

  async purge(now = new Date(), days = RETAIN_PROCESSED_DAYS) {
    const { count } = await this.prisma.inboundWebhookEvent.deleteMany({ where: { status: 'PROCESSED', processedAt: { lt: new Date(now.getTime() - days * 86_400_000) } } });
    return count;
  }
}
