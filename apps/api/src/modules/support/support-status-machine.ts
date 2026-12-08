import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CaseStatus, UserRole } from '@prisma/client';

/** Support case status transitions. Pure (no I/O) so it is cheap to unit-test. */
export const ALLOWED_TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  OPEN: [CaseStatus.IN_PROGRESS, CaseStatus.WAITING_FOR_CUSTOMER, CaseStatus.RESOLVED, CaseStatus.CLOSED], // "New"; becomes ASSIGNED through assignment
  ASSIGNED: [CaseStatus.IN_PROGRESS, CaseStatus.WAITING_FOR_CUSTOMER, CaseStatus.RESOLVED, CaseStatus.CLOSED],
  IN_PROGRESS: [CaseStatus.WAITING_FOR_CUSTOMER, CaseStatus.RESOLVED, CaseStatus.CLOSED],
  WAITING_FOR_CUSTOMER: [CaseStatus.IN_PROGRESS, CaseStatus.RESOLVED, CaseStatus.CLOSED],
  RESOLVED: [CaseStatus.IN_PROGRESS, CaseStatus.CLOSED], // IN_PROGRESS = the customer says it is not fixed
  CLOSED: [CaseStatus.IN_PROGRESS], // manager / admin only
};

/** Statuses in which the case counts as finished: it carries a resolvedAt (a DB CHECK keeps them in step). */
export const FINISHED_STATUSES: readonly CaseStatus[] = [CaseStatus.RESOLVED, CaseStatus.CLOSED];

/** Statuses that need somebody to own the case. */
export const OWNER_REQUIRED_STATUSES: readonly CaseStatus[] = [
  CaseStatus.IN_PROGRESS,
  CaseStatus.WAITING_FOR_CUSTOMER,
  CaseStatus.RESOLVED,
];

export const isFinished = (s: CaseStatus) => FINISHED_STATUSES.includes(s);

/** A closed case is read-only until a manager reopens it. */
export const isClosed = (s: CaseStatus) => s === CaseStatus.CLOSED;

export function validateCaseTransition(from: CaseStatus, to: CaseStatus, role: UserRole): void {
  if (from === to) return;
  if (from === CaseStatus.CLOSED && to === CaseStatus.IN_PROGRESS && role !== UserRole.MANAGER && role !== UserRole.ADMIN) {
    throw new ForbiddenException({ code: 'REOPEN_FORBIDDEN', message: 'Only a Manager or Administrator can reopen a closed support case' });
  }
  // SUP-03: Closed is set by a manager (or an administrator), or automatically some days after Resolved.
  if (to === CaseStatus.CLOSED && role !== UserRole.MANAGER && role !== UserRole.ADMIN) {
    throw new ForbiddenException({ code: 'CLOSE_FORBIDDEN', message: 'Only a Manager or Administrator can close a support case; mark it Resolved instead' });
  }
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new BadRequestException({
      code: 'INVALID_STATUS_TRANSITION',
      message: `Invalid support case status transition from ${from} to ${to}`,
      fields: { from, to, allowed },
    });
  }
}

/** Whole minutes between two instants; null while either is missing. Never negative. */
export function minutesBetween(from: Date | null | undefined, to: Date | null | undefined): number | null {
  if (!from || !to) return null;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
}
