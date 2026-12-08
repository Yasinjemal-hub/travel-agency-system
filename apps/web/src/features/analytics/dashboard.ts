export type DashboardCardKey =
  | 'customers'
  | 'inquiries'
  | 'pendingInquiries'
  | 'overdueInquiries'
  | 'confirmedSales'
  | 'ticketsIssued'
  | 'upcomingDepartures'
  | 'todaysDepartures'
  | 'pendingPayments'
  | 'openCases'
  | 'telegramSent'
  | 'telegramFailed';

export interface DashboardData<S = string> {
  period: { from: string; to: string; today: string };
  /** null = this role may not open the list behind the card */
  cards: Record<DashboardCardKey, number | null>;
  salesTotals: { currency: string; amount: string }[];
  salesPerDay: { date: string; count: number }[];
  recentSales: { id: string; reference: string; customer: string; route: string; ticketStatus: S; amountDue: string | null; currency: string }[];
}

/** The cards this role sees, each with the list whose rows add up to its number. */
export function dashboardCards({ cards, period: { from, to, today } }: Pick<DashboardData, 'cards' | 'period'>) {
  const all: { key: DashboardCardKey; label: string; hint: string; to: string; alarm?: boolean }[] = [
    { key: 'customers', label: 'Customers', hint: 'All customers', to: '/customers' },
    { key: 'inquiries', label: 'Inquiries', hint: 'In the period', to: `/inquiries?createdFrom=${from}&createdTo=${to}` },
    { key: 'pendingInquiries', label: 'Pending inquiries', hint: 'Waiting for a response', to: '/inquiries?awaiting=true' },
    { key: 'overdueInquiries', label: 'Overdue inquiries', hint: 'Not answered in time', to: '/inquiries?overdue=true', alarm: true },
    { key: 'confirmedSales', label: 'Confirmed sales', hint: 'Paid, in the period', to: `/sales?confirmed=true&saleDateFrom=${from}&saleDateTo=${to}` },
    { key: 'ticketsIssued', label: 'Tickets issued', hint: 'Sales ticketed in the period', to: `/sales?issuedFrom=${from}&issuedTo=${to}` },
    { key: 'upcomingDepartures', label: 'Upcoming departures', hint: 'Next 7 days', to: '/reports/upcoming-departures' },
    { key: 'todaysDepartures', label: 'Today’s departures', hint: 'Still to leave today', to: `/reports/upcoming-departures?from=${today}&to=${today}` },
    { key: 'pendingPayments', label: 'Pending payments', hint: 'Sales with a balance', to: '/reports/pending-payments' },
    { key: 'openCases', label: 'Open support cases', hint: 'Not resolved yet', to: '/support' },
    { key: 'telegramSent', label: 'Telegram sent', hint: 'In the period', to: `/messages?channel=TELEGRAM&status=SENT&from=${from}&to=${to}` },
    { key: 'telegramFailed', label: 'Telegram failed', hint: 'In the period', to: `/messages?channel=TELEGRAM&status=FAILED&from=${from}&to=${to}`, alarm: true },
  ];
  return all.flatMap((c) => {
    const value = cards[c.key];
    return value === null ? [] : [{ ...c, value }];
  });
}
