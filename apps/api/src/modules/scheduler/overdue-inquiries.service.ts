import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { InquiryStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { auditTime } from '../../common/utils/audit-time';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { AWAITING_RESPONSE_STATUSES, isClosedStatus } from '../inquiries/inquiry-status-machine';
import { INQUIRY_LOOKBACK_DAYS, INQUIRY_OVERDUE_HOURS } from './scheduler.constants';

export interface OverdueDetectionResult {
  checked: number;
  overdueCount: number;
  announced: number;
}

export interface InquiryFollowUpSummary {
  inquiryId: string;
  reference: string;
  status: InquiryStatus;
  assignedTo: string | null;
  nextFollowUpAt: Date | null;
  isOverdue: boolean;
  overdueHours: number;
}

const bad = (code: string, message: string) => new BadRequestException({ code, message });

/**
 * PHASE 4.6 — Overdue Inquiries & Follow-up Tracking Service
 *
 *  - Detects overdue inquiries where response SLA has breached or nextFollowUpAt has passed.
 *  - Notifies assigned sales agent and management.
 *  - Supports follow-up rescheduling with validation, audit logging, and domain event dispatch.
 *  - Supports cancellation of follow-up reminders when an inquiry is converted, closed, or cancelled.
 */
@Injectable()
export class OverdueInquiriesService {
  private readonly log = new Logger(OverdueInquiriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  /** INQ-08: the response SLA from Settings (default 2 hours); without settings (unit tests) the constant. */
  private async overdueHours(): Promise<number> {
    const h = this.settings ? (await this.settings.get()).inquiryOverdueHours : INQUIRY_OVERDUE_HOURS;
    return h > 0 ? h : INQUIRY_OVERDUE_HOURS;
  }

  /**
   * Scans inquiries to detect overdue status and notify staff.
   */
  async detectAndAnnounceOverdue(now = new Date(), limit = 200): Promise<OverdueDetectionResult> {
    const slaDeadline = new Date(now.getTime() - (await this.overdueHours()) * 3_600_000);
    const lookbackHorizon = new Date(now.getTime() - INQUIRY_LOOKBACK_DAYS * 86_400_000);

    // Candidates: Awaiting response past SLA or past nextFollowUpAt
    const candidates = await this.prisma.inquiry.findMany({
      where: {
        createdAt: { gte: lookbackHorizon },
        status: { notIn: [InquiryStatus.CONVERTED_TO_SALE, InquiryStatus.CLOSED, InquiryStatus.CANCELLED] },
        OR: [
          // SLA breached: created > 24 hours ago with no response
          {
            status: { in: [...AWAITING_RESPONSE_STATUSES] },
            respondedAt: null,
            createdAt: { lte: slaDeadline },
          },
          // Follow-up scheduled time has passed
          {
            nextFollowUpAt: { lte: now },
          },
        ],
      },
      select: {
        id: true,
        reference: true,
        customerId: true,
        origin: true,
        destination: true,
        assignedTo: true,
        createdBy: true,
        createdAt: true,
        nextFollowUpAt: true,
        status: true,
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    let announced = 0;
    for (const inq of candidates) {
      // Deduplication key per inquiry per day
      const todayIso = now.toISOString().slice(0, 10);
      const dedupeKey = `inquiry.overdue:${inq.id}:${todayIso}`;

      const exists = await this.prisma.domainEvent.count({ where: { dedupeKey } });
      if (exists) continue;

      await recordEvent(this.prisma, {
        type: EVENT.INQUIRY_OVERDUE,
        aggregateType: 'inquiries',
        aggregateId: inq.id,
        actorId: null,
        dedupeKey,
        payload: {
          inquiryId: inq.id,
          reference: inq.reference,
          customerId: inq.customerId,
          origin: inq.origin,
          destination: inq.destination,
          assignedTo: inq.assignedTo,
          createdBy: inq.createdBy,
          nextFollowUpAt: inq.nextFollowUpAt ? inq.nextFollowUpAt.toISOString() : null,
        },
      });
      announced++;
    }

    if (announced) {
      structuredLog(this.log, 'log', 'overdue inquiries announced', { announced, checked: candidates.length });
    }
    return { checked: candidates.length, overdueCount: candidates.length, announced };
  }

  /**
   * Reschedules an inquiry's follow-up timestamp.
   * Cancels/supersedes any previous scheduled event and creates an audit entry.
   */
  async reschedule(
    inquiryId: string,
    nextFollowUpAt: string | Date,
    reason?: string,
    actor: { id: string; role: string; ipAddress?: string | null } = { id: 'system', role: 'SYSTEM' },
  ) {
    const targetDate = typeof nextFollowUpAt === 'string' ? new Date(nextFollowUpAt) : nextFollowUpAt;
    if (isNaN(targetDate.getTime()) || targetDate.getTime() <= Date.now()) {
      throw bad('INVALID_FOLLOW_UP_TIME', 'Follow-up time must be a valid date in the future');
    }

    return this.prisma.$transaction(async (tx) => {
      const before = await tx.inquiry.findUnique({ where: { id: inquiryId } });
      if (!before) throw new NotFoundException(`Inquiry ${inquiryId} not found`);
      if (isClosedStatus(before.status)) {
        throw bad('INQUIRY_CLOSED', `Cannot reschedule follow-up on a ${before.status} inquiry`);
      }

      const updated = await tx.inquiry.update({
        where: { id: inquiryId },
        data: { nextFollowUpAt: targetDate },
      });

      // Audit trail
      await tx.auditLog.create({
        data: {
          userId: actor.id !== 'system' ? actor.id : null,
          action: 'FOLLOW_UP_RESCHEDULED',
          entityType: 'inquiries',
          entityId: inquiryId,
          before: JSON.stringify({ nextFollowUpAt: before.nextFollowUpAt }),
          after: JSON.stringify({ nextFollowUpAt: updated.nextFollowUpAt, reason: reason?.trim() || 'Rescheduled' }),
          ipAddress: actor.ipAddress || null,
          createdAt: auditTime(),
        },
      });

      // Emit domain event for the new follow-up time
      await recordEvent(tx, {
        type: EVENT.INQUIRY_FOLLOW_UP_SCHEDULED,
        aggregateType: 'inquiries',
        aggregateId: inquiryId,
        actorId: actor.id !== 'system' ? actor.id : null,
        payload: {
          inquiryId: updated.id,
          reference: updated.reference,
          customerId: updated.customerId,
          origin: updated.origin,
          destination: updated.destination,
          assignedTo: updated.assignedTo,
          createdBy: updated.createdBy,
          nextFollowUpAt: updated.nextFollowUpAt!.toISOString(),
        },
      });

      return {
        id: updated.id,
        reference: updated.reference,
        nextFollowUpAt: updated.nextFollowUpAt,
        status: updated.status,
      };
    });
  }

  /**
   * Cancels follow-up reminders when an inquiry is closed, converted, or cancelled.
   */
  async cancelFollowUp(
    inquiryId: string,
    reason = 'Inquiry resolved or cancelled',
    actor: { id: string; role: string; ipAddress?: string | null } = { id: 'system', role: 'SYSTEM' },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.inquiry.findUnique({ where: { id: inquiryId } });
      if (!before) return null;
      if (!before.nextFollowUpAt) return before;

      const updated = await tx.inquiry.update({
        where: { id: inquiryId },
        data: { nextFollowUpAt: null },
      });

      await tx.auditLog.create({
        data: {
          userId: actor.id !== 'system' ? actor.id : null,
          action: 'FOLLOW_UP_CANCELLED',
          entityType: 'inquiries',
          entityId: inquiryId,
          before: JSON.stringify({ nextFollowUpAt: before.nextFollowUpAt }),
          after: JSON.stringify({ nextFollowUpAt: null, reason }),
          ipAddress: actor.ipAddress || null,
          createdAt: auditTime(),
        },
      });

      return updated;
    });
  }

  /**
   * Returns follow-up summary metrics for operational dashboards.
   */
  async getSummary(now = new Date()): Promise<{ totalDue: number; totalOverdue: number }> {
    const [totalDue, totalOverdue] = await Promise.all([
      this.prisma.inquiry.count({
        where: {
          nextFollowUpAt: { lte: now },
          status: { notIn: [InquiryStatus.CONVERTED_TO_SALE, InquiryStatus.CLOSED, InquiryStatus.CANCELLED] },
        },
      }),
      this.prisma.inquiry.count({
        where: {
          status: { in: [...AWAITING_RESPONSE_STATUSES] },
          respondedAt: null,
          createdAt: { lte: new Date(now.getTime() - (await this.overdueHours()) * 3_600_000) },
        },
      }),
    ]);

    return { totalDue, totalOverdue };
  }
}
