import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  FileQuestion,
  LifeBuoy,
  MessageSquare,
  MessageSquareText,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import { attentionItems, countdown, tripDate, type AttentionItem } from './portalDashboard';
import type {
  PortalDashboardData,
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

function Panel({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(16,42,67,0.06)] ring-1 ring-slate-200/70 sm:p-6', className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[#102A43]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function ViewAll({ to, label = 'View all' }: { to: string; label?: string }) {
  return (
    <Link
      to={to}
      className="flex shrink-0 items-center gap-1 rounded text-sm font-semibold text-[#1769AA] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
    >
      {label}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

/** Small status label for an activity row ("PENDING" → "Pending"), coloured by how settled it is. */
function StatusPill({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone = ['PENDING', 'PAYMENT_PENDING', 'OPEN', 'IN_PROGRESS', 'RESERVED', 'PARTIAL'].includes(s)
    ? 'bg-amber-50 text-amber-700 ring-amber-600/20'
    : ['FAILED', 'REJECTED', 'CANCELLED', 'VOID', 'REFUNDED'].includes(s)
      ? 'bg-rose-50 text-rose-700 ring-rose-600/20'
      : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
  const label = s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
  return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1', tone)}>{label}</span>;
}

function RecentActivity({ items }: { items: PortalRecentActivity[] }) {
  if (items.length === 0) {
    return (
      <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 px-6 py-8 text-center">
        <Clock className="size-7 text-slate-300" aria-hidden />
        <p className="mt-2 font-semibold text-[#102A43]">No activity yet</p>
        <p className="mt-1 text-sm text-slate-500">Bookings, payments and support updates will appear here.</p>
      </div>
    );
  }
  return (
    <ul className="mt-3 divide-y divide-slate-100">
      {items.slice(0, 5).map((a) => {
        const style = ACTIVITY_STYLE[a.type] ?? ACTIVITY_STYLE.BOOKING;
        const Icon = style.icon;
        return (
          <li key={a.id}>
            <Link
              to={a.link}
              className="-mx-2 flex items-start gap-3.5 rounded-lg px-2 py-3 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
            >
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', style.className)}>
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-semibold text-[#102A43]">{a.title}</span>
                  {a.status && <StatusPill status={a.status} />}
                </span>
                <span className="block truncate text-[13px] text-slate-500">{a.description}</span>
              </span>
              <time dateTime={a.timestamp} className="shrink-0 pt-0.5 text-xs text-slate-400">
                {timeAgo(a.timestamp)}
              </time>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function PaymentsDue({ items }: { items: PortalPendingPayment[] }) {
  const owing = items.filter((p) => Number(p.balance) > 0);
  if (owing.length === 0) {
    return (
      <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl bg-emerald-50/60 px-6 py-8 text-center">
        <span className="grid size-11 place-items-center rounded-full bg-emerald-500 text-white">
          <Check className="size-5 stroke-[3]" aria-hidden />
        </span>
        <p className="mt-3 font-semibold text-[#102A43]">You're all paid up</p>
        <p className="mt-1 text-sm text-slate-500">No balance is due on your bookings.</p>
      </div>
    );
  }
  return (
    <ul className="mt-4 space-y-3">
      {owing.slice(0, 3).map((p) => {
        const paid = Number(p.totalPaid);
        const due = Number(p.amountDue);
        const pct = due > 0 ? Math.min(100, Math.max(0, Math.round((paid / due) * 100))) : 0;
        return (
          <li key={p.id}>
            <Link
              to={`/portal/bookings/${p.id}`}
              className="block rounded-xl border border-slate-200/80 p-3.5 transition-colors hover:border-[#1769AA]/40 hover:bg-slate-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#102A43]">{p.destination}</p>
                  <p className="text-xs text-slate-500">
                    {p.reference}
                    {p.dueDate && (
                      <>
                        {' · '}
                        {p.dueDate < new Date().toISOString().slice(0, 10) ? (
                          <span className="font-semibold text-rose-600">Overdue since {longDate(p.dueDate)}</span>
                        ) : (
                          `Due ${longDate(p.dueDate)}`
                        )}
                      </>
                    )}
                  </p>
                </div>
                <p className="shrink-0 text-sm font-bold text-rose-600">{money(p.balance, p.currency)}</p>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                <div className="h-full rounded-full bg-[#1769AA]" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                {money(p.totalPaid, p.currency)} of {money(p.amountDue, p.currency)} paid
              </p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function StatCard({ icon: Icon, label, value, hint, to }: { icon: LucideIcon; label: string; value: React.ReactNode; hint?: string; to: string }) {
  return (
    <Link
      to={to}
      className="group flex items-start justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/70 transition-colors hover:ring-[#1769AA]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/50"
    >
      <span className="min-w-0">
        <span className="block text-[13px] text-slate-500">{label}</span>
        <span className="mt-1 block text-2xl leading-tight font-semibold tabular-nums text-[#102A43]">{value}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>}
      </span>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#E7F1FC] text-[#1769AA]">
        <Icon className="size-[18px]" aria-hidden />
      </span>
    </Link>
  );
}

const ATTENTION_ICON: Record<AttentionItem['key'], LucideIcon> = { payment: CreditCard, messages: MessageSquareText, support: LifeBuoy, notifications: Bell };

/** One tap per thing that is waiting for the customer; a calm line when nothing is. */
function NeedsAttention({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) {
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-emerald-50/70 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-100">
        <CheckCircle2 className="size-4 shrink-0" aria-hidden />
        You're all set. Nothing needs your attention right now.
      </p>
    );
  }
  return (
    <section aria-labelledby="attention">
      <h2 id="attention" className="mb-2 text-sm font-semibold text-[#102A43]">
        Needs your attention
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((i) => {
          const Icon = ATTENTION_ICON[i.key];
          return (
            <li key={i.key}>
              <Link
                to={i.to}
                className={cn(
                  'flex h-full items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/50',
                  i.urgent ? 'ring-rose-200 hover:ring-rose-300' : 'ring-slate-200/70 hover:ring-[#1769AA]/40',
                )}
              >
                <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', i.urgent ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-700')}>
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-sm font-semibold', i.urgent ? 'text-rose-700' : 'text-[#102A43]')}>{i.title}</span>
                  <span className="block truncate text-[13px] text-slate-500">{i.detail}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The next trip as a boarding pass: route, times, flight and the countdown on the stub. */
function BoardingPass({ trip }: { trip: PortalUpcomingTrip }) {
  const first = trip.firstSegment;
  const last = trip.lastSegment;
  const dep = tripDate(first.departAt);
  const arr = tripDate(last.arriveAt);
  const when = countdown(first.departAt);
  const badge = STATUS_BADGE[trip.ticketStatus];
  const flights = trip.segmentsCount > 1 ? `${trip.segmentsCount} flights` : 'Direct';
  return (
    <section aria-labelledby="next-trip" className="overflow-hidden rounded-2xl bg-white shadow-[0_8px_30px_-12px_rgba(11,45,87,0.35)] ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B2D57] px-5 py-3 text-white sm:px-6">
        <h2 id="next-trip" className="flex items-center gap-2 text-sm font-semibold">
          <Plane className="size-4 text-sky-300" aria-hidden />
          Your next trip
        </h2>
        <span className="text-xs text-sky-100/90">
          {first.airline} {first.flightNo} · {first.travelClass}
        </span>
      </div>
      <div className="flex flex-col md:flex-row">
        <div className="min-w-0 flex-1 p-5 sm:p-6">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 sm:gap-5">
            <div>
              <p className="text-3xl font-bold tracking-tight text-[#102A43] sm:text-4xl">{first.origin}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                <PlaneTakeoff className="size-3.5" aria-hidden /> {dep.time}
              </p>
            </div>
            <div className="relative h-10" aria-hidden>
              <svg viewBox="0 0 200 40" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                <path d="M4 34 Q 100 -6 196 34" fill="none" stroke="#1769AA" strokeOpacity=".45" strokeWidth="1.5" strokeDasharray="2 6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className="absolute top-0 left-1/2 grid size-7 -translate-x-1/2 -translate-y-1/3 place-items-center rounded-full bg-white text-[#1769AA] ring-1 ring-slate-200">
                <Plane className="size-3.5" />
              </span>
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-slate-500">{flights}</span>
            </div>
            <div className="text-right">
              <p className="text-3xl font-bold tracking-tight text-[#102A43] sm:text-4xl">{last.destination}</p>
              <p className="mt-1 flex items-center justify-end gap-1 text-xs text-slate-500">
                <PlaneLanding className="size-3.5" aria-hidden /> {arr.time}
              </p>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-dashed border-slate-200 pt-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-500">Departs</dt>
              <dd className="font-semibold text-[#102A43]">{dep.day}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Booking</dt>
              <dd className="font-semibold text-[#102A43]">{trip.reference}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">PNR</dt>
              <dd className="font-semibold tracking-wide text-[#102A43]">{trip.pnr ?? 'Not yet'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Passengers</dt>
              <dd className="font-semibold text-[#102A43]">{trip.passengersCount}</dd>
            </div>
          </dl>
          <div className="mt-6">
            <TripStepper current={stepIndex(trip.ticketStatus)} />
          </div>
        </div>
        {/* The stub, separated by a dashed tear line */}
        <div className="relative flex flex-row items-center justify-between gap-4 border-t border-dashed border-slate-300 bg-[#F4F8FD] p-5 md:w-56 md:flex-col md:justify-center md:border-t-0 md:border-l md:text-center">
          <div>
            {when && <p className="text-2xl font-bold text-[#0B2D57]">{when}</p>}
            {badge && <span className={cn('mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', badge.className)}>{badge.label}</span>}
          </div>
          <Button asChild className="bg-[#1769AA] text-white hover:bg-[#0B56A4]">
            <Link to={`/portal/bookings/${trip.id}`}>View booking</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function TripStepper({ current }: { current: number }) {
  return (
    <ol className="relative grid grid-cols-4">
      {STEPS.map((label, i) => {
        const done = i <= current;
        const next = i === current + 1;
        return (
          <li key={label} className="relative flex flex-col items-center">
            {/* connector to the next step */}
            {i < STEPS.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  'absolute left-1/2 top-[13px] h-[3px] w-full rounded-full',
                  i < current ? 'bg-emerald-500' : 'bg-slate-200',
                )}
              />
            )}
            <span
              className={cn(
                'relative z-10 grid size-7 place-items-center rounded-full ring-4 ring-white',
                done
                  ? 'bg-emerald-500 text-white'
                  : next
                    ? 'bg-[#1769AA] text-white'
                    : 'border-2 border-slate-200 bg-white',
              )}
            >
              {done && <Check className="size-4 stroke-[3]" />}
              {next && <span className="size-2 rounded-full bg-white" />}
            </span>
            <span
              className={cn(
                'mt-2 text-center text-xs font-medium',
                done ? 'text-slate-700' : next ? 'text-[#1769AA]' : 'text-slate-400',
              )}
            >
              {label}
            </span>
            <span className="sr-only">{done ? '(done)' : next ? '(next)' : '(upcoming)'}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- page ---------- */

export function PortalDashboardPage() {
  const navigate = useNavigate();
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
      <div className="space-y-6">
        <Skeleton className="h-40 w-full rounded-2xl bg-slate-200" />
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24 rounded-2xl bg-slate-200" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Skeleton className="h-72 rounded-2xl bg-slate-200 xl:col-span-2" />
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#102A43]">Hello, {firstName}</h1>
          <p className="mt-1 text-sm text-slate-500">{upcomingTrip ? 'Here is your next trip and anything waiting for you.' : 'Welcome back to your travel portal.'}</p>
        </div>
        {upcomingTrip && (
          <Button asChild variant="outline" className="gap-2 bg-white">
            <Link to="/portal/inquiries">
              <FileQuestion className="size-4" aria-hidden /> Plan a new trip
            </Link>
          </Button>
        )}
      </header>

      {upcomingTrip ? (
        <BoardingPass trip={upcomingTrip} />
      ) : (
        <section className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-[#E7F1FC] text-[#1769AA]">
            <Plane className="size-6" aria-hidden />
          </span>
          <h2 className="mt-3 font-semibold text-[#102A43]">No upcoming trips</h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500">Tell us where you want to go and your agent will plan it with you.</p>
          <Button asChild className="mt-4 bg-[#1769AA] text-white hover:bg-[#0B56A4]">
            <Link to="/portal/inquiries">Plan a trip</Link>
          </Button>
        </section>
      )}

      <NeedsAttention items={attention} />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard icon={Plane} label="Bookings" value={stats.totalBookings} hint="All time" to="/portal/bookings" />
        <StatCard icon={PlaneTakeoff} label="Active trips" value={stats.activeTrips} hint="Booked, not yet flown" to="/portal/bookings" />
        <StatCard icon={Check} label="Completed trips" value={stats.completedTrips} hint="Travelled" to="/portal/bookings" />
        <StatCard icon={MessageSquareText} label="Inquiries" value={stats.inquiriesCount} hint="Trip requests" to="/portal/inquiries" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Panel title="Payments due" action={<ViewAll to="/portal/payments" />}>
          <PaymentsDue items={data.pendingPayments ?? []} />
        </Panel>
        <Panel title="Recent activity">
          <RecentActivity items={data.recentActivity ?? []} />
        </Panel>
        <section className="flex flex-col rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(16,42,67,0.06)] ring-1 ring-slate-200/70 sm:p-6">
          <h2 className="text-base font-semibold text-[#102A43]">Your travel agent</h2>
          {assignedAgent ? (
            <div className="mt-4 flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#1769AA] text-base font-semibold text-white">{initials(assignedAgent.name)}</span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-[#102A43]">{assignedAgent.name}</p>
                <p className="text-sm text-slate-500">Your contact for bookings and changes</p>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">An agent will be assigned to you soon. Until then, our team answers your messages.</p>
          )}
          <Button onClick={() => navigate('/portal/messages')} className="mt-6 h-10 w-full gap-2 bg-[#1769AA] text-white hover:bg-[#0B56A4] xl:mt-auto">
            <MessageSquare className="size-4" aria-hidden />
            {assignedAgent ? `Message ${assignedAgent.name.split(/\s+/)[0]}` : 'Message us'}
          </Button>
        </section>
      </div>
    </div>
  );
}
export default PortalDashboardPage;
