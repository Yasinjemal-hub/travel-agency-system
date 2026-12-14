import { InquiryStatus, UserRole } from '@prisma/client';
import { ConflictException, ForbiddenException } from '@nestjs/common';

/**
 * Table 3.2a – Inquiry status transitions
 * Pure function with no database dependencies for fast, cheap testing (MNT-02)
 */
export const ALLOWED_TRANSITIONS: Record<InquiryStatus, InquiryStatus[]> = {
  NEW: [InquiryStatus.ASSIGNED, InquiryStatus.CANCELLED],
  ASSIGNED: [InquiryStatus.IN_PROGRESS, InquiryStatus.CANCELLED],
  IN_PROGRESS: [InquiryStatus.PRICE_CONFIRMED, InquiryStatus.CANCELLED],
  PRICE_CONFIRMED: [
    InquiryStatus.RESPONSE_SENT,
    InquiryStatus.IN_PROGRESS,
    InquiryStatus.CANCELLED,
  ],
  RESPONSE_SENT: [
    InquiryStatus.CONVERTED_TO_SALE,
    InquiryStatus.IN_PROGRESS,
    InquiryStatus.CLOSED,
    InquiryStatus.CANCELLED,
  ],
  CONVERTED_TO_SALE: [], // Final state
  CLOSED: [InquiryStatus.IN_PROGRESS],    // Manager only: reopen
  CANCELLED: [InquiryStatus.IN_PROGRESS], // Manager only: reopen
};

/** No further work (edits, options, assignment) until a manager reopens it; CONVERTED_TO_SALE never reopens. */
export const CLOSED_STATUSES: readonly InquiryStatus[] = [
  InquiryStatus.CONVERTED_TO_SALE,
  InquiryStatus.CLOSED,
  InquiryStatus.CANCELLED,
];

/** Statuses in which the customer is still waiting for a first response (INQ-08 overdue flag). */
export const AWAITING_RESPONSE_STATUSES: readonly InquiryStatus[] = [
  InquiryStatus.NEW,
  InquiryStatus.ASSIGNED,
  InquiryStatus.IN_PROGRESS,
  InquiryStatus.PRICE_CONFIRMED,
];

export function isClosedStatus(status: InquiryStatus): boolean {
  return CLOSED_STATUSES.includes(status);
}

export function validateInquiryTransition(
  currentStatus: InquiryStatus,
  targetStatus: InquiryStatus,
  userRole: UserRole,
): void {
  // Check if same status
  if (currentStatus === targetStatus) {
    return;
  }

  // Table 3.2a: reopening a closed or cancelled inquiry is "manager only", so an administrator is refused too
  if (
    (currentStatus === InquiryStatus.CLOSED || currentStatus === InquiryStatus.CANCELLED) &&
    targetStatus === InquiryStatus.IN_PROGRESS
  ) {
    if (userRole !== UserRole.MANAGER) {
      throw new ForbiddenException({ code: 'REOPEN_MANAGER_ONLY', message: 'Only a manager can reopen a closed or cancelled inquiry' });
    }
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(targetStatus)) {
    throw new ConflictException({
      code: 'INVALID_STATUS_TRANSITION',
      message: `Invalid inquiry status transition from ${currentStatus} to ${targetStatus} (INQ-06)`,
      fields: { from: currentStatus, to: targetStatus, allowed: allowed ?? [] },
    });
  }
}

/**
 * Table 3.2a trigger "First option saved": the steps that take an inquiry to PRICE_CONFIRMED when an
 * option is recorded. Each step is a legal transition, so history shows the real path
 * (e.g. RESPONSE_SENT -> IN_PROGRESS "asks for new options" -> PRICE_CONFIRMED).
 * Returns null when options cannot be recorded in this status.
 */
export function stepsToPriceConfirmed(status: InquiryStatus): InquiryStatus[] | null {
  switch (status) {
    case InquiryStatus.ASSIGNED:
      return [InquiryStatus.IN_PROGRESS, InquiryStatus.PRICE_CONFIRMED];
    case InquiryStatus.IN_PROGRESS:
      return [InquiryStatus.PRICE_CONFIRMED];
    case InquiryStatus.PRICE_CONFIRMED:
      return [];
    case InquiryStatus.RESPONSE_SENT:
      return [InquiryStatus.IN_PROGRESS, InquiryStatus.PRICE_CONFIRMED];
    default:
      return null; // NEW (unassigned) or closed
  }
}
