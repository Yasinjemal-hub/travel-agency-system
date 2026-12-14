import { Prisma, TicketStatus, UserRole } from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;

/** decimal(12,2) upper bound */
export const MAX_MONEY = new D('9999999999.99');

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

/** A well-formed request that the sale's present state does not allow. */
const conflict = (code: string, message: string, fields?: Record<string, unknown>) =>
  new ConflictException({ code, message, ...(fields ? { fields } : {}) });

// ───────────────────────── money (SAL-01, SAL-10) ─────────────────────────

export interface SaleMoneyInput {
  subtotal: Prisma.Decimal.Value;
  serviceFee?: Prisma.Decimal.Value | null;
  discount?: Prisma.Decimal.Value | null;
  taxRate?: Prisma.Decimal.Value | null;
}

export interface SaleTotals {
  subtotal: Dec;
  serviceFee: Dec;
  discount: Dec;
  taxRate: Dec;
  taxAmount: Dec;
  amountDue: Dec;
}

/**
 * The only place a sale total is calculated. Exact decimal arithmetic (never JS floats):
 *   taxable   = subtotal + serviceFee - discount
 *   taxAmount = taxable x taxRate / 100, rounded half-up to 2 decimals
 *   amountDue = taxable + taxAmount
 * The database CHECK chk_sales_total enforces the same identity.
 */
export function computeSaleTotals(input: SaleMoneyInput): SaleTotals {
  const subtotal = new D(input.subtotal);
  const serviceFee = new D(input.serviceFee ?? 0);
  const discount = new D(input.discount ?? 0);
  const taxRate = new D(input.taxRate ?? 0);

  for (const [name, v] of [['subtotal', subtotal], ['serviceFee', serviceFee], ['discount', discount], ['taxRate', taxRate]] as const) {
    if (v.isNegative()) throw bad('INVALID_AMOUNT', `${name} cannot be negative`);
    if (v.decimalPlaces() > 2) throw bad('INVALID_AMOUNT', `${name} can have at most 2 decimal places`);
  }
  if (taxRate.gt(100)) throw bad('INVALID_TAX_RATE', 'taxRate is a percentage between 0 and 100');

  const gross = subtotal.add(serviceFee);
  if (discount.gt(gross)) {
    throw bad('DISCOUNT_TOO_LARGE', `Discount ${discount.toFixed(2)} exceeds subtotal + service fee ${gross.toFixed(2)}`);
  }

  const taxable = gross.sub(discount);
  const taxAmount = taxable.mul(taxRate).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);
  const amountDue = taxable.add(taxAmount);
  if (amountDue.gt(MAX_MONEY)) throw bad('AMOUNT_TOO_LARGE', 'Total amount is too large');

  return { subtotal, serviceFee, discount, taxRate, taxAmount, amountDue };
}

// ───────────────────────── payment status (SAL-03, used by Payment Management later) ─────────────────────────

export type DerivedPaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';

export function calculatePaymentStatus(amountDue: Prisma.Decimal.Value, totalPaid: Prisma.Decimal.Value): DerivedPaymentStatus {
  const due = new D(amountDue);
  const paid = new D(totalPaid);
  if (paid.lte(0)) return 'UNPAID';
  if (paid.lt(due)) return 'PARTIALLY_PAID';
  if (paid.eq(due)) return 'PAID';
  return 'OVERPAID';
}

// ───────────────────────── Table 3.3a – Ticket status transitions ─────────────────────────

export const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  RESERVED: [TicketStatus.PAYMENT_PENDING, TicketStatus.PAID, TicketStatus.CANCELLED],
  PAYMENT_PENDING: [TicketStatus.PAID, TicketStatus.CANCELLED],
  PAID: [TicketStatus.TICKET_ISSUED, TicketStatus.CANCELLED, TicketStatus.REFUNDED],
  TICKET_ISSUED: [TicketStatus.TRAVEL_COMPLETED, TicketStatus.CANCELLED, TicketStatus.REFUNDED],
  TRAVEL_COMPLETED: [TicketStatus.REFUNDED], // Final otherwise
  CANCELLED: [TicketStatus.REFUNDED], // Only if a payment exists
  REFUNDED: [], // Final
};

/** Statuses in which the price, currency, date and travel details may still change. */
export const EDITABLE_SALE_STATUSES: readonly TicketStatus[] = [TicketStatus.RESERVED, TicketStatus.PAYMENT_PENDING];

/** No further changes except notes. */
/** Paid for and not cancelled: the dashboard's "confirmed sales". */
export const CONFIRMED_SALE_STATUSES: readonly TicketStatus[] = [TicketStatus.PAID, TicketStatus.TICKET_ISSUED, TicketStatus.TRAVEL_COMPLETED];

export const CLOSED_SALE_STATUSES: readonly TicketStatus[] = [TicketStatus.CANCELLED, TicketStatus.REFUNDED];

/**
 * Targets that are never set by hand through PATCH /sales/:id/status, because the SRS ties them to
 * evidence that must exist first (payments, ticket numbers, refund entries).
 */
export const EVIDENCE_REQUIRED: Partial<Record<TicketStatus, { code: string; message: string }>> = {
  PAID: {
    code: 'PAID_IS_AUTOMATIC',
    message: 'A sale becomes Paid automatically when recorded payments reach the amount due (SAL-03)',
  },
  TICKET_ISSUED: {
    code: 'ISSUE_REQUIRES_TICKETS',
    message: 'Issuing requires a ticket number for every passenger, a PNR and the issue date (SAL-07)',
  },
};

/** Cancelling once money has moved or tickets exist is a manager decision. */
export const CANCEL_NEEDS_MANAGER: readonly TicketStatus[] = [TicketStatus.PAID, TicketStatus.TICKET_ISSUED];

export function validateTicketTransition(
  currentStatus: TicketStatus,
  targetStatus: TicketStatus,
  hasPayment = false,
  hasRefund = false,
  role?: UserRole,
): void {
  if (currentStatus === targetStatus) return;

  const allowed = ALLOWED_TICKET_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(targetStatus)) {
    throw conflict('INVALID_STATUS_TRANSITION', `Invalid ticket status transition from ${currentStatus} to ${targetStatus} (SAL-06)`, {
      from: currentStatus,
      to: targetStatus,
      allowed: allowed ?? [],
    });
  }

  // CANCELLED -> REFUNDED only allowed if a payment exists
  if (currentStatus === TicketStatus.CANCELLED && targetStatus === TicketStatus.REFUNDED && !hasPayment) {
    throw conflict('REFUND_WITHOUT_PAYMENT', 'Cannot mark a cancelled sale Refunded: it has no payment (SAL-04)');
  }

  // Moving to REFUNDED requires a refund entry (SAL-04)
  if (targetStatus === TicketStatus.REFUNDED && !hasRefund) {
    throw bad('REFUND_ENTRY_REQUIRED', 'Refunded requires a refund payment entry (SAL-04)');
  }

  if (
    targetStatus === TicketStatus.CANCELLED &&
    role &&
    (CANCEL_NEEDS_MANAGER.includes(currentStatus) || hasPayment) &&
    role !== UserRole.MANAGER &&
    role !== UserRole.ADMIN
  ) {
    throw new ForbiddenException({
      code: 'CANCEL_NEEDS_MANAGER',
      message: 'Only a Manager or Administrator can cancel a sale that is paid, issued or has payments',
    });
  }
}
