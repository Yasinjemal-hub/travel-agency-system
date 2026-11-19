import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TicketStatus as T, UserRole } from '@prisma/client';
import { ALLOWED_TICKET_TRANSITIONS, calculatePaymentStatus, computeSaleTotals, validateTicketTransition } from './sale-status-machine';

const ALL = Object.values(T);
const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e: any) {
    return e.getResponse?.().code ?? e.message;
  }
};

describe('computeSaleTotals (exact decimal arithmetic)', () => {
  const t = (i: Parameters<typeof computeSaleTotals>[0]) => {
    const r = computeSaleTotals(i);
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toFixed(2)]));
  };

  it('subtotal only', () => expect(t({ subtotal: 50000 })).toMatchObject({ taxAmount: '0.00', amountDue: '50000.00' }));
  it('adds fee, subtracts discount, taxes the remainder', () => {
    expect(t({ subtotal: 60000, serviceFee: 100, discount: 1000, taxRate: 15 })).toMatchObject({ taxAmount: '8865.00', amountDue: '67965.00' });
  });
  it('rounds tax half-up to 2 decimals (15.0375 -> 15.04, 0.005 -> 0.01)', () => {
    expect(t({ subtotal: 100.1, serviceFee: 0.2, discount: 0.05, taxRate: 15 }).taxAmount).toBe('15.04');
    expect(t({ subtotal: 0.05, taxRate: 10 }).taxAmount).toBe('0.01');
  });
  it('has no binary float drift', () => expect(t({ subtotal: 0.1, serviceFee: 0.2 }).amountDue).toBe('0.30'));
  it('accepts Decimal-like strings from the database', () => expect(t({ subtotal: '70500.25', serviceFee: '500.00' }).amountDue).toBe('71000.25'));
  it('the identity amountDue = subtotal + fee - discount + tax always holds', () => {
    for (let i = 0; i < 200; i++) {
      const subtotal = (Math.random() * 1e6).toFixed(2);
      const fee = (Math.random() * 1e3).toFixed(2);
      const discount = (Math.random() * Number(subtotal)).toFixed(2);
      const r = computeSaleTotals({ subtotal, serviceFee: fee, discount, taxRate: (Math.random() * 30).toFixed(2) });
      expect(r.amountDue.toFixed(2)).toBe(r.subtotal.add(r.serviceFee).sub(r.discount).add(r.taxAmount).toFixed(2));
    }
  });
  it('rejects negatives, >2 decimals, discount above gross, tax above 100, overflow', () => {
    expect(code(() => computeSaleTotals({ subtotal: -1 }))).toBe('INVALID_AMOUNT');
    expect(code(() => computeSaleTotals({ subtotal: '1.234' }))).toBe('INVALID_AMOUNT');
    expect(code(() => computeSaleTotals({ subtotal: 10, serviceFee: 5, discount: 15.01 }))).toBe('DISCOUNT_TOO_LARGE');
    expect(code(() => computeSaleTotals({ subtotal: 10, serviceFee: 5, discount: 15 }))).toBeNull(); // free sale is allowed
    expect(code(() => computeSaleTotals({ subtotal: 10, taxRate: 100.01 }))).toBe('INVALID_TAX_RATE');
    expect(code(() => computeSaleTotals({ subtotal: '9999999999.99', taxRate: 1 }))).toBe('AMOUNT_TOO_LARGE');
  });
});

describe('Ticket status machine (SRS Table 3.3a, SAL-06)', () => {
  const expected: Record<T, T[]> = {
    RESERVED: [T.PAYMENT_PENDING, T.PAID, T.CANCELLED],
    PAYMENT_PENDING: [T.PAID, T.CANCELLED],
    PAID: [T.TICKET_ISSUED, T.CANCELLED, T.REFUNDED],
    TICKET_ISSUED: [T.TRAVEL_COMPLETED, T.CANCELLED, T.REFUNDED],
    TRAVEL_COMPLETED: [T.REFUNDED],
    CANCELLED: [T.REFUNDED],
    REFUNDED: [],
  };
  it('matches Table 3.3a exactly', () => expect(ALLOWED_TICKET_TRANSITIONS).toEqual(expected));

  for (const from of ALL) {
    for (const to of ALL) {
      if (from === to) continue;
      const ok = expected[from].includes(to);
      it(`${from} -> ${to} is ${ok ? 'allowed' : 'rejected'}`, () => {
        // evidence flags true so only the table decides; a manager so the cancel rule does not interfere
        const run = () => validateTicketTransition(from, to, true, true, UserRole.MANAGER);
        if (ok) expect(run).not.toThrow();
        else expect(code(run)).toBe('INVALID_STATUS_TRANSITION');
      });
    }
  }

  it('same status is a no-op; REFUNDED is final', () => {
    for (const s of ALL) expect(() => validateTicketTransition(s, s)).not.toThrow();
    for (const to of ALL.filter((s) => s !== T.REFUNDED)) expect(() => validateTicketTransition(T.REFUNDED, to, true, true, UserRole.ADMIN)).toThrow(BadRequestException);
  });

  it('refund evidence rules', () => {
    expect(code(() => validateTicketTransition(T.CANCELLED, T.REFUNDED, false, false))).toBe('REFUND_WITHOUT_PAYMENT');
    expect(code(() => validateTicketTransition(T.CANCELLED, T.REFUNDED, true, false))).toBe('REFUND_ENTRY_REQUIRED');
    expect(code(() => validateTicketTransition(T.PAID, T.REFUNDED, true, false))).toBe('REFUND_ENTRY_REQUIRED');
    expect(() => validateTicketTransition(T.PAID, T.REFUNDED, true, true)).not.toThrow();
  });

  it('cancelling a paid/issued sale or one with payments is manager/admin only', () => {
    for (const role of [UserRole.SALES_AGENT, UserRole.SUPPORT_AGENT]) {
      expect(() => validateTicketTransition(T.PAID, T.CANCELLED, true, false, role)).toThrow(ForbiddenException);
      expect(() => validateTicketTransition(T.TICKET_ISSUED, T.CANCELLED, true, false, role)).toThrow(ForbiddenException);
      expect(() => validateTicketTransition(T.RESERVED, T.CANCELLED, true, false, role)).toThrow(ForbiddenException);
      expect(() => validateTicketTransition(T.RESERVED, T.CANCELLED, false, false, role)).not.toThrow();
    }
    for (const role of [UserRole.MANAGER, UserRole.ADMIN]) expect(() => validateTicketTransition(T.PAID, T.CANCELLED, true, false, role)).not.toThrow();
  });

  it('calculatePaymentStatus is exact', () => {
    expect(calculatePaymentStatus('0.30', '0.10')).toBe('PARTIALLY_PAID');
    expect(calculatePaymentStatus('0.30', '0.30')).toBe('PAID');
    expect(calculatePaymentStatus('0.30', '0.31')).toBe('OVERPAID');
    expect(calculatePaymentStatus('10', 0)).toBe('UNPAID');
  });
});
