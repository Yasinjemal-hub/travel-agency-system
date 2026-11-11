import { TicketStatus } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';

/**
 * Derived Payment Status (SAL-03)
 * Calculated dynamically from payments to avoid drift
 */
export type DerivedPaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';

export function calculatePaymentStatus(
  amountDue: number,
  totalPaid: number,
): DerivedPaymentStatus {
  if (totalPaid <= 0) {
    return 'UNPAID';
  }
  if (totalPaid < amountDue) {
    return 'PARTIALLY_PAID';
  }
  if (totalPaid === amountDue) {
    return 'PAID';
  }
  return 'OVERPAID';
}

/**
 * Table 3.3a – Ticket status transitions
 * Pure function with no database dependencies for fast, cheap testing (MNT-02)
 */
export const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  RESERVED: [
    TicketStatus.PAYMENT_PENDING,
    TicketStatus.PAID,
    TicketStatus.CANCELLED,
  ],
  PAYMENT_PENDING: [
    TicketStatus.PAID,
    TicketStatus.CANCELLED,
  ],
  PAID: [
    TicketStatus.TICKET_ISSUED,
    TicketStatus.CANCELLED,
    TicketStatus.REFUNDED,
  ],
  TICKET_ISSUED: [
    TicketStatus.TRAVEL_COMPLETED,
    TicketStatus.CANCELLED,
    TicketStatus.REFUNDED,
  ],
  TRAVEL_COMPLETED: [
    TicketStatus.REFUNDED, // Final otherwise
  ],
  CANCELLED: [
    TicketStatus.REFUNDED, // Only if a payment exists
  ],
  REFUNDED: [], // Final
};

export function validateTicketTransition(
  currentStatus: TicketStatus,
  targetStatus: TicketStatus,
  hasPayment: boolean = false,
  hasRefund: boolean = false,
): void {
  if (currentStatus === targetStatus) return;

  // CANCELLED -> REFUNDED only allowed if a payment exists
  if (currentStatus === TicketStatus.CANCELLED && targetStatus === TicketStatus.REFUNDED) {
    if (!hasPayment) {
      throw new BadRequestException(
        'Cannot mark cancelled sale as Refunded without any existing payment (SAL-04)',
      );
    }
  }

  // Moving to REFUNDED requires a refund entry (SAL-04)
  if (targetStatus === TicketStatus.REFUNDED && !hasRefund) {
    throw new BadRequestException(
      'Transition to Refunded requires an existing refund payment entry (SAL-04)',
    );
  }

  const allowed = ALLOWED_TICKET_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(targetStatus)) {
    throw new BadRequestException(
      `Invalid ticket status transition from ${currentStatus} to ${targetStatus} (SAL-06)`,
    );
  }
}

