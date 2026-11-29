import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  ChevronRight,
  MessageSquare,
  MessageSquareText,
  Plane,
  Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import { PlanePhoto } from './PlanePhoto';
import type { PortalDashboardData, PortalNotification } from './portalTypes';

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

const STEPS = ['Booked', 'Confirmed', 'Ticket Issued', 'Travel'] as const;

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

/* ---------- pieces ---------- */

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
  to,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  tone: 'blue' | 'orange';
  to: string;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-4 rounded-2xl bg-white px-5 py-5 shadow-[0_2px_10px_rgba(16,42,67,0.06)] ring-1 ring-slate-200/60 transition hover:shadow-[0_6px_20px_rgba(16,42,67,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
    >
      <span
        className={cn(
          'grid size-14 shrink-0 place-items-center rounded-full',
          tone === 'blue' ? 'bg-[#E7F1FC] text-[#1769AA]' : 'bg-[#FFF1E3] text-[#F59E0B]',
        )}
      >
        <Icon className="size-6" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-slate-500">{label}</span>
        <span className="mt-0.5 block truncate text-2xl font-bold text-[#102A43]">{value}</span>
      </span>
    </Link>
  );
}

/** Destination thumbnail: a dusk city skyline over water. */
function CityThumbnail() {
  return (
    <svg viewBox="0 0 180 120" className="h-full w-full" aria-hidden preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="dashSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3B6FB6" />
          <stop offset="45%" stopColor="#A58BC4" />
          <stop offset="72%" stopColor="#F2A97A" />
          <stop offset="100%" stopColor="#F7C98B" />
        </linearGradient>
        <linearGradient id="dashWater" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5A7FB0" />
          <stop offset="100%" stopColor="#1F3F6B" />
        </linearGradient>
        <linearGradient id="dashTower" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2B3E63" />
          <stop offset="100%" stopColor="#16243F" />
        </linearGradient>
      </defs>
      <rect width="180" height="120" fill="url(#dashSky)" />
      <g fill="url(#dashTower)">
        <rect x="8" y="70" width="12" height="26" />
        <rect x="22" y="62" width="10" height="34" />
        <rect x="34" y="74" width="14" height="22" />
        <rect x="50" y="56" width="9" height="40" />
        <rect x="61" y="66" width="12" height="30" />
        {/* Tall spire tower */}
        <path d="M86 96 L86 44 L89 44 L89 26 L91 26 L91 8 L92 8 L93 26 L95 26 L95 44 L98 44 L98 96 Z" />
        <rect x="102" y="60" width="11" height="36" />
        <rect x="115" y="70" width="14" height="26" />
        <rect x="131" y="54" width="9" height="42" />
        <rect x="142" y="66" width="13" height="30" />
        <rect x="157" y="74" width="16" height="22" />
      </g>
      <g fill="#FCD9A5" opacity="0.8">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <rect key={i} x={91} y={50 + i * 6} width="2" height="2" />
        ))}
      </g>
      <rect y="96" width="180" height="24" fill="url(#dashWater)" />
      <rect x="86" y="96" width="12" height="20" fill="#2B3E63" opacity="0.35" />
      <path d="M0 101 H180 M20 107 H160" stroke="#F7C98B" strokeOpacity="0.35" strokeWidth="1" />
    </svg>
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
  const badge = upcomingTrip ? STATUS_BADGE[upcomingTrip.ticketStatus] : undefined;

  return (
    <div className="space-y-6">
      {/* Welcome banner with the airliner photo */}
      <section className="relative h-40 overflow-hidden rounded-2xl bg-[linear-gradient(100deg,#EEF5FD_0%,#DCEBFA_38%,#9CC4EE_68%,#4F92DA_100%)] shadow-[0_2px_10px_rgba(16,42,67,0.06)]">
        <div
          className="absolute inset-y-0 right-0 hidden md:block"
          style={{
            maskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.55) 28%, black 55%, black 90%, transparent 100%)',
            WebkitMaskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.55) 28%, black 55%, black 90%, transparent 100%)',
          }}
        >
          <PlanePhoto height={160} className="-mr-2" />
        </div>
        {/* soft clouds */}
        <div aria-hidden className="absolute -bottom-8 right-24 h-20 w-80 rounded-full bg-white/50 blur-2xl" />
        <div aria-hidden className="absolute -top-6 left-1/2 h-16 w-72 rounded-full bg-white/40 blur-2xl" />

        <div className="relative z-10 flex h-full flex-col justify-center px-7 sm:px-8">
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43] sm:text-[1.75rem]">
            Hello, {customer.fullName}! <span aria-hidden>👋</span>
          </h1>
          <p className="mt-1.5 text-[15px] text-slate-600">Welcome back to your travel portal.</p>
        </div>
      </section>

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Plane} label="My Bookings" value={stats.totalBookings} tone="blue" to="/portal/bookings" />
        <StatCard
          icon={Wallet}
          label="Pending Payments"
          value={money(stats.pendingBalance)}
          tone="blue"
          to="/portal/payments"
        />
        <StatCard
          icon={MessageSquareText}
          label="My Inquiries"
          value={stats.inquiriesCount}
          tone="blue"
          to="/portal/inquiries"
        />
        <StatCard icon={Bell} label="Notifications" value={unreadNotifications} tone="orange" to="/portal/notifications" />
      </div>

      {/* Upcoming trip + travel agent */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="flex flex-col rounded-2xl bg-white p-6 shadow-[0_2px_10px_rgba(16,42,67,0.06)] ring-1 ring-slate-200/60 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-[#102A43]">Upcoming Trip</h2>
            <Link
              to="/portal/bookings"
              className="flex items-center gap-1 rounded text-sm font-semibold text-[#1769AA] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
            >
              View All
              <ChevronRight className="size-4" />
            </Link>
          </div>

          {upcomingTrip ? (
            <>
              <Link
                to={`/portal/bookings/${upcomingTrip.id}`}
                className="mt-5 flex flex-col gap-5 rounded-xl sm:flex-row sm:items-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
              >
                <div className="h-28 w-full shrink-0 overflow-hidden rounded-xl shadow-sm sm:w-44">
                  <CityThumbnail />
                </div>
                <div className="flex min-w-0 flex-1 items-start justify-between gap-3 pt-1">
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold text-[#102A43]">
                      {upcomingTrip.firstSegment.origin} → {upcomingTrip.lastSegment.destination}
                    </h3>
                    <p className="mt-2 flex items-center gap-2 text-sm text-slate-500">
                      <Calendar className="size-4 text-slate-400" aria-hidden />
                      {longDate(upcomingTrip.departAt)}
                    </p>
                  </div>
                  {badge && (
                    <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-semibold', badge.className)}>
                      {badge.label}
                    </span>
                  )}
                </div>
              </Link>
              <div className="mt-8">
                <TripStepper current={stepIndex(upcomingTrip.ticketStatus)} />
              </div>
            </>
          ) : (
            <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 px-6 py-10 text-center">
              <Plane className="size-8 text-slate-300" aria-hidden />
              <p className="mt-3 font-semibold text-[#102A43]">No upcoming trips</p>
              <p className="mt-1 text-sm text-slate-500">Send us an inquiry and your agent will plan the next one.</p>
              <Button asChild className="mt-4 bg-[#1769AA] text-white hover:bg-[#0B56A4]">
                <Link to="/portal/inquiries">Make an inquiry</Link>
              </Button>
            </div>
          )}
        </section>

        <section className="flex flex-col rounded-2xl bg-white p-6 shadow-[0_2px_10px_rgba(16,42,67,0.06)] ring-1 ring-slate-200/60">
          <h2 className="text-lg font-bold text-[#102A43]">Your Travel Agent</h2>

          {assignedAgent ? (
            <div className="mt-5 flex items-center gap-4">
              <span className="grid size-20 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#38BDF8] to-[#1769AA] text-2xl font-bold text-white shadow-md ring-4 ring-sky-50">
                {initials(assignedAgent.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-base font-bold text-[#102A43]">{assignedAgent.name}</p>
                <p className="text-sm text-slate-500">Available for assistance</p>
              </div>
            </div>
          ) : (
            <p className="mt-5 text-sm text-slate-500">
              An agent will be assigned to you soon. Until then, our team answers your messages.
            </p>
          )}

          <Button
            onClick={() => navigate('/portal/messages')}
            className="mt-auto h-11 w-full gap-2 rounded-lg bg-[#1769AA] font-semibold text-white shadow-sm hover:bg-[#0B56A4] [&:not(:first-child)]:mt-8"
          >
            <MessageSquare className="size-4" aria-hidden />
            {assignedAgent ? 'Contact Agent' : 'Message us'}
          </Button>
        </section>
      </div>
    </div>
  );
}
export default PortalDashboardPage;
