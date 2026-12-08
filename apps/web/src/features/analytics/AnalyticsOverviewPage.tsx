import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlarmClock, CalendarClock, CircleDollarSign, LifeBuoy, MailCheck, MailX, Plane, PlaneTakeoff, Receipt, RefreshCw, Ticket, Users, type LucideIcon } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DatePicker } from '@/components/app/DatePickers';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { EmptyState, ErrorState } from '@/components/app/States';
import { StatusBadge } from '@/components/app/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { dashboardCards, type DashboardCardKey, type DashboardData } from './dashboard';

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
  const [sp, setSp] = useSearchParams();
  const query = { from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined };
  const { data, isPending, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', query],
    queryFn: ({ signal }) => apiFetch<DashboardData<TicketStatus>>('/dashboard', { query, signal }),
    placeholderData: keepPreviousData,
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
              <DatePicker id="d-to" value={query.to ?? data?.period.to} onChange={(v) => set('to', v)} />
            </div>
            <Button variant="outline" size="icon" aria-label="Refresh dashboard" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
          </>
        }
      />
      {isError ? (
        <ErrorState title="Could not load the dashboard" error={error} onRetry={() => refetch()} />
      ) : isPending ? (
        <div aria-busy className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : (
        <div aria-busy={isFetching || undefined} className="space-y-6">
          <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {dashboardCards(data).map((c) => {
              const Icon = ICON[c.key];
              const alarm = c.alarm && c.value > 0;
              return (
                <Link key={c.key} to={c.to} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <StatCard
                    label={c.label}
                    hint={c.hint}
                    value={<span className={cn(alarm && 'text-destructive')}>{c.value.toLocaleString()}</span>}
                    tone={alarm ? 'warning' : 'primary'}
                    icon={<Icon className="size-5" aria-hidden />}
                  />
                </Link>
              );
            })}
          </section>
          <div className="grid gap-4 xl:grid-cols-2">
            <section aria-labelledby="per-day" className="rounded-xl border bg-card p-5 shadow-card">
              <h2 id="per-day" className="text-base font-semibold text-navy">
                Sales per day
              </h2>
              {data.salesTotals.length > 0 && <p className="text-sm text-muted-foreground">{data.salesTotals.map((t) => formatMoney(t.amount, t.currency)).join(' · ')}</p>}
              <SalesPerDay days={data.salesPerDay} />
            </section>
            <section aria-labelledby="recent" className="rounded-xl border bg-card p-5 shadow-card">
              <h2 id="recent" className="mb-2 text-base font-semibold text-navy">
                Latest sales
              </h2>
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
        </div>
      )}
    </>
  );
}

function SalesPerDay({ days }: { days: { date: string; count: number }[] }) {
  if (!days.length) return <EmptyState title="No sales in this period" />;
  const max = Math.max(...days.map((d) => d.count));
  return (
    <ul aria-label="Sales per day" className="mt-3 max-h-80 space-y-1.5 overflow-y-auto pr-2 text-sm">
      {days.map((d) => (
        <li key={d.date} className="grid grid-cols-[6rem_minmax(0,1fr)_2.5rem] items-center gap-3">
          <span className="text-muted-foreground tabular-nums">{formatCalendarDate(d.date)}</span>
          <span aria-hidden className="h-3 rounded-r bg-primary" style={{ width: `${(d.count / max) * 100}%` }} />
          <span className="text-right font-medium tabular-nums">{d.count}</span>
        </li>
      ))}
    </ul>
  );
}
