import { describe, expect, it } from 'vitest';
import { attentionItems, balancesByCurrency, countdown, overpaidAmount, tripDate } from './portalDashboard';
import type { PortalPendingPayment } from './portalTypes';

const pay = (p: Partial<PortalPendingPayment>): PortalPendingPayment => ({
  id: 'x', reference: 'SAL-1', currency: 'ETB', amountDue: '100', totalPaid: '0', balance: '100', dueDate: null, destination: 'DXB', ...p,
});
const fmt = (a: number, c: string) => `${a} ${c}`;
const now = new Date('2026-12-09T08:00:00Z'); // 11:00 in Addis Ababa

describe('portal dashboard helpers', () => {
  it('works out how much a booking is overpaid, in cents', () => {
    expect(overpaidAmount({ amountDue: '1000', totalPaid: '1100.00' })).toBe(100);
    expect(overpaidAmount({ amountDue: '21000', totalPaid: '21000.10' })).toBe(0.1);
    expect(overpaidAmount({ amountDue: '1000', totalPaid: '1000.00' })).toBe(0);
    expect(overpaidAmount({ amountDue: '1000', totalPaid: '400.00' })).toBe(0);
  });

  it('counts down in East Africa Time days', () => {
    expect(countdown('2026-12-09T20:00:00Z', now)).toBe('Today');
    expect(countdown('2026-12-09T22:30:00Z', now)).toBe('Tomorrow'); // 01:30 on the 10th in Addis Ababa
    expect(countdown('2026-12-12T08:00:00Z', now)).toBe('In 3 days');
    expect(countdown('2026-12-08T08:00:00Z', now)).toBeNull();
  });

  it('shows departure day and time in East Africa Time', () => {
    expect(tripDate('2026-12-10T08:00:00Z')).toEqual({ day: 'Thu, 10 Dec 2026', time: '11:00' });
  });

  it('adds balances per currency only', () => {
    expect(balancesByCurrency([pay({ balance: '100' }), pay({ balance: '50' }), pay({ currency: 'USD', balance: '20' }), pay({ balance: '0' })])).toEqual([
      { currency: 'ETB', amount: 150 },
      { currency: 'USD', amount: 20 },
    ]);
  });

  it('lists only what is waiting, and flags an overdue balance', () => {
    expect(attentionItems({ pending: [], unreadMessages: 0, openSupportCases: 0, unreadNotifications: 0 }, fmt, now)).toEqual([]);
    const items = attentionItems({ pending: [pay({ dueDate: '2026-12-01' })], unreadMessages: 1, openSupportCases: 2, unreadNotifications: 0 }, fmt, now);
    expect(items.map((i) => i.key)).toEqual(['payment', 'messages', 'support']);
    expect(items[0]).toMatchObject({ title: 'A payment is overdue', detail: '100 ETB', urgent: true });
    expect(items[1].detail).toBe('1 unread message');
    expect(items[2].detail).toBe('2 cases still open');
  });
});
