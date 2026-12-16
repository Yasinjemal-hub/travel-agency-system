import type { PortalPendingPayment, PortalUpcomingTrip } from './portalTypes';

const EAT = 'Africa/Addis_Ababa';

/** The calendar day (YYYY-MM-DD) of an instant in East Africa Time. */
export function eatDay(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: EAT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** "Today", "Tomorrow", "In 3 days"; null once the departure day has passed. Counted in East Africa Time days. */
export function countdown(departAt: string, now: Date = new Date()): string | null {
  const days = Math.round((Date.parse(eatDay(departAt)) - Date.parse(eatDay(now))) / 86_400_000);
  if (!Number.isFinite(days) || days < 0) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

/** "Wed 10 Dec 2026" and "11:00", in East Africa Time. */
export function tripDate(iso: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return { day: '—', time: '—' };
  return {
    day: d.toLocaleDateString('en-GB', { timeZone: EAT, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-GB', { timeZone: EAT, hour: '2-digit', minute: '2-digit' }),
  };
}

/**
 * Where the trip goes, for the boarding pass. A return trip ends where it began, so it shows its first flight
 * ("ADD to DXB", not "ADD to ADD").
 */
export function tripRoute({ firstSegment: first, lastSegment: last, segmentsCount: n }: Pick<PortalUpcomingTrip, 'firstSegment' | 'lastSegment' | 'segmentsCount'>) {
  const returns = n > 1 && first.origin === last.destination;
  const end = returns ? first : last;
  const days = Math.round((Date.parse(eatDay(end.arriveAt)) - Date.parse(eatDay(first.departAt))) / 86_400_000);
  return {
    from: first.origin,
    to: end.destination,
    arriveAt: end.arriveAt,
    label: n <= 1 ? 'Direct' : !returns ? `${n} flights` : n === 2 ? 'Return trip' : `First of ${n} flights`,
    /** Days between leaving and landing ("+1 day" beside the arrival time). */
    daysLater: days > 0 ? days : 0,
  };
}

/** Past its due date, in East Africa Time days. */
export const isOverdue = (p: Pick<PortalPendingPayment, 'balance' | 'dueDate'>, now: Date = new Date()) => Number(p.balance) > 0 && !!p.dueDate && p.dueDate.slice(0, 10) < eatDay(now);

/** Bookings with a balance, the most pressing first: earliest due date, then those without one. */
export const owingFirst = (pending: PortalPendingPayment[]) =>
  pending.filter((p) => Number(p.balance) > 0).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));

/** How much more than the amount due was paid for a booking; 0 when it is not overpaid. Counted in cents. */
export function overpaidAmount(b: { amountDue: string; totalPaid: string }): number {
  return Math.max(0, Math.round(Number(b.totalPaid) * 100) - Math.round(Number(b.amountDue) * 100)) / 100;
}

/** Balances still owed, summed per currency (never across currencies), largest first. */
export function balancesByCurrency(pending: PortalPendingPayment[]): { currency: string; amount: number }[] {
  const by = new Map<string, number>();
  for (const p of pending) {
    const b = Number(p.balance);
    if (Number.isFinite(b) && b > 0) by.set(p.currency, (by.get(p.currency) ?? 0) + b);
  }
  return [...by].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount);
}

export interface AttentionItem {
  key: 'payment' | 'messages' | 'support' | 'notifications';
  title: string;
  detail: string;
  to: string;
  urgent: boolean;
}

/** What the customer should act on, from their own figures only. Empty when nothing is waiting. */
export function attentionItems(
  input: { pending: PortalPendingPayment[]; unreadMessages: number; openSupportCases: number; unreadNotifications: number },
  money: (amount: number, currency: string) => string,
  now: Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const owed = balancesByCurrency(input.pending);
  if (owed.length) {
    const late = input.pending.filter((p) => isOverdue(p, now));
    const overdue = late.length > 0;
    items.push({
      key: 'payment',
      title: overdue ? 'A payment is overdue' : 'Balance to pay',
      // an overdue alert names only what is late, not balances still to come
      detail: (overdue ? balancesByCurrency(late) : owed).map((o) => money(o.amount, o.currency)).join(' + '),
      to: '/portal/payments',
      urgent: overdue,
    });
  }
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (input.unreadMessages > 0) items.push({ key: 'messages', title: 'New messages', detail: n(input.unreadMessages, 'unread message', 'unread messages'), to: '/portal/messages', urgent: false });
  if (input.openSupportCases > 0) items.push({ key: 'support', title: 'Support requests', detail: n(input.openSupportCases, 'case still open', 'cases still open'), to: '/portal/support', urgent: false });
  if (input.unreadNotifications > 0) items.push({ key: 'notifications', title: 'Updates', detail: n(input.unreadNotifications, 'new notification', 'new notifications'), to: '/portal/notifications', urgent: false });
  return items;
}
