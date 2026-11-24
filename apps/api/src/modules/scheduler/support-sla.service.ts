import { Injectable, Logger } from '@nestjs/common';
import { CasePriority, CaseStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { structuredLog } from '../../common/logging/structured-log';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';

export const SUPPORT_SLA_HOURS: Record<CasePriority, number> = {
  [CasePriority.URGENT]: 2,
  [CasePriority.HIGH]: 8,
  [CasePriority.MEDIUM]: 24,
  [CasePriority.LOW]: 48,
};

export const UNASSIGNED_ALERT_THRESHOLD_MINUTES = 30;

export interface SupportSlaScanResult {
  checked: number;
  unassignedAlerts: number;
  slaBreachAlerts: number;
}

/**
 * PHASE 4.7 — Support Case SLA & Unassigned Monitor Service
 *
 *  - Monitors open support cases against priority-based SLA response thresholds.
 *  - Dispatches SLA breach alerts to assigned agents and managers.
 *  - Dispatches unassigned case alerts when new cases remain unassigned > 30 minutes.
 *  - Idempotent: Uses daily deduplication keys to prevent spamming notifications.
 */
@Injectable()
export class SupportSlaService {
  private readonly log = new Logger(SupportSlaService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runSlaCheck(now = new Date(), limit = 100): Promise<SupportSlaScanResult> {
    const todayIso = now.toISOString().slice(0, 10);
    const result: SupportSlaScanResult = { checked: 0, unassignedAlerts: 0, slaBreachAlerts: 0 };

    // 1. Check for unassigned cases pending > 30 minutes
    const unassignedCutoff = new Date(now.getTime() - UNASSIGNED_ALERT_THRESHOLD_MINUTES * 60_000);
    const unassignedCases = await this.prisma.supportCase.findMany({
      where: {
        status: CaseStatus.OPEN,
        assignedTo: null,
        createdAt: { lte: unassignedCutoff },
      },
      select: {
        id: true,
        reference: true,
        customerId: true,
        subject: true,
        priority: true,
        createdAt: true,
        createdBy: true,
      },
      take: limit,
      orderBy: { createdAt: 'asc' },
    });

    result.checked += unassignedCases.length;

    for (const c of unassignedCases) {
      const dedupeKey = `support_case.unassigned:${c.id}:${todayIso}`;
      const exists = await this.prisma.domainEvent.count({ where: { dedupeKey } });
      if (exists) continue;

      const unassignedMinutes = Math.floor((now.getTime() - c.createdAt.getTime()) / 60_000);
      await recordEvent(this.prisma, {
        type: EVENT.SUPPORT_CASE_UNASSIGNED,
        aggregateType: 'support_cases',
        aggregateId: c.id,
        actorId: null,
        dedupeKey,
        payload: {
          caseId: c.id,
          caseNumber: c.reference,
          customerId: c.customerId,
          subject: c.subject,
          priority: c.priority,
          createdBy: c.createdBy,
          assignedTo: null,
          unassignedMinutes,
        },
      });
      result.unassignedAlerts++;
    }

    // 2. Check for SLA breaches on open cases
    const openCases = await this.prisma.supportCase.findMany({
      where: {
        status: { notIn: [CaseStatus.RESOLVED, CaseStatus.CLOSED] },
      },
      select: {
        id: true,
        reference: true,
        customerId: true,
        subject: true,
        priority: true,
        assignedTo: true,
        createdBy: true,
        createdAt: true,
        firstResponseAt: true,
      },
      take: limit,
      orderBy: { createdAt: 'asc' },
    });

    result.checked += openCases.length;

    for (const c of openCases) {
      const slaLimitHours = SUPPORT_SLA_HOURS[c.priority] ?? 24;
      const elapsedHours = (now.getTime() - c.createdAt.getTime()) / 3_600_000;

      // Breached if no first response and elapsed > limit
      const unrespondedBreach = !c.firstResponseAt && elapsedHours >= slaLimitHours;
      // Or overall resolution SLA (3x response SLA limit)
      const resolutionBreach = elapsedHours >= slaLimitHours * 3;

      if (unrespondedBreach || resolutionBreach) {
        const dedupeKey = `support_case.sla_breached:${c.id}:${todayIso}`;
        const exists = await this.prisma.domainEvent.count({ where: { dedupeKey } });
        if (exists) continue;

        await recordEvent(this.prisma, {
          type: EVENT.SUPPORT_CASE_SLA_BREACHED,
          aggregateType: 'support_cases',
          aggregateId: c.id,
          actorId: null,
          dedupeKey,
          payload: {
            caseId: c.id,
            caseNumber: c.reference,
            customerId: c.customerId,
            subject: c.subject,
            priority: c.priority,
            createdBy: c.createdBy,
            assignedTo: c.assignedTo,
            elapsedHours,
            slaLimitHours,
            unresponded: !c.firstResponseAt,
          },
        });
        result.slaBreachAlerts++;
      }
    }

    if (result.unassignedAlerts || result.slaBreachAlerts) {
      structuredLog(this.log, 'log', 'support case SLA scan completed', {
        unassignedAlerts: result.unassignedAlerts,
        slaBreachAlerts: result.slaBreachAlerts,
      });
    }

    return result;
  }

  /** Summary metrics for dashboards and health checks. */
  async getMetrics(now = new Date()): Promise<{ unassignedCount: number; overdueCount: number }> {
    const unassignedCutoff = new Date(now.getTime() - UNASSIGNED_ALERT_THRESHOLD_MINUTES * 60_000);

    const [unassignedCount, allOpen] = await Promise.all([
      this.prisma.supportCase.count({
        where: { status: CaseStatus.OPEN, assignedTo: null, createdAt: { lte: unassignedCutoff } },
      }),
      this.prisma.supportCase.findMany({
        where: { status: { notIn: [CaseStatus.RESOLVED, CaseStatus.CLOSED] } },
        select: { priority: true, createdAt: true, firstResponseAt: true },
      }),
    ]);

    let overdueCount = 0;
    for (const c of allOpen) {
      const slaLimitHours = SUPPORT_SLA_HOURS[c.priority] ?? 24;
      const elapsedHours = (now.getTime() - c.createdAt.getTime()) / 3_600_000;
      if (!c.firstResponseAt && elapsedHours >= slaLimitHours) overdueCount++;
      else if (elapsedHours >= slaLimitHours * 3) overdueCount++;
    }

    return { unassignedCount, overdueCount };
  }
}
