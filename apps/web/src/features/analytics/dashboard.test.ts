import { describe, expect, it } from 'vitest';
import { change, dashboardCards, fillDays, hoursText, isOverdueLimit, previousPeriod, type DashboardData } from './dashboard';

const cards: DashboardData['cards'] = {
  customers: 9, inquiries: 4, pendingInquiries: 2, overdueInquiries: 1, confirmedSales: 3, ticketsIssued: 2,
  upcomingDepartures: 0, todaysDepartures: 0, pendingPayments: 5, openCases: 1, telegramSent: 7, telegramFailed: 1,
};
const period = { from: '2026-12-01', to: '2026-12-08', today: '2026-12-08' };

describe('dashboard cards (RPT-01)', () => {
  it('shows all twelve figures, zeros included, and passes the period to the list', () => {
    const list = dashboardCards({ cards, period });
    expect(list.map((c) => c.key)).toEqual(Object.keys(cards));
    expect(list.find((c) => c.key === 'ticketsIssued')!.to).toBe('/sales?issuedFrom=2026-12-01&issuedTo=2026-12-08');
    expect(list.find((c) => c.key === 'upcomingDepartures')!.value).toBe(0);
  });

  it('says after how long an unanswered inquiry is overdue (INQ-08)', () => {
    const hint = (inquiryOverdueHours?: number) => dashboardCards({ cards, period, inquiryOverdueHours }).find((c) => c.key === 'overdueInquiries')!.hint;
    expect(hint(4)).toBe('No response within 4 hours');
    expect(hint()).toBe('Not answered in time');
    expect([0.25, 1, 1.5].map(hoursText)).toEqual(['15 minutes', '1 hour', '1.5 hours']);
    expect([0, 0.25, 4, 336, 337, NaN].map(isOverdueLimit)).toEqual([false, true, true, true, false, false]);
  });

  it('leaves out cards whose list the role may not open', () => {
    const list = dashboardCards({ cards: { ...cards, telegramSent: null, telegramFailed: null }, period });
    expect(list.some((c) => c.to.startsWith('/messages'))).toBe(false);
  });
});

describe('dashboard comparisons and chart days', () => {
  it('compares with the same number of days just before the period', () => {
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-08' })).toEqual({ from: '2026-11-23', to: '2026-11-30' });
    expect(previousPeriod({ from: '2026-03-01', to: '2026-03-01' })).toEqual({ from: '2026-02-28', to: '2026-02-28' });
  });

  it('fills days without sales with zero, in order', () => {
    expect(fillDays({ from: '2026-12-01', to: '2026-12-04' }, [{ date: '2026-12-03', count: 2 }])).toEqual([
      { date: '2026-12-01', count: 0 },
      { date: '2026-12-02', count: 0 },
      { date: '2026-12-03', count: 2 },
      { date: '2026-12-04', count: 0 },
    ]);
  });

  it('marks a change good or bad by what the figure means', () => {
    expect(change(12, 10)).toEqual({ direction: 'up', text: '+20%', good: true });
    expect(change(5, 10)).toEqual({ direction: 'down', text: '−50%', good: false });
    expect(change(3, 1, true)).toEqual({ direction: 'up', text: '+200%', good: false });
    expect(change(4, 0)).toEqual({ direction: 'up', text: 'Up from 0', good: true });
    expect(change(2, 2)).toEqual({ direction: 'same', text: 'No change', good: null });
  });
});
