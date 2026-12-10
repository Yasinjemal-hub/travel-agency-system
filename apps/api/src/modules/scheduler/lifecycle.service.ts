import { Injectable, Logger, Optional } from '@nestjs/common';
import { CaseStatus, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { SettingsService, SETTING_DEFAULTS } from '../settings/settings.service';

const BATCH = 500;

/**
 * Nightly status upkeep (runs with the daily cleanup job):
 *  - SAL-09: a Ticket Issued sale whose LAST segment arrived more than `travelCompletedAfterDays` ago becomes
 *    Travel Completed.
 *  - SUP-03: a Resolved support case untouched for `supportAutoCloseDays` (default 7) is Closed.
 * Each change is a conditional update (only rows still in the expected status), audited with the system as actor, so a
 * run racing with a person never overwrites what that person did.
 */
@Injectable()
export class LifecycleService {
  private readonly log = new Logger(LifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  async run(now = new Date()): Promise<{ travelCompleted: number; casesClosed: number }> {
    const cfg = this.settings ? await this.settings.get() : SETTING_DEFAULTS;
    const travelCompleted = await this.completeTravel(now, cfg.travelCompletedAfterDays);
    const casesClosed = await this.closeResolvedCases(now, cfg.supportAutoCloseDays);
    if (travelCompleted || casesClosed) structuredLog(this.log, 'log', 'lifecycle run', { travelCompleted, casesClosed });
    return { travelCompleted, casesClosed };
  }

  /** SAL-09 */
  async completeTravel(now: Date, afterDays: number): Promise<number> {
    const cutoff = new Date(now.getTime() - Math.max(0, afterDays) * 86_400_000);
    const rows = await this.prisma.$queryRaw<Array<{ id: string; last_arrival: Date }>>(Prisma.sql`
      SELECT s.id, MAX(g.arrive_at) AS last_arrival
      FROM sales s JOIN sale_segments g ON g.sale_id = s.id
      WHERE s.ticket_status = 'TICKET_ISSUED'
      GROUP BY s.id
      HAVING MAX(g.arrive_at) < ${cutoff}
      LIMIT ${BATCH}`);
    let n = 0;
    for (const r of rows) {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.sale.updateMany({
          where: { id: r.id, ticketStatus: TicketStatus.TICKET_ISSUED },
          data: { ticketStatus: TicketStatus.TRAVEL_COMPLETED, version: { increment: 1 } },
        });
        if (!count) return;
        n++;
        await tx.auditLog.create({
          data: {
            userId: null,
            action: 'STATUS_CHANGE',
            entityType: 'sales',
            entityId: r.id,
            before: JSON.stringify({ ticketStatus: TicketStatus.TICKET_ISSUED }),
            after: JSON.stringify({ ticketStatus: TicketStatus.TRAVEL_COMPLETED, reason: 'automatic: last segment arrived', lastArrival: r.last_arrival.toISOString() }),
          },
        });
      });
    }
    return n;
  }

  /** SUP-03 */
  async closeResolvedCases(now: Date, afterDays: number): Promise<number> {
    const cutoff = new Date(now.getTime() - Math.max(1, afterDays) * 86_400_000);
    const due = await this.prisma.supportCase.findMany({
      where: { status: CaseStatus.RESOLVED, resolvedAt: { lt: cutoff }, updatedAt: { lt: cutoff } },
      select: { id: true },
      take: BATCH,
    });
    let n = 0;
    for (const c of due) {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.supportCase.updateMany({ where: { id: c.id, status: CaseStatus.RESOLVED }, data: { status: CaseStatus.CLOSED } });
        if (!count) return;
        n++;
        await tx.auditLog.create({
          data: {
            userId: null,
            action: 'STATUS_CHANGE',
            entityType: 'support_cases',
            entityId: c.id,
            before: JSON.stringify({ status: CaseStatus.RESOLVED }),
            after: JSON.stringify({ status: CaseStatus.CLOSED, reason: `automatic: resolved for ${afterDays} days without customer reply` }),
          },
        });
      });
    }
    return n;
  }
}
