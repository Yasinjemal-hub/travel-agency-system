import { describe, expect, it } from 'vitest';
import { attentionItems, balancesByCurrency, countdown, isOverdue, overpaidAmount, owingFirst, tripDate, tripRoute } from './portalDashboard';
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

  it('shows where a trip goes: direct, with connections, and there and back', () => {
    const seg = (origin: string, destination: string, departAt = '2026-12-10T08:00:00Z', arriveAt = '2026-12-10T12:00:00Z') => ({ airline: 'ET', flightNo: 'ET600', origin, destination, departAt, arriveAt, travelClass: 'Economy' });
    const direct = seg('ADD', 'DXB');
    expect(tripRoute({ firstSegment: direct, lastSegment: direct, segmentsCount: 1 })).toMatchObject({ from: 'ADD', to: 'DXB', label: 'Direct', daysLater: 0 });
    const on = seg('DUB', 'IAD', '2026-12-10T20:00:00Z', '2026-12-11T05:00:00Z');
    expect(tripRoute({ firstSegment: seg('ADD', 'DUB'), lastSegment: on, segmentsCount: 2 })).toMatchObject({ to: 'IAD', label: '2 flights', daysLater: 1 });
    const back = seg('DXB', 'ADD', '2026-12-20T08:00:00Z', '2026-12-20T12:00:00Z');
    expect(tripRoute({ firstSegment: direct, lastSegment: back, segmentsCount: 2 })).toMatchObject({ from: 'ADD', to: 'DXB', arriveAt: direct.arriveAt, label: 'Return trip', daysLater: 0 });
    expect(tripRoute({ firstSegment: direct, lastSegment: back, segmentsCount: 4 }).label).toBe('First of 4 flights');
  });

  it('lists balances by due date and knows which are overdue', () => {
    const list = [pay({ id: 'none' }), pay({ id: 'later', dueDate: '2026-12-20' }), pay({ id: 'late', dueDate: '2026-12-01' }), pay({ id: 'paid', balance: '0', dueDate: '2026-11-01' })];
    expect(owingFirst(list).map((p) => p.id)).toEqual(['late', 'later', 'none']);
    expect(list.filter((p) => isOverdue(p, now)).map((p) => p.id)).toEqual(['late']);
    expect(isOverdue(pay({ dueDate: '2026-12-09' }), now)).toBe(false); // due today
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
    const mixed = attentionItems({ pending: [pay({ dueDate: '2026-12-01' }), pay({ currency: 'USD', balance: '20', dueDate: '2026-12-30' })], unreadMessages: 0, openSupportCases: 0, unreadNotifications: 0 }, fmt, now);
    expect(mixed[0].detail).toBe('100 ETB'); // the USD balance is not late
    expect(items[1].detail).toBe('1 unread message');
    expect(items[2].detail).toBe('2 cases still open');
  });
});
