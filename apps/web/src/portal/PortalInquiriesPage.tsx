import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  FileQuestion,
  MessageSquare,
  Plane,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import type { PortalInquiry } from './portalTypes';

function InquiryStatusBadge({ status }: { status: string }) {
  let style = 'bg-slate-100 text-slate-700 border-slate-200';
  if (status === 'NEW') style = 'bg-blue-50 text-blue-700 border-blue-200';
  else if (status === 'ASSIGNED' || status === 'CONTACTED') style = 'bg-purple-50 text-purple-700 border-purple-200';
  else if (status === 'QUOTED' || status === 'PRICE_CONFIRMED') style = 'bg-amber-50 text-amber-700 border-amber-200';
  else if (status === 'CONVERTED') style = 'bg-emerald-50 text-emerald-700 border-emerald-200';
  else if (status === 'LOST') style = 'bg-rose-50 text-rose-700 border-rose-200';

  return (
    <span className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider', style)}>
      {status.replace('_', ' ')}
    </span>
  );
}

export function PortalInquiriesPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');

  const { data: inquiries, isLoading, error, refetch } = useQuery({
    queryKey: ['portal', 'inquiries'],
    queryFn: () => portalFetch<PortalInquiry[]>('/portal/inquiries'),
  });

  const filtered = (inquiries ?? []).filter((inq) => {
    return (
      inq.reference.toLowerCase().includes(search.toLowerCase()) ||
      inq.origin.toLowerCase().includes(search.toLowerCase()) ||
      inq.destination.toLowerCase().includes(search.toLowerCase()) ||
      (inq.preferredAirline?.toLowerCase().includes(search.toLowerCase()) ?? false)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">My Travel Inquiries</h1>
          <p className="text-sm text-slate-500">Track quotes, flight options proposed by your agent, and request status.</p>
        </div>
        <Button
          onClick={() => navigate('/portal/messages')}
          className="bg-[#1769AA] hover:bg-[#13568c] text-white gap-2"
          size="sm"
        >
          <MessageSquare className="size-4" />
          <span>Request New Travel Quote</span>
        </Button>
      </div>

      {/* Search Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by reference, city, or airline..."
            className="pl-9 h-9 text-sm bg-slate-50 border-slate-200"
          />
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      ) : error ? (
        <Card className="border-red-200 bg-red-50/50 p-6 text-center">
          <AlertCircle className="mx-auto size-8 text-red-600" />
          <h3 className="mt-2 text-base font-semibold text-red-900">Unable to load inquiries</h3>
          <p className="mt-1 text-sm text-red-700">Please check your connection and try again.</p>
          <Button onClick={() => refetch()} variant="outline" className="mt-4">
            Retry
          </Button>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed border-slate-200 p-12 text-center bg-white">
          <FileQuestion className="mx-auto size-12 text-slate-300" />
          <h3 className="mt-3 text-base font-semibold text-slate-800">No travel inquiries</h3>
          <p className="mt-1 text-sm text-slate-500 max-w-sm mx-auto">
            {search ? 'No inquiries match your query.' : 'Submit a request to your travel agent to plan your next itinerary.'}
          </p>
          <Button
            onClick={() => navigate('/portal/messages')}
            className="mt-4 bg-[#102A43] text-white gap-2"
            size="sm"
          >
            <MessageSquare className="size-4" />
            <span>Chat With Agent</span>
          </Button>
        </Card>
      ) : (
        <div className="space-y-5">
          {filtered.map((inq) => (
            <Card key={inq.id} className="border-slate-200 bg-white shadow-xs overflow-hidden">
              <div className="flex flex-wrap items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-3 gap-3">
                <div className="flex items-center gap-3">
                  <span className="font-bold text-slate-900 text-base">{inq.reference}</span>
                  <InquiryStatusBadge status={inq.status} />
                  <span className="text-xs font-medium text-slate-500 uppercase">{inq.tripType.replace('_', ' ')}</span>
                </div>
                <div className="text-xs text-slate-500">
                  Requested on {formatCalendarDate(inq.createdAt)}
                </div>
              </div>

              <CardContent className="p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Route & Dates */}
                  <div className="md:col-span-2 space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="text-xl font-extrabold text-[#102A43]">{inq.origin}</div>
                      <div className="text-slate-400">→</div>
                      <div className="text-xl font-extrabold text-[#102A43]">{inq.destination}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 pt-1">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="size-3.5 text-slate-400" />
                        <span>Departure: {formatCalendarDate(inq.travelDate)}</span>
                        {inq.returnDate && <span>· Return: {formatCalendarDate(inq.returnDate)}</span>}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Users className="size-3.5 text-slate-400" />
                        <span>{inq.adults} Adult(s) {inq.children > 0 ? `, ${inq.children} Child` : ''}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Plane className="size-3.5 text-slate-400" />
                        <span>{inq.travelClass} Class</span>
                      </div>
                    </div>

                    {inq.notes && (
                      <div className="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-lg border border-slate-100 mt-2">
                        <span className="font-medium text-slate-700">Client Note: </span>
                        {inq.notes}
                      </div>
                    )}
                  </div>

                  {/* Agent & Budget */}
                  <div className="border-t md:border-t-0 md:border-l border-slate-100 pt-3 md:pt-0 md:pl-5 space-y-2 text-xs">
                    {inq.assignedAgent ? (
                      <div>
                        <div className="text-slate-400 font-medium">Assigned Agent</div>
                        <div className="font-bold text-slate-800">{inq.assignedAgent.name}</div>
                        <div className="text-slate-500 truncate">{inq.assignedAgent.email}</div>
                      </div>
                    ) : (
                      <div className="text-slate-400">Reviewing by Agency Desk</div>
                    )}

                    {inq.budget && (
                      <div className="pt-1">
                        <div className="text-slate-400 font-medium">Target Budget</div>
                        <div className="font-bold text-slate-900">{formatMoney(inq.budget, inq.budgetCurrency)}</div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Options Offered by Agent */}
                {inq.options.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="size-4 text-amber-500" />
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Flight Options Proposed by Agent ({inq.options.length})
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {inq.options.map((opt) => (
                        <div
                          key={opt.id}
                          className={cn(
                            'rounded-xl border p-4 transition',
                            opt.selected
                              ? 'border-emerald-300 bg-emerald-50/50 ring-1 ring-emerald-400'
                              : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                          )}
                        >
                          <div className="flex justify-between items-start">
                            <div>
                              <div className="font-bold text-sm text-slate-900">{opt.airline}</div>
                              <div className="text-xs text-slate-500">Flight {opt.flightNumbers} · {opt.travelClass}</div>
                            </div>
                            <div className="text-right">
                              <div className="font-extrabold text-[#102A43] text-base">
                                {formatMoney(opt.totalPrice, opt.currency)}
                              </div>
                              <span className="text-[10px] text-slate-400">Total Price</span>
                            </div>
                          </div>

                          <div className="mt-3 flex justify-between text-xs text-slate-600 border-t border-slate-200/60 pt-2">
                            <div>
                              <span className="text-slate-400">Dep: </span>
                              {formatDateTime(opt.departAt)}
                            </div>
                            <div>
                              <span className="text-slate-400">Arr: </span>
                              {formatDateTime(opt.arriveAt)}
                            </div>
                          </div>

                          {opt.conditions && (
                            <div className="mt-2 text-[11px] text-slate-500 italic">
                              {opt.conditions}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
export default PortalInquiriesPage;
