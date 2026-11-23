import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { AWAITING_RESPONSE_STATUSES } from '../inquiries/inquiry-status-machine';

/** The customer hears from us this long after submitting an inquiry nobody has answered yet. */
export const CUSTOMER_FOLLOW_UP_AFTER_MS = 24 * 3_600_000;
/**
 * Inquiries older than this are never picked up. It covers scheduler downtime of up to two days, and it stops the first run
 * after deployment from e-mailing every old open inquiry in the database.
 */
export const CUSTOMER_FOLLOW_UP_WINDOW_MS = 72 * 3_600_000;
const BATCH = 200;

/** One follow-up per inquiry, ever: the key has no time in it, so re-runs and retries never send a second one. */
export const customerFollowUpKey = (inquiryId: string) => `inquiry.customer_follow_up:${inquiryId}`;

/**
 * Inquiry follow-up e-mail to the CUSTOMER: 24 h after submission, for an inquiry that is still unanswered (no response
 * recorded, still in an awaiting-response status) and has not been converted into a sale. It only records an event; the
 * dispatcher queues the e-mail and the delivery worker checks the inquiry again right before sending, so an answer given
 * in between cancels it. Set CUSTOMER_FOLLOW_UP_EMAIL=off to disable.
 */
@Injectable()
export class CustomerFollowUpsService {
  private readonly log = new Logger(CustomerFollowUpsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runDue(now = new Date(), limit = BATCH): Promise<{ checked: number; scheduled: number }> {
    if (process.env.CUSTOMER_FOLLOW_UP_EMAIL?.trim().toLowerCase() === 'off') return { checked: 0, scheduled: 0 };

    const due = await this.prisma.inquiry.findMany({
      where: {
        createdAt: { lte: new Date(now.getTime() - CUSTOMER_FOLLOW_UP_AFTER_MS), gt: new Date(now.getTime() - CUSTOMER_FOLLOW_UP_WINDOW_MS) },
        respondedAt: null,
        sale: { is: null },
        status: { in: [...AWAITING_RESPONSE_STATUSES] },
      },
      select: { id: true, reference: true, customerId: true, origin: true, destination: true, assignedTo: true, createdBy: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    let scheduled = 0;
    for (const i of due) {
      const dedupeKey = customerFollowUpKey(i.id);
      try {
        if (await this.prisma.domainEvent.count({ where: { dedupeKey } })) continue;
        await recordEvent(this.prisma, {
          type: EVENT.INQUIRY_CUSTOMER_FOLLOW_UP,
          aggregateType: 'inquiries',
          aggregateId: i.id,
          actorId: null,
          dedupeKey,
          payload: { inquiryId: i.id, reference: i.reference, customerId: i.customerId, origin: i.origin, destination: i.destination, assignedTo: i.assignedTo, createdBy: i.createdBy },
        });
        scheduled++;
      } catch (e) {
        // one bad row must not stop the others; the next run tries it again
        structuredLog(this.log, 'error', 'customer follow-up could not be scheduled', { inquiryId: i.id, error: (e as Error).message });
      }
    }
    if (scheduled) structuredLog(this.log, 'log', 'customer follow-ups scheduled', { scheduled });
    return { checked: due.length, scheduled };
  }
}
