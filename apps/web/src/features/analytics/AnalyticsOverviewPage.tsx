import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlarmClock, ArrowDownRight, ArrowUpRight, CalendarClock, CircleDollarSign, LifeBuoy, MailCheck, MailX, Minus, Plane, PlaneTakeoff, Receipt, RefreshCw, Ticket, Users, X, type LucideIcon } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DatePicker } from '@/components/app/DatePickers';
import { AreaLineChart, ChartCard } from '@/components/charts';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { EmptyState, ErrorState } from '@/components/app/States';
import { StatusBadge } from '@/components/app/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { useAuth } from '@/auth/AuthProvider';
import { STANDARD_REPORTS } from '../reports/standardReports';
import { OverdueLimitDialog } from './OverdueLimitDialog';
import { change, dashboardCards, fillDays, previousPeriod, type Change, type DashboardCardKey, type DashboardData } from './dashboard';

const ICON: Record<DashboardCardKey, LucideIcon> = {
  customers: Users,
  inquiries: Plane,
  pendingInquiries: CalendarClock,
  overdueInquiries: AlarmClock,
  confirmedSales: Receipt,
  ticketsIssued: Ticket,
  upcomingDepartures: PlaneTakeoff,
  todaysDepartures: PlaneTakeoff,
  pendingPayments: CircleDollarSign,
  openCases: LifeBuoy,
  telegramSent: MailCheck,
  telegramFailed: MailX,
};

/** RPT-01: every figure comes from GET /dashboard and opens the list it was counted from. */
export default function AnalyticsOverviewPage() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const query = { from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined };
  const { data, isPending, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', query],
    queryFn: ({ signal }) => apiFetch<DashboardData<TicketStatus>>('/dashboard', { query, signal }),
    placeholderData: keepPreviousData,
  });
  // The same figures for the period just before, to show how each one moved. Asked only once the period is known.
  const prev = data ? previousPeriod(data.period) : undefined;
  const before = useQuery({
    queryKey: ['dashboard', prev],
    queryFn: ({ signal }) => apiFetch<DashboardData<TicketStatus>>('/dashboard', { query: prev, signal }),
    enabled: !!prev,
  });
  const set = (k: 'from' | 'to', v?: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={data ? `${formatCalendarDate(data.period.from)} – ${formatCalendarDate(data.period.to)}` : undefined}
        actions={
          <>
            <div className="w-40">
              <DatePicker id="d-from" value={query.from ?? data?.period.from} onChange={(v) => set('from', v)} />
            </div>
            <span className="text-sm text-muted-foreground">to</span>
            <div className="w-40">
              <DatePicker id="d-to" value={query.to ?? data?.period.to} min={query.from ?? data?.period.from} onChange={(v) => set('to', v)} />
            </div>
            {(query.from || query.to) && (
              <Button variant="ghost" size="sm" onClick={() => setSp({}, { replace: true })}>
                <X className="size-4" /> Clear dates
              </Button>
            )}
            <Button variant="outline" size="icon" aria-label="Refresh dashboard" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
          </>
        }
      />
      {isError ? (
        <ErrorState title="Could not load the dashboard" error={error} onRetry={() => refetch()} />
      ) : isPending ? (
        <div aria-busy className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-3">
            <Skeleton className="h-80 rounded-xl xl:col-span-2" />
            <Skeleton className="h-80 rounded-xl" />
          </div>
        </div>
      ) : (
        <div aria-busy={isFetching || undefined} className="space-y-6">
          <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {dashboardCards(data).map((c) => {
              const Icon = ICON[c.key];
              const alarm = c.alarm && c.value > 0;
              const old = before.data?.cards[c.key];
              const moved = c.perPeriod && typeof old === 'number' ? change(c.value, old, c.alarm) : undefined;
              const card = (
                <Link key={c.key} to={c.to} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <StatCard
                    label={c.label}
                    hint={c.hint}
                    value={<span className={cn(alarm && 'text-destructive')}>{c.value.toLocaleString()}</span>}
                    tone={alarm ? 'warning' : 'primary'}
                    icon={<Icon className="size-5" aria-hidden />}
                    trend={moved && <Trend change={moved} />}
                  />
                </Link>
              );
              if (c.key !== 'overdueInquiries' || !data.inquiryOverdueHours || !can(user?.role, 'TEMPLATES_SETTINGS', 'UPDATE')) return card;
              return (
                <div key={c.key} className="relative grid self-start">
                  {card}
                  <OverdueLimitDialog hours={data.inquiryOverdueHours} />
                </div>
              );
            })}
          </section>
          <div className="grid gap-4 xl:grid-cols-3">
            <ChartCard
              className="xl:col-span-2"
              title="Sales per day"
              subtitle={data.salesTotals.length > 0 ? `Total ${data.salesTotals.map((t) => formatMoney(t.amount, t.currency)).join(', ')}. Cancelled and refunded sales are not counted.` : 'Cancelled and refunded sales are not counted.'}
              empty={data.salesPerDay.length === 0}
              emptyMessage="No sales in this period."
              table={<DayTable days={fillDays(data.period, data.salesPerDay)} />}
            >
              <AreaLineChart
                data={fillDays(data.period, data.salesPerDay).map((d) => ({ label: formatCalendarDate(d.date).slice(0, 5), value: d.count, formattedValue: `${d.count} ${d.count === 1 ? 'sale' : 'sales'}` }))}
                seriesLabel={'Sales'}
                height={280}
                yAxisFormatter={(v) => (Number.isInteger(v) ? v.toLocaleString() : '')}
                ariaLabel={`Sales per day from ${formatCalendarDate(data.period.from)} to ${formatCalendarDate(data.period.to)}. Use the arrow keys to read each day, or switch to the table.`}
              />
            </ChartCard>
            <section aria-labelledby="recent" className="rounded-xl border bg-card p-5 shadow-card">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h2 id="recent" className="text-base font-semibold text-navy">
                  Latest sales
                </h2>
                <Link to="/sales" className="text-xs font-medium text-primary hover:underline">
                  All sales
                </Link>
              </div>
              {data.recentSales.length === 0 ? (
                <EmptyState title="No sales yet" />
              ) : (
                <ul className="divide-y">
                  {data.recentSales.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <div className="min-w-0">
                        <Link to={`/sales/${s.id}`} className="font-semibold text-primary hover:underline">
                          {s.reference}
                        </Link>
                        <div className="truncate text-muted-foreground">
                          {s.customer} · {s.route}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {s.amountDue && <div className="font-semibold tabular-nums">{formatMoney(s.amountDue, s.currency)}</div>}
                        <StatusBadge value={s.ticketStatus} table={TICKET_STATUS} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          {data.cards.upcomingDepartures !== null && <Departures />}
        </div>
      )}
    </>
  );
}

function Trend({ change: c }: { change: Change }) {
  const Icon = c.direction === 'up' ? ArrowUpRight : c.direction === 'down' ? ArrowDownRight : Minus;
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium whitespace-nowrap',
          c.good === null ? 'bg-slate-100 text-slate-600' : c.good ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700',
        )}
      >
        <Icon className="size-3.5" aria-hidden />
        {c.text}
      </span>
      {c.text !== 'Up from 0' && <span className="whitespace-nowrap text-muted-foreground">vs previous period</span>}
    </span>
  );
}

function DayTable({ days }: { days: { date: string; count: number }[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th scope="col" className="sticky top-0 bg-card py-2 font-medium">Day</th>
          <th scope="col" className="sticky top-0 bg-card py-2 text-right font-medium">Sales</th>
        </tr>
      </thead>
      <tbody>
        {days.map((d) => (
          <tr key={d.date} className="border-t">
            <td className="py-1.5 tabular-nums text-muted-foreground">{formatCalendarDate(d.date)}</td>
            <td className="py-1.5 text-right font-medium tabular-nums">{d.count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface DepartureReport {
  rows: Record<string, string | number | null>[];
}

/** The next departures, from the same report the "Upcoming departures" card opens (first 6 rows). */
function Departures() {
  const { user } = useAuth();
  const def = STANDARD_REPORTS.find((r) => r.key === 'upcoming-departures');
  const allowed = !!user && !!def?.roles.includes(user.role);
  const q = useQuery({
    queryKey: ['reports', 'standard', 'upcoming-departures', {}],
    queryFn: ({ signal }) => apiFetch<DepartureReport>('/reports/upcoming-departures', { signal }),
    enabled: allowed,
  });
  if (!allowed) return null;
  const rows = q.data?.rows.slice(0, 6) ?? [];
  return (
    <section aria-labelledby="departures" className="rounded-xl border bg-card p-5 shadow-card">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div>
          <h2 id="departures" className="text-base font-semibold text-navy">
            Next departures
          </h2>
          <p className="text-xs text-muted-foreground">The next 7 days, earliest first.</p>
        </div>
        <Link to="/reports/upcoming-departures" className="text-xs font-medium text-primary hover:underline">
          Full report
        </Link>
      </div>
      {q.isError ? (
        <ErrorState title="Could not load departures" error={q.error} onRetry={() => q.refetch()} />
      ) : q.isPending ? (
        <Skeleton className="h-32 w-full rounded-lg" />
      ) : rows.length === 0 ? (
        <EmptyState title="No departures in the next 7 days" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r, i) => (
            <li key={i} className="flex items-start gap-3 rounded-lg border bg-slate-50/60 p-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <PlaneTakeoff className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 text-sm">
                <div className="font-semibold text-navy">{r.route ?? '—'}</div>
                <div className="truncate text-muted-foreground">{r.passenger ?? r.customer ?? ''}</div>
                <div className="text-xs tabular-nums text-muted-foreground">
                  {r.departure} {r.flight ? `· ${r.flight}` : ''}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
