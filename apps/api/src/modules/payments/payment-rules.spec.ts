import { PaymentStatus, Prisma } from '@prisma/client';
import {
  ALLOWED_PAYMENT_TRANSITIONS,
  ALL_PAYMENT_METHODS,
  assertMethodEnabled,
  assertReason,
  computeBalance,
  enabledPaymentMethods,
  money,
  normalizeTransactionReference,
  parsePositiveAmount,
  presentBalance,
  validatePaymentTransition,
} from './payment-rules';

const S = PaymentStatus;

describe('payment methods', () => {
  it('supports CASH, BANK_TRANSFER, MOBILE_MONEY, CARD and OTHER', () => {
    expect([...ALL_PAYMENT_METHODS]).toEqual(['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER']);
  });
  it('are all enabled unless configured; the configuration is case/space tolerant and ignores unknown names', () => {
    expect(enabledPaymentMethods(undefined)).toHaveLength(5);
    expect(enabledPaymentMethods('')).toHaveLength(5);
    expect(enabledPaymentMethods(' cash , Card ,bitcoin')).toEqual(['CASH', 'CARD']);
    expect(enabledPaymentMethods('bitcoin')).toHaveLength(5); // nothing valid configured: do not lock everybody out
  });
  it('refuses a disabled method', () => {
    expect(() => assertMethodEnabled('CARD', ['CASH'])).toThrow(/not enabled/);
    expect(() => assertMethodEnabled('CASH', ['CASH'])).not.toThrow();
  });
});

describe('payment status transitions', () => {
  const all = Object.values(S);
  it('PENDING may become CONFIRMED, FAILED or CANCELLED', () => {
    for (const to of [S.CONFIRMED, S.FAILED, S.CANCELLED]) expect(() => validatePaymentTransition(S.PENDING, to)).not.toThrow();
  });
  it('FAILED, CANCELLED and REFUNDED are final', () => {
    for (const from of [S.FAILED, S.CANCELLED, S.REFUNDED]) {
      expect(ALLOWED_PAYMENT_TRANSITIONS[from]).toEqual([]);
      for (const to of all.filter((t) => t !== S.REFUNDED && t !== from)) expect(() => validatePaymentTransition(from, to)).toThrow(/cannot become/);
    }
  });
  it('CONFIRMED money is never edited or cancelled: no manual move at all', () => {
    for (const to of [S.PENDING, S.FAILED, S.CANCELLED]) expect(() => validatePaymentTransition(S.CONFIRMED, to)).toThrow(/cannot become/);
  });
  it('REFUNDED is only reachable through the refund endpoint', () => {
    for (const from of all) expect(() => validatePaymentTransition(from, S.REFUNDED)).toThrow(/refund/i);
  });
  it('nothing moves back to PENDING', () => {
    for (const from of all.filter((f) => f !== S.PENDING)) expect(() => validatePaymentTransition(from, S.PENDING)).toThrow();
  });
  it('FAILED and CANCELLED need a reason; CONFIRMED does not', () => {
    expect(() => assertReason(undefined, S.FAILED)).toThrow(/reason/);
    expect(() => assertReason('  ', S.CANCELLED)).toThrow(/reason/);
    expect(() => assertReason('declined', S.FAILED)).not.toThrow();
    expect(() => assertReason(undefined, S.CONFIRMED)).not.toThrow();
  });
});

describe('amounts', () => {
  it('accepts positive amounts with up to 2 decimals', () => {
    expect(parsePositiveAmount(0.01).toString()).toBe('0.01');
    expect(parsePositiveAmount('15000.50').toString()).toBe('15000.5');
    expect(parsePositiveAmount('9999999999.99').toString()).toBe('9999999999.99');
  });
  it.each([0, -1, '0', 'abc', NaN, Infinity, 1.005, '10.999', '10000000000'])('rejects %p', (v) => {
    expect(() => parsePositiveAmount(v as any)).toThrow();
  });
  it('normalises transaction references (trim + upper-case); blank means none', () => {
    expect(normalizeTransactionReference('  ft26-abc/1 ')).toBe('FT26-ABC/1');
    expect(normalizeTransactionReference('   ')).toBeNull();
    expect(normalizeTransactionReference(undefined)).toBeNull();
  });
  it('shows money with exactly 2 decimals', () => {
    expect(money(10)).toBe('10.00');
    expect(money(new Prisma.Decimal('0.1').add('0.2'))).toBe('0.30');
  });
});

describe('balance (confirmed money only, calculated by the server)', () => {
  const bal = (amountDue: number, received: number, refunded = 0, pending = 0) => computeBalance({ amountDue, received, refunded, pending });

  it('unpaid -> partially paid -> paid', () => {
    expect(bal(10000, 0).paymentStatus).toBe('UNPAID');
    expect(bal(10000, 3000).paymentStatus).toBe('PARTIALLY_PAID');
    expect(bal(10000, 3000).outstanding.toString()).toBe('7000');
    expect(bal(10000, 10000).paymentStatus).toBe('PAID');
    expect(bal(10000, 10000).outstanding.toString()).toBe('0');
  });
  it('refunds reduce what has been paid and bring the outstanding amount back', () => {
    const b = bal(10000, 10000, 4000);
    expect(b.netPaid.toString()).toBe('6000');
    expect(b.outstanding.toString()).toBe('4000');
    expect(b.paymentStatus).toBe('PARTIALLY_PAID');
    expect(bal(10000, 10000, 10000).paymentStatus).toBe('UNPAID');
  });
  it('pending payments are reserved from what may still be added, but are not money', () => {
    const b = bal(10000, 3000, 0, 5000);
    expect(b.netPaid.toString()).toBe('3000');
    expect(b.outstanding.toString()).toBe('7000');
    expect(b.available.toString()).toBe('2000');
    expect(bal(10000, 0, 0, 12000).available.toString()).toBe('0'); // never negative
  });
  it('is exact: ten payments of 0.10 make 1.00', () => {
    let received = new Prisma.Decimal(0);
    for (let i = 0; i < 10; i++) received = received.add('0.10');
    expect(computeBalance({ amountDue: 1, received, refunded: 0, pending: 0 }).paymentStatus).toBe('PAID');
    expect(presentBalance(computeBalance({ amountDue: '100.10', received, refunded: 0, pending: 0 }), 'ETB')).toMatchObject({
      amountDue: '100.10',
      netPaid: '1.00',
      outstanding: '99.10',
      currency: 'ETB',
    });
  });
  it('overpaid data (should never occur) still reports a zero outstanding amount', () => {
    const b = bal(100, 150);
    expect(b.paymentStatus).toBe('OVERPAID');
    expect(b.outstanding.toString()).toBe('0');
  });
});
