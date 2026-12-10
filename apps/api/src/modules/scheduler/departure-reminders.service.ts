import { Injectable, Logger, Optional } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { departureReminderKey } from '../events/customer-messages.rules';
import { dueDepartureReminderHours } from './departure-reminder-rules';
import { reminderIntervals } from './departure-schedule';

const BATCH = 200;

/**
 * Pre-departure reminders (TG-06). Reminders are stored when the ticket is issued (departure-schedule.ts); this job is the
 * safety net for sales issued before that existed or while reminders were off. For every ticketed sale whose FIRST departure is inside a reminder window, records
 * one `sale.departure_reminder` event. The key contains the departure time, so a rescheduled flight (SAL-08) gets a new
 * reminder and a repeated run gets none. Cancelled / refunded sales are never selected, and the delivery worker
 * re-checks the sale and departure right before sending, which covers cancellation after queueing.
 * Interval(s) and the on/off switch come from the Settings screen (TG-06, TPL-04). DEPARTURE_REMINDER_HOURS in the
 * environment still overrides them ("72,24,3", or "off" to disable) for operators.
 */
@Injectable()
export class DepartureRemindersService {
  private readonly log = new Logger(DepartureRemindersService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  async runDue(now = new Date(), limit = BATCH): Promise<{ checked: number; scheduled: number }> {
    const intervals = reminderIntervals(this.settings ? await this.settings.get() : null);
    if (!intervals.length) return { checked: 0, scheduled: 0 };
    const horizon = new Date(now.getTime() + Math.max(...intervals) * 3_600_000);

    const rows = await this.prisma.$queryRaw<Array<{ id: string; depart_at: Date }>>(Prisma.sql`
      SELECT s.id, f.depart_at
      FROM sales s
      JOIN LATERAL (SELECT depart_at FROM sale_segments g WHERE g.sale_id = s.id ORDER BY depart_at ASC LIMIT 1) f ON TRUE
      WHERE s.ticket_status = 'TICKET_ISSUED'
        AND f.depart_at > ${now} AND f.depart_at <= ${horizon}
      ORDER BY f.depart_at
      LIMIT ${limit}`);

    let scheduled = 0;
    for (const r of rows) {
      const hours = dueDepartureReminderHours(r.depart_at, now, intervals);
      if (hours === null) continue;
      const dedupeKey = `sale.${departureReminderKey(r.id, hours, r.depart_at.getTime())}`;
      try {
        if (await this.prisma.domainEvent.count({ where: { dedupeKey } })) continue;
        const sale = await this.prisma.sale.findUnique({
          where: { id: r.id },
          select: { id: true, reference: true, customerId: true, pnr: true, segments: { orderBy: { departAt: 'asc' }, take: 1, select: { origin: true, destination: true, airline: true, flightNo: true } } },
        });
        if (!sale) continue;
        const seg = sale.segments[0];
        await recordEvent(this.prisma, {
          type: EVENT.SALE_DEPARTURE_REMINDER,
          aggregateType: 'sales',
          aggregateId: sale.id,
          actorId: null,
          dedupeKey,
          payload: {
            saleId: sale.id,
            saleReference: sale.reference,
            customerId: sale.customerId,
            departAt: r.depart_at.toISOString(),
            route: seg ? `${seg.origin}-${seg.destination}` : '',
            hoursBefore: hours,
            airline: seg?.airline,
            flightNo: seg?.flightNo,
            pnr: sale.pnr ?? null,
          },
        });
        scheduled++;
      } catch (e) {
        structuredLog(this.log, 'error', 'departure reminder failed', { saleId: r.id, error: (e as Error).message });
      }
    }
    if (scheduled) structuredLog(this.log, 'log', 'departure reminders scheduled', { scheduled });
    return { checked: rows.length, scheduled };
  }
}
