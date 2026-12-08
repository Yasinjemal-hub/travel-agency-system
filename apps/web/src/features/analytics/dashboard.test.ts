import { describe, expect, it } from 'vitest';
import { dashboardCards, type DashboardData } from './dashboard';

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

  it('leaves out cards whose list the role may not open', () => {
    const list = dashboardCards({ cards: { ...cards, telegramSent: null, telegramFailed: null }, period });
    expect(list.some((c) => c.to.startsWith('/messages'))).toBe(false);
  });
});
