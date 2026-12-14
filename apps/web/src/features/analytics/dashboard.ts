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
  /** an unanswered inquiry is overdue after this many hours (INQ-08) */
  inquiryOverdueHours?: number;
  /** null = this role may not open the list behind the card */
  cards: Record<DashboardCardKey, number | null>;
  salesTotals: { currency: string; amount: string }[];
  salesPerDay: { date: string; count: number }[];
  recentSales: { id: string; reference: string; customer: string; route: string; ticketStatus: S; amountDue: string | null; currency: string }[];
}

/** 0.5 -> "30 minutes", 1 -> "1 hour", 2 -> "2 hours" */
export function hoursText(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** The limits the API accepts for the overdue threshold: 15 minutes to 14 days. */
export const isOverdueLimit = (hours: number) => Number.isFinite(hours) && hours >= 0.25 && hours <= 336;

/** The cards this role sees, each with the list whose rows add up to its number. */
export function dashboardCards({ cards, period: { from, to, today }, inquiryOverdueHours }: Pick<DashboardData, 'cards' | 'period' | 'inquiryOverdueHours'>) {
  const all: { key: DashboardCardKey; label: string; hint: string; to: string; alarm?: boolean; perPeriod?: boolean }[] = [
    { key: 'customers', label: 'Customers', hint: 'All customers', to: '/customers' },
    { key: 'inquiries', label: 'Inquiries', hint: 'In the period', to: `/inquiries?createdFrom=${from}&createdTo=${to}`, perPeriod: true },
    { key: 'pendingInquiries', label: 'Pending inquiries', hint: 'Waiting for a response', to: '/inquiries?awaiting=true' },
    { key: 'overdueInquiries', label: 'Overdue inquiries', hint: inquiryOverdueHours ? `No response within ${hoursText(inquiryOverdueHours)}` : 'Not answered in time', to: '/inquiries?overdue=true', alarm: true },
    { key: 'confirmedSales', label: 'Confirmed sales', hint: 'Paid, in the period', to: `/sales?confirmed=true&saleDateFrom=${from}&saleDateTo=${to}`, perPeriod: true },
    { key: 'ticketsIssued', label: 'Tickets issued', hint: 'Sales ticketed in the period', to: `/sales?issuedFrom=${from}&issuedTo=${to}`, perPeriod: true },
    { key: 'upcomingDepartures', label: 'Upcoming departures', hint: 'Next 7 days', to: '/reports/upcoming-departures' },
    { key: 'todaysDepartures', label: 'Today’s departures', hint: 'Still to leave today', to: `/reports/upcoming-departures?from=${today}&to=${today}` },
    { key: 'pendingPayments', label: 'Pending payments', hint: 'Sales with a balance', to: '/reports/pending-payments' },
    { key: 'openCases', label: 'Open support cases', hint: 'Not resolved yet', to: '/support' },
    { key: 'telegramSent', label: 'Telegram sent', hint: 'In the period', to: `/messages?channel=TELEGRAM&status=SENT&from=${from}&to=${to}`, perPeriod: true },
    { key: 'telegramFailed', label: 'Telegram failed', hint: 'In the period', to: `/messages?channel=TELEGRAM&status=FAILED&from=${from}&to=${to}`, alarm: true, perPeriod: true },
  ];
  return all.flatMap((c) => {
    const value = cards[c.key];
    return value === null ? [] : [{ ...c, value }];
  });
}

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The same number of days, ending the day before `from`. */
export function previousPeriod({ from, to }: { from: string; to: string }) {
  const days = Math.round((utc(to) - utc(from)) / DAY) + 1;
  const prevTo = utc(from) - DAY;
  return { from: iso(prevTo - (days - 1) * DAY), to: iso(prevTo) };
}

/** Every day of the period, with 0 for days the server sent nothing for (it only sends days that had sales). */
export function fillDays({ from, to }: { from: string; to: string }, days: { date: string; count: number }[]) {
  const byDate = new Map(days.map((d) => [d.date, d.count]));
  const out: { date: string; count: number }[] = [];
  for (let t = utc(from); t <= utc(to) && out.length < 1000; t += DAY) out.push({ date: iso(t), count: byDate.get(iso(t)) ?? 0 });
  return out;
}

export interface Change {
  direction: 'up' | 'down' | 'same';
  /** "+12%", "−3%", "No change", or "Up from 0" when the previous period had none */
  text: string;
  /** whether the change is good news; null when it is neither */
  good: boolean | null;
}

/** This period against the previous one. For figures where more is worse (failed messages), up is bad. */
export function change(now: number, before: number, moreIsWorse = false): Change {
  if (now === before) return { direction: 'same', text: 'No change', good: null };
  const direction = now > before ? 'up' : 'down';
  const good = (direction === 'up') !== moreIsWorse;
  if (before === 0) return { direction, text: 'Up from 0', good };
  const pct = Math.round(((now - before) / before) * 100);
  return { direction, text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`, good };
}
