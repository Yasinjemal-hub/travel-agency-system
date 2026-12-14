import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, PaymentStatus } from '@prisma/client';
import { MAX_MONEY, calculatePaymentStatus, DerivedPaymentStatus } from '../sales/sale-status-machine';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

// ───────────────────────── methods ─────────────────────────

/** Every method the database accepts (chk_payments_method). Adding one needs a migration. */
export const ALL_PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER'] as const;
export type PaymentMethod = (typeof ALL_PAYMENT_METHODS)[number];

/**
 * The methods this agency currently accepts. Configurable without a deploy of code:
 * PAYMENT_ENABLED_METHODS="CASH,BANK_TRANSFER,MOBILE_MONEY" (default: all). Unknown names are ignored.
 */
export function enabledPaymentMethods(env: string | undefined = process.env.PAYMENT_ENABLED_METHODS): PaymentMethod[] {
  if (!env || !env.trim()) return [...ALL_PAYMENT_METHODS];
  const wanted = env.split(',').map((m) => m.trim().toUpperCase());
  const enabled = ALL_PAYMENT_METHODS.filter((m) => wanted.includes(m));
  return enabled.length ? enabled : [...ALL_PAYMENT_METHODS];
}

export function assertMethodEnabled(method: string, enabled = enabledPaymentMethods()) {
  if (!enabled.includes(method as PaymentMethod)) {
    throw bad('PAYMENT_METHOD_DISABLED', `Payment method ${method} is not enabled`, { enabledMethods: enabled });
  }
}

// ───────────────────────── status transitions ─────────────────────────

/**
 * PENDING is the only open state. CONFIRMED money is never edited or cancelled: it is reversed by a
 * refund, which is a new row. FAILED, CANCELLED and REFUNDED are final. The database trigger
 * payments_guard enforces the same table.
 */
export const ALLOWED_PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  PENDING: [PaymentStatus.CONFIRMED, PaymentStatus.FAILED, PaymentStatus.CANCELLED],
  CONFIRMED: [PaymentStatus.REFUNDED],
  FAILED: [],
  CANCELLED: [],
  REFUNDED: [],
};

/** Targets PATCH /payments/:id/status accepts. REFUNDED is reached only through POST /payments/:id/refund. */
export const MANUAL_STATUS_TARGETS = [PaymentStatus.CONFIRMED, PaymentStatus.FAILED, PaymentStatus.CANCELLED] as const;

/** Moving to these statuses must be explained; the reason is kept in the audit trail. */
export const REASON_REQUIRED: readonly PaymentStatus[] = [PaymentStatus.FAILED, PaymentStatus.CANCELLED];

export function validatePaymentTransition(from: PaymentStatus, to: PaymentStatus, reference?: string): void {
  if (to === PaymentStatus.REFUNDED) {
    throw bad('USE_REFUND_ENDPOINT', 'A payment becomes Refunded only through POST /payments/:id/refund');
  }
  if (!ALLOWED_PAYMENT_TRANSITIONS[from].includes(to)) {
    throw new ConflictException({
      code: 'INVALID_PAYMENT_TRANSITION',
      message: `Payment ${reference ?? ''} is ${from}; it cannot become ${to}`.replace(/\s+/g, ' '),
      fields: { from, to, allowed: ALLOWED_PAYMENT_TRANSITIONS[from] },
    });
  }
}

export function assertReason(reason: string | undefined | null, status: PaymentStatus) {
  if (REASON_REQUIRED.includes(status) && !reason?.trim()) {
    throw bad('REASON_REQUIRED', `A reason is required to mark a payment ${status}`);
  }
}

// ───────────────────────── amounts ─────────────────────────

/** Parses a client amount: positive, at most 2 decimals, within decimal(12,2). Never a float calculation. */
export function parsePositiveAmount(value: Prisma.Decimal.Value, field = 'amount'): Dec {
  let amount: Dec;
  try {
    amount = new D(value);
  } catch {
    throw bad('INVALID_AMOUNT', `${field} must be a number`);
  }
  if (!amount.isFinite() || amount.lte(0)) throw bad('INVALID_AMOUNT', `${field} must be greater than zero`);
  if (amount.decimalPlaces() > 2) throw bad('INVALID_AMOUNT', `${field} can have at most 2 decimal places`);
  if (amount.gt(MAX_MONEY)) throw bad('AMOUNT_TOO_LARGE', `${field} is too large`);
  return amount;
}

/** Bank / card / mobile-money references are case-insensitive identifiers: store them canonically. */
export function normalizeTransactionReference(value: string | null | undefined): string | null {
  const v = value?.trim().toUpperCase();
  return v ? v : null;
}

// ───────────────────────── balance ─────────────────────────

/**
 * Which rows count as money actually received (never client-supplied, never PENDING/FAILED/CANCELLED):
 *   - a CONFIRMED payment, and a payment that was later REFUNDED (its original amount stays on the
 *     ledger; the refund row is what takes it back out), and
 *   - a refund row (negative).
 * Net paid = sum of those amounts. A refunded payment therefore nets to zero, and is never counted twice.
 */
export const COUNTED_PAYMENTS_WHERE: Prisma.PaymentWhereInput = {
  OR: [
    { isRefund: false, status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } },
    { isRefund: true, status: PaymentStatus.CONFIRMED },
  ],
};

export interface BalanceInput {
  amountDue: Prisma.Decimal.Value;
  /** sum of the positive counted payments */
  received: Prisma.Decimal.Value;
  /** sum of refund rows (a positive number: money handed back) */
  refunded: Prisma.Decimal.Value;
  /** sum of PENDING payments: promised, not yet money */
  pending: Prisma.Decimal.Value;
}

export interface SaleBalance {
  amountDue: Dec;
  received: Dec;
  refunded: Dec;
  /** received - refunded */
  netPaid: Dec;
  pending: Dec;
  /** amountDue - netPaid, never below zero. Confirmed payments only. */
  outstanding: Dec;
  /** Still to be paid once the pending payments are confirmed: outstanding minus pending. More than this makes the sale Overpaid. */
  available: Dec;
  paymentStatus: DerivedPaymentStatus;
}

export function computeBalance(input: BalanceInput): SaleBalance {
  const amountDue = new D(input.amountDue);
  const received = new D(input.received);
  const refunded = new D(input.refunded);
  const pending = new D(input.pending);
  const netPaid = received.sub(refunded);
  const outstanding = Dec0(amountDue.sub(netPaid));
  const available = Dec0(outstanding.sub(pending));
  return {
    amountDue,
    received,
    refunded,
    netPaid,
    pending,
    outstanding,
    available,
    paymentStatus: calculatePaymentStatus(amountDue, netPaid),
  };
}

function Dec0(v: Dec): Dec {
  return v.isNegative() ? new D(0) : v;
}

/** Money as the API shows it: a string with exactly 2 decimals (no float rounding on the way out). */
export const money = (v: Prisma.Decimal.Value): string => new D(v).toFixed(2);

export function presentBalance(b: SaleBalance, currency: string) {
  return {
    currency,
    amountDue: money(b.amountDue),
    received: money(b.received),
    refunded: money(b.refunded),
    netPaid: money(b.netPaid),
    pending: money(b.pending),
    outstanding: money(b.outstanding),
    available: money(b.available),
    paymentStatus: b.paymentStatus,
  };
}
