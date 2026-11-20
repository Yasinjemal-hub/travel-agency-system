import { Injectable, Logger } from '@nestjs/common';
import { InquiryStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';

/** A follow-up that became due longer ago than this is no longer news (the agent has long since seen it in the list). */
const LOOKBACK_DAYS = 14;
const BATCH = 200;

/**
 * Tells an inquiry's owner that a follow-up they scheduled is now due (INQ-08). One `inquiry.follow_up_due` event per
 * (inquiry, follow-up time): the key contains the time, so running every few minutes announces each follow-up exactly
 * once, and rescheduling it announces the new time again. The inquiry itself is never modified.
 */
@Injectable()
export class FollowUpsService {
  private readonly log = new Logger(FollowUpsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runDue(now = new Date(), limit = BATCH): Promise<{ checked: number; announced: number }> {
    const due = await this.prisma.inquiry.findMany({
      where: {
        nextFollowUpAt: { lte: now, gte: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000) },
        assignedTo: { not: null },
        status: { notIn: [InquiryStatus.CONVERTED_TO_SALE, InquiryStatus.CLOSED, InquiryStatus.CANCELLED] },
      },
      select: { id: true, reference: true, customerId: true, origin: true, destination: true, assignedTo: true, createdBy: true, nextFollowUpAt: true },
      orderBy: { nextFollowUpAt: 'asc' },
      take: limit,
    });

    let announced = 0;
    for (const i of due) {
      const key = `inquiry.follow_up_due:${i.id}:${i.nextFollowUpAt!.getTime()}`;
      const exists = await this.prisma.domainEvent.count({ where: { dedupeKey: key } });
      if (exists) continue;
      await recordEvent(this.prisma, {
        type: EVENT.INQUIRY_FOLLOW_UP_DUE,
        aggregateType: 'inquiries',
        aggregateId: i.id,
        actorId: null,
        dedupeKey: key,
        payload: {
          inquiryId: i.id,
          reference: i.reference,
          customerId: i.customerId,
          origin: i.origin,
          destination: i.destination,
          assignedTo: i.assignedTo,
          createdBy: i.createdBy,
          nextFollowUpAt: i.nextFollowUpAt!.toISOString(),
        },
      });
      announced++;
    }
    if (announced) structuredLog(this.log, 'log', 'follow-ups announced', { announced });
    return { checked: due.length, announced };
  }
}
