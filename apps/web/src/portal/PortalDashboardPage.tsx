import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  Check,
  ChevronRight,
  CreditCard,
  FileQuestion,
  LifeBuoy,
  MessageSquare,
  MessageSquareText,
  Plane,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import { attentionItems, countdown, isOverdue, owingFirst, tripDate, tripRoute, type AttentionItem } from './portalDashboard';
import type {
  PortalDashboardData,
  PortalDashboardStats,
  PortalUpcomingTrip,
  PortalNotification,
  PortalPendingPayment,
  PortalRecentActivity,
} from './portalTypes';

/* ---------- helpers ---------- */

/** "450" → "$450", "450.5" → "$450.50"; falls back to "450 ETB" style for unknown currency codes. */
function money(amount: string | number | null | undefined, currency = 'USD') {
  const n = Number(amount ?? 0);
  if (!Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toLocaleString('en-US')} ${currency}`;
  }
}

/** "2025-12-15T08:00:00Z" → "15 December 2025" (calendar date as stored, no timezone shift). */
function longDate(iso: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return '—';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const STEPS = ['Booked', 'Confirmed', 'Ticket issued', 'Travel'] as const;

/** Which step a booking has reached, from its ticket status. */
function stepIndex(status: string) {
  switch (status) {
    case 'PAID':
      return 1;
    case 'TICKET_ISSUED':
      return 2;
    case 'TRAVEL_COMPLETED':
      return 3;
    default:
      return 0; // RESERVED, PAYMENT_PENDING
  }
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  RESERVED: { label: 'Reserved', className: 'bg-slate-100 text-slate-700' },
  PAYMENT_PENDING: { label: 'Payment pending', className: 'bg-amber-50 text-amber-700' },
  PAID: { label: 'Confirmed', className: 'bg-emerald-50 text-emerald-700' },
  TICKET_ISSUED: { label: 'Confirmed', className: 'bg-emerald-50 text-emerald-700' },
  TRAVEL_COMPLETED: { label: 'Completed', className: 'bg-sky-50 text-sky-700' },
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

/** "2026-11-30T14:00:00Z" → "2h ago" / "3d ago" / "12 Oct 2026". */
function timeAgo(iso: string) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

const ACTIVITY_STYLE: Record<PortalRecentActivity['type'], { icon: React.ComponentType<{ className?: string }>; className: string }> = {
  BOOKING: { icon: Plane, className: 'bg-[#E7F1FC] text-[#1769AA]' },
  PAYMENT: { icon: CreditCard, className: 'bg-emerald-50 text-emerald-600' },
  SUPPORT: { icon: LifeBuoy, className: 'bg-amber-50 text-amber-600' },
  INQUIRY: { icon: FileQuestion, className: 'bg-sky-50 text-sky-600' },
};

/* ---------- pieces ---------- */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/50';
const SURFACE = 'rounded-2xl bg-white ring-1 ring-slate-200/80';

function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={cn(SURFACE, 'px-5 py-5 sm:px-6')}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-[#102A43]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function ViewAll({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className={cn('-my-2 flex shrink-0 items-center gap-1 rounded py-2 text-sm font-semibold text-[#1769AA] hover:underline', FOCUS)}>
      {label}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

/** Status of an activity row ("IN_PROGRESS" → "In progress"), coloured by how settled it is. */
function StatusText({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone = ['PENDING', 'PAYMENT_PENDING', 'OPEN', 'IN_PROGRESS', 'RESERVED', 'PARTIAL'].includes(s)
    ? 'text-amber-700'
    : ['FAILED', 'REJECTED', 'CANCELLED', 'VOID', 'REFUNDED'].includes(s)
      ? 'text-rose-700'
      : 'text-emerald-700';
  return <span className={cn('block text-xs font-semibold', tone)}>{s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')}</span>;
}

function RecentActivity({ items }: { items: PortalRecentActivity[] }) {
  if (items.length === 0) return <p className="mt-2 text-sm text-slate-500">Your bookings, payments and support updates will appear here.</p>;
  return (
    <ul className="mt-2 -mb-2 divide-y divide-slate-100">
      {items.slice(0, 5).map((a) => {
        const style = ACTIVITY_STYLE[a.type] ?? ACTIVITY_STYLE.BOOKING;
        const Icon = style.icon;
        return (
          <li key={a.id}>
            <Link to={a.link} className={cn('-mx-2 flex items-center gap-3.5 rounded-lg px-2 py-3 transition-colors hover:bg-slate-50', FOCUS)}>
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', style.className)} aria-hidden>
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold text-[#102A43]">{a.title}</span>
                <span className="block truncate text-sm text-slate-500">{a.description}</span>
              </span>
              <span className="shrink-0 text-right">
                <time dateTime={a.timestamp} className="block text-xs text-slate-500">
                  {timeAgo(a.timestamp)}
                </time>
                {a.status && <StatusText status={a.status} />}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const MAX_PAYMENTS = 3;

function PaymentsDue({ items }: { items: PortalPendingPayment[] }) {
  const owing = owingFirst(items);
  if (owing.length === 0) {
    return (
      <p className="mt-2 flex items-center gap-2 text-sm text-slate-600">
        <Check className="size-4 shrink-0 text-emerald-600" aria-hidden />
        You have nothing to pay.
      </p>
    );
  }
  return (
    <>
      <ul className="mt-2 -mb-2 divide-y divide-slate-100">
        {owing.slice(0, MAX_PAYMENTS).map((p) => {
          const late = isOverdue(p);
          const paid = Number(p.totalPaid);
          const due = Number(p.amountDue);
          const pct = due > 0 ? Math.min(100, Math.max(0, Math.round((paid / due) * 100))) : 0;
          return (
            <li key={p.id}>
              <Link to={`/portal/bookings/${p.id}`} className={cn('-mx-2 block rounded-lg px-2 py-3.5 transition-colors hover:bg-slate-50', FOCUS)}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-base font-semibold text-[#102A43]">{p.destination}</span>
                  <span className={cn('shrink-0 text-lg font-semibold tabular-nums', late ? 'text-rose-700' : 'text-[#102A43]')}>{money(p.balance, p.currency)}</span>
                </span>
                <span className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-slate-500">
                  <span>{p.reference}</span>
                  {p.dueDate && <span className={cn(late && 'font-semibold text-rose-700')}>{late ? `Was due ${longDate(p.dueDate)}` : `Due ${longDate(p.dueDate)}`}</span>}
                </span>
                <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                  <span className="block h-full rounded-full bg-[#1769AA]" style={{ width: `${pct}%` }} />
                </span>
                <span className="mt-1.5 block text-xs text-slate-500">
                  {money(p.totalPaid, p.currency)} of {money(p.amountDue, p.currency)} paid
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {owing.length > MAX_PAYMENTS && <p className="mt-4 text-sm text-slate-500">{owing.length - MAX_PAYMENTS} more on the payments page.</p>}
    </>
  );
}

const ATTENTION_ICON: Record<AttentionItem['key'], LucideIcon> = { payment: CreditCard, messages: MessageSquareText, support: LifeBuoy, notifications: Bell };

/** One tap per thing that is waiting for the customer, in one strip. Only an overdue payment is coloured. */
function NeedsAttention({ items, label }: { items: AttentionItem[]; label: string }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={label} className={cn(SURFACE, 'overflow-hidden', items.some((i) => i.urgent) && 'ring-rose-200')}>
      {/* 1px gaps over a grey ground draw the dividers, however the items wrap */}
      <ul className="flex flex-col gap-px bg-slate-200/80 sm:flex-row sm:flex-wrap">
        {items.map((i) => {
          const Icon = ATTENTION_ICON[i.key];
          return (
            <li key={i.key} className="sm:min-w-56 sm:flex-1">
              <Link
                to={i.to}
                className={cn('flex h-full items-center gap-3 px-5 py-3.5 transition-colors focus-visible:ring-inset', FOCUS, i.urgent ? 'bg-rose-50 hover:bg-rose-100/70' : 'bg-white hover:bg-slate-50')}
              >
                <Icon className={cn('size-5 shrink-0', i.urgent ? 'text-rose-700' : 'text-[#1769AA]')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-base font-semibold', i.urgent ? 'text-rose-800' : 'text-[#102A43]')}>{i.title}</span>
                  <span className={cn('block text-sm', i.urgent ? 'text-rose-800' : 'text-slate-500')}>{i.detail}</span>
                </span>
                <ChevronRight className={cn('size-4 shrink-0', i.urgent ? 'text-rose-400' : 'text-slate-400')} aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-sky-100/75">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold text-white">{children}</dd>
    </div>
  );
}

/** The next trip as a boarding pass: route and flight on the navy part, the countdown on the stub, progress underneath. */
function BoardingPass({ trip }: { trip: PortalUpcomingTrip }) {
  const first = trip.firstSegment;
  const route = tripRoute(trip);
  const dep = tripDate(first.departAt);
  const arr = tripDate(route.arriveAt);
  const when = countdown(first.departAt);
  const badge = STATUS_BADGE[trip.ticketStatus];
  return (
    <section aria-labelledby="next-trip" className="overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_-16px_rgba(11,45,87,0.45)] ring-1 ring-slate-200/80">
      <div className="flex flex-col md:flex-row">
        <div className="min-w-0 flex-1 bg-[#0B2D57] p-5 text-white sm:p-7">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="next-trip" className="text-lg font-semibold">
              Your next trip
            </h2>
            <p className="text-sm text-sky-100/90">
              {first.airline} {first.flightNo}, {first.travelClass}
            </p>
          </div>

          <div className="mt-6 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-4 sm:gap-8">
            <div>
              <p className="text-4xl leading-none font-bold tracking-tight sm:text-5xl">{route.from}</p>
              <p className="mt-2 text-lg tabular-nums">
                <span className="sr-only">Departs </span>
                {dep.time}
              </p>
            </div>
            <div className="text-center">
              <div className="relative h-9 sm:h-12" aria-hidden>
                <svg viewBox="0 0 200 40" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                  <path d="M2 36 Q 100 -16 198 36" fill="none" stroke="#7DD3FC" strokeWidth="1.5" strokeDasharray="1 6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
                {/* the icon points up and to the right; 45° more and it flies along the arc */}
                <Plane className="absolute top-[25%] left-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rotate-45 fill-white stroke-[#0B2D57] stroke-1" />
              </div>
              <p className="mt-1 text-sm text-sky-100/90">{route.label}</p>
            </div>
            <div className="text-right">
              <p className="text-4xl leading-none font-bold tracking-tight sm:text-5xl">{route.to}</p>
              <p className="mt-2 text-lg tabular-nums">
                <span className="sr-only">Arrives </span>
                {arr.time}
                {route.daysLater > 0 && <span className="block text-xs text-sky-100/90">+{route.daysLater} {route.daysLater === 1 ? 'day' : 'days'}</span>}
              </p>
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-white/15 pt-5 xl:grid-cols-4">
            <Fact label="Departs">{dep.day}</Fact>
            <Fact label="Booking">{trip.reference}</Fact>
            <Fact label="PNR">{trip.pnr ?? 'Not yet'}</Fact>
            <Fact label="Passengers">{trip.passengersCount}</Fact>
          </dl>
          <p className="mt-4 text-xs text-sky-100/75">Times are in Addis Ababa time.</p>
        </div>

        {/* The stub, past a dashed tear line */}
        <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-300 bg-[#F4F8FD] p-5 md:w-56 md:flex-col md:items-stretch md:justify-center md:border-b-0 md:border-l md:p-6 md:text-center">
          <div>
            {when && <p className="text-2xl font-bold text-[#0B2D57]">{when}</p>}
            {badge && <span className={cn('mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', badge.className)}>{badge.label}</span>}
          </div>
          <Button asChild className="h-10 bg-[#1769AA] text-white hover:bg-[#0B56A4] md:mt-3">
            <Link to={`/portal/bookings/${trip.id}`}>View booking</Link>
          </Button>
        </div>
      </div>
      <div className="px-3 py-5 sm:px-7">
        <TripStepper current={stepIndex(trip.ticketStatus)} />
      </div>
    </section>
  );
}

function TripStepper({ current }: { current: number }) {
  return (
    <ol className="grid grid-cols-4" aria-label="Booking progress">
      {STEPS.map((label, i) => {
        const done = i <= current;
        const next = i === current + 1;
        return (
          <li key={label} className="relative flex flex-col items-center" aria-current={i === current ? 'step' : undefined}>
            {/* connector to the next step */}
            {i < STEPS.length - 1 && <span aria-hidden className={cn('absolute top-[11px] left-1/2 h-0.5 w-full', i < current ? 'bg-emerald-600' : 'bg-slate-200')} />}
            <span
              aria-hidden
              className={cn('relative grid size-6 place-items-center rounded-full ring-4 ring-white', done ? 'bg-emerald-600 text-white' : cn('border-2 bg-white', next ? 'border-[#1769AA]' : 'border-slate-300'))}
            >
              {done && <Check className="size-3.5 stroke-[3]" />}
            </span>
            <span className={cn('mt-2 text-center text-xs sm:text-sm', done ? 'font-medium text-[#102A43]' : next ? 'font-medium text-[#1769AA]' : 'text-slate-500')}>
              {label}
              <span className="sr-only">{done ? ', done' : next ? ', next' : ', later'}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Nothing booked: the same navy ground as the boarding pass, with the route still to be drawn. */
function NoTrip() {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-[#0B2D57] p-6 text-white sm:p-9">
      <svg viewBox="0 0 400 160" aria-hidden className="pointer-events-none absolute right-0 bottom-0 hidden h-full md:block">
        <path d="M20 140 Q 170 -30 360 60" fill="none" stroke="#7DD3FC" strokeOpacity=".7" strokeWidth="1.5" strokeDasharray="1 7" strokeLinecap="round" />
        <circle cx="20" cy="140" r="4" fill="#7DD3FC" />
        <circle cx="360" cy="60" r="5" fill="none" stroke="#7DD3FC" strokeWidth="1.5" />
      </svg>
      <div className="relative max-w-md">
        <h2 className="text-2xl font-semibold">Where to next?</h2>
        <p className="mt-2 text-base text-sky-100/90">You have no upcoming trips. Tell us where you want to go and we will send you flight options.</p>
        <Button asChild className="mt-5 h-10 bg-white text-[#0B2D57] hover:bg-sky-50">
          <Link to="/portal/inquiries">Plan a trip</Link>
        </Button>
      </div>
    </section>
  );
}

function TripTotals({ stats }: { stats: PortalDashboardStats }) {
  const rows = [
    { label: 'Active trips', value: stats.activeTrips, to: '/portal/bookings' },
    { label: 'Completed trips', value: stats.completedTrips, to: '/portal/bookings' },
    { label: 'All bookings', value: stats.totalBookings, to: '/portal/bookings' },
    { label: 'Trip inquiries', value: stats.inquiriesCount, to: '/portal/inquiries' },
  ];
  return (
    <ul className="mt-2 -mb-2 grid grid-cols-2 gap-x-8 lg:grid-cols-1 lg:divide-y lg:divide-slate-100">
      {rows.map((r) => (
        <li key={r.label}>
          <Link to={r.to} className={cn('-mx-2 flex items-center justify-between rounded-lg px-2 py-2.5 text-base text-slate-600 transition-colors hover:bg-slate-50', FOCUS)}>
            {r.label}
            <span className="text-lg font-semibold tabular-nums text-[#102A43]">{r.value}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/* ---------- page ---------- */

export function PortalDashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['portal', 'dashboard'],
    queryFn: () => portalFetch<PortalDashboardData>('/portal/dashboard'),
  });
  const { data: notifications } = useQuery({
    queryKey: ['portal', 'notifications'],
    queryFn: () => portalFetch<PortalNotification[]>('/portal/notifications'),
    staleTime: 30_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-6" role="status" aria-label="Loading your dashboard">
        <Skeleton className="h-14 w-56 rounded-lg bg-slate-200" />
        <Skeleton className="h-80 w-full rounded-2xl bg-slate-200" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Skeleton className="h-72 rounded-2xl bg-slate-200 lg:col-span-2" />
          <Skeleton className="h-72 rounded-2xl bg-slate-200" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50/50 p-8 text-center">
        <AlertCircle className="mx-auto size-10 text-red-600" />
        <h3 className="mt-3 text-lg font-bold text-red-900">Couldn't load your dashboard</h3>
        <p className="mt-1 text-sm text-red-700">Check your connection, then try again.</p>
        <Button onClick={() => refetch()} variant="outline" className="mt-4 border-red-300">
          Try again
        </Button>
      </div>
    );
  }

  const { customer, stats, upcomingTrip, assignedAgent } = data;
  const unreadNotifications = notifications?.filter((n) => !n.isRead).length ?? 0;
  const firstName = customer.fullName.split(/\s+/)[0] ?? customer.fullName;
  const attention = attentionItems(
    { pending: data.pendingPayments ?? [], unreadMessages: stats.unreadMessages, openSupportCases: stats.openSupportCases, unreadNotifications },
    (amount, currency) => money(amount, currency),
  );

  const hasHistory = stats.totalBookings > 0 || stats.inquiriesCount > 0;
  const agentFirstName = assignedAgent?.name.split(/\s+/)[0];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#102A43]">Hello, {firstName}</h1>
          <p className="mt-1 text-base text-slate-600">
            {attention.length ? 'Here is what is coming up and what is waiting for you.' : hasHistory ? 'Nothing needs your attention right now.' : 'Welcome to your travel portal.'}
          </p>
        </div>
        {upcomingTrip && (
          <Button asChild variant="outline" className="h-10 gap-2 bg-white">
            <Link to="/portal/inquiries">
              <FileQuestion className="size-4" aria-hidden /> Plan a new trip
            </Link>
          </Button>
        )}
      </header>

      {/* Only what is urgent comes before the trip */}
      <NeedsAttention label="Urgent" items={attention.filter((i) => i.urgent)} />
      {upcomingTrip ? <BoardingPass trip={upcomingTrip} /> : <NoTrip />}
      <NeedsAttention label="Waiting for you" items={attention.filter((i) => !i.urgent)} />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {stats.totalBookings > 0 && (
            <Panel title="Payments due" action={<ViewAll to="/portal/payments" label="All payments" />}>
              <PaymentsDue items={data.pendingPayments ?? []} />
            </Panel>
          )}
          <Panel title="Recent activity">
            <RecentActivity items={data.recentActivity ?? []} />
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel title="Your travel agent">
            {assignedAgent ? (
              <div className="mt-4 flex items-center gap-3">
                <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-[#E7F1FC] text-base font-semibold text-[#0B56A4]">
                  {initials(assignedAgent.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold text-[#102A43]">{assignedAgent.name}</p>
                  <p className="text-sm text-slate-500">For bookings and changes</p>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-600">We will assign you an agent soon. Until then, our team answers your messages.</p>
            )}
            <Button asChild variant="outline" className="mt-4 h-10 w-full gap-2 border-[#1769AA]/40 bg-white text-[#1769AA] shadow-none hover:bg-[#E7F1FC] hover:text-[#0B56A4]">
              <Link to="/portal/messages">
                <MessageSquare className="size-4" aria-hidden />
                {agentFirstName ? `Message ${agentFirstName}` : 'Message us'}
              </Link>
            </Button>
          </Panel>
          {hasHistory && (
            <Panel title="Your trips">
              <TripTotals stats={stats} />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
export default PortalDashboardPage;
