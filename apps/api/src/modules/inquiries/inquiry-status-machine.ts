import { InquiryStatus, UserRole } from '@prisma/client';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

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
  CLOSED: [InquiryStatus.IN_PROGRESS],    // Manager / Admin only reopen
  CANCELLED: [InquiryStatus.IN_PROGRESS], // Manager / Admin only reopen
};

export function validateInquiryTransition(
  currentStatus: InquiryStatus,
  targetStatus: InquiryStatus,
  userRole: UserRole,
): void {
  // Check if same status
  if (currentStatus === targetStatus) {
    return;
  }

  // Reopening from CLOSED or CANCELLED requires Manager or Admin
  if (
    (currentStatus === InquiryStatus.CLOSED || currentStatus === InquiryStatus.CANCELLED) &&
    targetStatus === InquiryStatus.IN_PROGRESS
  ) {
    if (userRole !== UserRole.MANAGER && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Only a Manager or Administrator can reopen closed or cancelled inquiries',
      );
    }
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(targetStatus)) {
    throw new BadRequestException(
      `Invalid inquiry status transition from ${currentStatus} to ${targetStatus} (INQ-06)`,
    );
  }
}

