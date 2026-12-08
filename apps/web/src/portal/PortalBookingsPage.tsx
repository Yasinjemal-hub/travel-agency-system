import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Plane,
  Search,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import type { PortalBooking } from './portalTypes';

function TicketStatusPill({ status }: { status: string }) {
  let style = 'bg-slate-100 text-slate-700 border-slate-200';
  if (status === 'TICKET_ISSUED') style = 'bg-emerald-50 text-emerald-700 border-emerald-200';
  else if (status === 'CONFIRMED' || status === 'PAID') style = 'bg-blue-50 text-blue-700 border-blue-200';
  else if (status === 'RESERVED' || status === 'PAYMENT_PENDING') style = 'bg-amber-50 text-amber-700 border-amber-200';
  else if (status === 'CANCELLED' || status === 'REFUNDED') style = 'bg-rose-50 text-rose-700 border-rose-200';
  else if (status === 'TRAVEL_COMPLETED') style = 'bg-slate-100 text-slate-800 border-slate-300';

  return (
    <span className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider', style)}>
      {status.replace('_', ' ')}
    </span>
  );
}

function PaymentStatusPill({ status }: { status: string }) {
  if (status === 'PAID') {
    return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-600/20">PAID</span>;
  }
  if (status === 'PARTIAL') {
    return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-600/20">PARTIAL</span>;
  }
  return <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-600/20">UNPAID</span>;
}

export function PortalBookingsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  // The top-bar search navigates here with ?q=…; follow it when it changes while this page is open.
  useEffect(() => {
    setSearch(searchParams.get('q') ?? '');
  }, [searchParams]);
  const [filter, setFilter] = useState<string>('ALL');

  const { data: bookings, isLoading, error, refetch } = useQuery({
    queryKey: ['portal', 'bookings'],
    queryFn: () => portalFetch<PortalBooking[]>('/portal/bookings'),
  });

  const filtered = (bookings ?? []).filter((b) => {
    const matchesSearch =
      b.reference.toLowerCase().includes(search.toLowerCase()) ||
      (b.pnr?.toLowerCase().includes(search.toLowerCase()) ?? false) ||
      b.segments.some(
        (s) =>
          s.origin.toLowerCase().includes(search.toLowerCase()) ||
          s.destination.toLowerCase().includes(search.toLowerCase()) ||
          s.airline.toLowerCase().includes(search.toLowerCase()) ||
          s.flightNo.toLowerCase().includes(search.toLowerCase()),
      );

    if (!matchesSearch) return false;
    if (filter === 'ACTIVE') return ['RESERVED', 'PAYMENT_PENDING', 'PAID', 'TICKET_ISSUED'].includes(b.ticketStatus);
    if (filter === 'COMPLETED') return b.ticketStatus === 'TRAVEL_COMPLETED';
    if (filter === 'CANCELLED') return b.ticketStatus === 'CANCELLED' || b.ticketStatus === 'REFUNDED';
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">My Bookings</h1>
          <p className="text-sm text-slate-500">View flight itineraries, e-ticket statuses, and manage your travel bookings.</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        {/* Search */}
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by ref, PNR, flight, city..."
            className="pl-9 h-9 text-sm bg-slate-50 border-slate-200"
          />
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'ALL', label: 'All Trips' },
            { id: 'ACTIVE', label: 'Active' },
            { id: 'COMPLETED', label: 'Completed' },
            { id: 'CANCELLED', label: 'Cancelled' },
          ].map((tab) => (
            <Button
              key={tab.id}
              variant={filter === tab.id ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setFilter(tab.id)}
              className={cn(
                'h-8 text-xs font-semibold rounded-lg',
                filter === tab.id ? 'bg-[#1769AA] text-white' : 'text-slate-600 hover:text-slate-900',
              )}
            >
              {tab.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Content Stream */}
      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      ) : error ? (
        <Card className="border-red-200 bg-red-50/50 p-6 text-center">
          <AlertCircle className="mx-auto size-8 text-red-600" />
          <h3 className="mt-2 text-base font-semibold text-red-900">Failed to load bookings</h3>
          <p className="mt-1 text-sm text-red-700">Please verify your connection and try again.</p>
          <Button onClick={() => refetch()} variant="outline" className="mt-4 border-red-300">
            Retry
          </Button>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed border-slate-200 p-12 text-center bg-white">
          <Plane className="mx-auto size-12 text-slate-300" />
          <h3 className="mt-3 text-base font-semibold text-slate-800">No bookings found</h3>
          <p className="mt-1 text-sm text-slate-500 max-w-sm mx-auto">
            {search ? 'No trips match your search criteria. Try resetting the filter.' : 'You do not have any bookings in this section yet.'}
          </p>
          {search && (
            <Button variant="outline" size="sm" onClick={() => setSearch('')} className="mt-4">
              Clear Search
            </Button>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          {filtered.map((b) => {
            const firstSeg = b.segments[0];
            const lastSeg = b.segments[b.segments.length - 1];

            return (
              <Card
                key={b.id}
                className="overflow-hidden border-slate-200 bg-white shadow-xs transition hover:shadow-md hover:border-slate-300"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-3 gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-bold text-slate-900 text-base">{b.reference}</span>
                    <TicketStatusPill status={b.ticketStatus} />
                    <PaymentStatusPill status={b.paymentStatus} />
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-500">
                    {b.pnr && (
                      <div>
                        PNR: <span className="font-mono font-bold text-slate-800">{b.pnr}</span>
                      </div>
                    )}
                    <div>Booked: {formatCalendarDate(b.saleDate)}</div>
                  </div>
                </div>

                <CardContent className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Flight hop overview */}
                    <div className="md:col-span-2 space-y-3">
                      {firstSeg ? (
                        <div className="flex items-center justify-between gap-4 rounded-lg bg-slate-50 p-4">
                          <div>
                            <div className="text-xl font-extrabold text-[#102A43]">{firstSeg.origin}</div>
                            <div className="text-xs text-slate-500">{formatDateTime(firstSeg.departAt)}</div>
                          </div>

                          <div className="flex flex-1 flex-col items-center px-4">
                            <span className="text-xs font-semibold text-slate-600">
                              {firstSeg.airline} {firstSeg.flightNo}
                            </span>
                            <div className="relative my-1.5 w-full max-w-[140px] border-t-2 border-dashed border-sky-300">
                              <Plane className="absolute -top-2 left-1/2 -translate-x-1/2 size-4 text-[#1769AA]" />
                            </div>
                            <span className="text-[11px] text-slate-400">
                              {b.segments.length > 1 ? `${b.segments.length} flight legs` : firstSeg.travelClass}
                            </span>
                          </div>

                          <div className="text-right">
                            <div className="text-xl font-extrabold text-[#102A43]">{lastSeg.destination}</div>
                            <div className="text-xs text-slate-500">{formatDateTime(lastSeg.arriveAt)}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
                          Flight segments are being prepared by your agent.
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                        <div className="flex items-center gap-1.5">
                          <Users className="size-3.5 text-slate-400" />
                          <span>{b.passengers.map((p) => p.name).join(', ') || 'No passengers listed'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Financial details & Action */}
                    <div className="flex flex-col justify-between border-t md:border-t-0 md:border-l border-slate-100 pt-4 md:pt-0 md:pl-6 space-y-4">
                      <div>
                        <div className="text-xs text-slate-400 font-medium">Total Amount</div>
                        <div className="text-xl font-bold text-slate-900">{formatMoney(b.amountDue, b.currency)}</div>

                        {Number(b.outstandingBalance) > 0 ? (
                          <div className="mt-1 text-xs text-amber-600 font-medium">
                            Balance Due: {formatMoney(b.outstandingBalance, b.currency)}
                          </div>
                        ) : (
                          <div className="mt-1 text-xs text-emerald-600 font-medium flex items-center gap-1">
                            <CheckCircle2 className="size-3.5" />
                            <span>Fully Paid</span>
                          </div>
                        )}
                      </div>

                      <Button
                        onClick={() => navigate(`/portal/bookings/${b.id}`)}
                        className="w-full bg-[#1769AA] hover:bg-[#13568c] text-white gap-2 font-medium"
                        size="sm"
                      >
                        <span>View Details</span>
                        <ArrowRight className="size-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
export default PortalBookingsPage;
