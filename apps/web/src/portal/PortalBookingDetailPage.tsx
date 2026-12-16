import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  HelpCircle,
  Luggage,
  MessageSquare,
  Plane,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PaymentStatusPill } from './PaymentStatusPill';
import { portalFetch } from './portalApi';
import { overpaidAmount } from './portalDashboard';
import type { PortalBookingDetail } from './portalTypes';

function TicketTimeline({ status }: { status: string }) {
  const steps = [
    { id: 'RESERVED', label: 'Reservation Placed' },
    { id: 'CONFIRMED', label: 'Booking Confirmed' },
    { id: 'TICKET_ISSUED', label: 'E-Ticket Issued' },
    { id: 'TRAVEL_COMPLETED', label: 'Journey Completed' },
  ];

  let activeIndex = 0;
  if (status === 'RESERVED') activeIndex = 0;
  else if (status === 'PAYMENT_PENDING' || status === 'CONFIRMED' || status === 'PAID') activeIndex = 1;
  else if (status === 'TICKET_ISSUED') activeIndex = 2;
  else if (status === 'TRAVEL_COMPLETED') activeIndex = 3;

  const isCancelled = status === 'CANCELLED' || status === 'REFUNDED';

  if (isCancelled) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-center">
        <ShieldAlert className="mx-auto size-6 text-rose-600" />
        <div className="mt-1 font-bold text-rose-900 text-sm">Booking Cancelled</div>
        <div className="text-xs text-rose-700">This travel reservation has been cancelled or refunded.</div>
      </div>
    );
  }

  return (
    <div className="w-full py-2">
      <div className="relative flex items-center justify-between">
        <div className="absolute left-0 top-1/2 -translate-y-1/2 h-1 w-full bg-slate-200" />
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 h-1 bg-[#1769AA] transition-all duration-300"
          style={{ width: `${(activeIndex / (steps.length - 1)) * 100}%` }}
        />

        {steps.map((s, idx) => {
          const isPassed = idx <= activeIndex;
          const isCurrent = idx === activeIndex;

          return (
            <div key={s.id} className="relative z-10 flex flex-col items-center">
              <div
                className={cn(
                  'grid size-8 place-items-center rounded-full border-2 text-xs font-bold transition-all',
                  isPassed
                    ? 'border-[#1769AA] bg-[#1769AA] text-white shadow-xs'
                    : 'border-slate-300 bg-white text-slate-400',
                  isCurrent && 'ring-4 ring-sky-100',
                )}
              >
                {isPassed ? <CheckCircle2 className="size-4" /> : idx + 1}
              </div>
              <span
                className={cn(
                  'mt-2 text-center text-xs font-medium',
                  isCurrent ? 'font-bold text-[#102A43]' : isPassed ? 'text-slate-700' : 'text-slate-400',
                )}
              >
                {s.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PortalBookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [requestType, setRequestType] = useState<'CANCELLATION' | 'MODIFICATION' | 'SPECIAL_ASSISTANCE'>('MODIFICATION');
  const [requestReason, setRequestReason] = useState('');
  const [requestSuccess, setRequestSuccess] = useState(false);

  const { data: booking, isLoading, error } = useQuery({
    queryKey: ['portal', 'booking', id],
    queryFn: () => portalFetch<PortalBookingDetail>(`/portal/bookings/${id}`),
    enabled: !!id,
  });

  const requestMutation = useMutation({
    mutationFn: (body: { type: string; reason: string }) =>
      portalFetch(`/portal/bookings/${id}/request`, { method: 'POST', body }),
    onSuccess: () => {
      setRequestSuccess(true);
      queryClient.invalidateQueries({ queryKey: ['portal', 'booking', id] });
      queryClient.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
      setTimeout(() => {
        setDialogOpen(false);
        setRequestSuccess(false);
        setRequestReason('');
      }, 2500);
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (error || !booking) {
    return (
      <Card className="border-red-200 bg-red-50/50 p-6 text-center">
        <AlertCircle className="mx-auto size-8 text-red-600" />
        <h3 className="mt-2 text-base font-semibold text-red-900">Booking not found</h3>
        <p className="mt-1 text-sm text-red-700">We could not load this reservation. It may not belong to your account.</p>
        <Button onClick={() => navigate('/portal/bookings')} variant="outline" className="mt-4">
          Back to Bookings
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Navigation Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/portal/bookings')}
            className="text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="size-4 mr-1.5" />
            <span>All Bookings</span>
          </Button>
          <span className="text-slate-300">/</span>
          <span className="font-bold text-[#102A43] text-lg">{booking.reference}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Change/Cancel Request Dialog */}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="border-slate-300 text-slate-700 hover:bg-slate-50">
                <HelpCircle className="size-4 mr-1.5" />
                <span>Request Change / Cancel</span>
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Request Booking Change</DialogTitle>
                <DialogDescription>
                  Submit a cancellation or date change request for booking {booking.reference}. Your assigned travel agent will review it immediately.
                </DialogDescription>
              </DialogHeader>

              {requestSuccess ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
                  <CheckCircle2 className="mx-auto size-8 text-emerald-600" />
                  <div className="mt-2 font-bold text-emerald-900 text-sm">Request Submitted Successfully</div>
                  <p className="mt-1 text-xs text-emerald-700">
                    A linked support ticket has been dispatched to your travel specialist.
                  </p>
                </div>
              ) : (
                <div className="space-y-4 py-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-700">Request Type</label>
                    <Select value={requestType} onValueChange={(v: any) => setRequestType(v)}>
                      <SelectTrigger className="mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MODIFICATION">Date / Flight Modification</SelectItem>
                        <SelectItem value="CANCELLATION">Booking Cancellation</SelectItem>
                        <SelectItem value="SPECIAL_ASSISTANCE">Special Assistance / Meal Request</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700">Reason / Details</label>
                    <Textarea
                      value={requestReason}
                      onChange={(e) => setRequestReason(e.target.value)}
                      placeholder="Please specify changes needed or reason for cancellation..."
                      rows={4}
                      className="mt-1 text-sm"
                    />
                  </div>

                  {requestMutation.isError && (
                    <div className="text-xs text-rose-600">
                      Could not submit request. Please ensure message has at least 5 characters.
                    </div>
                  )}
                </div>
              )}

              <DialogFooter>
                <Button variant="ghost" size="sm" onClick={() => setDialogOpen(false)} disabled={requestMutation.isPending}>
                  Close
                </Button>
                {!requestSuccess && (
                  <Button
                    size="sm"
                    disabled={requestMutation.isPending || requestReason.trim().length < 5}
                    onClick={() => requestMutation.mutate({ type: requestType, reason: requestReason })}
                    className="bg-[#1769AA] text-white"
                  >
                    {requestMutation.isPending ? 'Submitting...' : 'Send Request'}
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Quick Contact Agent */}
          <Button
            size="sm"
            onClick={() => navigate('/portal/messages')}
            className="bg-[#102A43] hover:bg-[#183d60] text-white gap-1.5"
          >
            <MessageSquare className="size-4" />
            <span>Chat Agent</span>
          </Button>
        </div>
      </div>

      {/* Booking Header Banner */}
      <Card className="border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 bg-gradient-to-r from-slate-50 to-sky-50/50 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-2xl font-extrabold text-[#102A43]">{booking.reference}</h2>
                <span className="rounded-full bg-blue-50 px-3 py-0.5 text-xs font-bold text-[#1769AA] ring-1 ring-blue-700/10">
                  {booking.ticketStatus.replace('_', ' ')}
                </span>
                <PaymentStatusPill status={booking.paymentStatus} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Booked on {formatCalendarDate(booking.saleDate)}
                {booking.pnr && (
                  <>
                    {' '}· Airline PNR: <span className="font-mono font-bold text-slate-800">{booking.pnr}</span>
                  </>
                )}
              </p>
            </div>

            <div className="text-right">
              <div className="text-xs text-slate-400 font-medium">Total Amount Due</div>
              <div className="text-2xl font-extrabold text-slate-900">
                {formatMoney(booking.amountDue, booking.currency)}
              </div>
              {Number(booking.outstandingBalance) > 0 ? (
                <div className="text-xs font-bold text-amber-600">
                  Pending Balance: {formatMoney(booking.outstandingBalance, booking.currency)}
                </div>
              ) : booking.paymentStatus === 'OVERPAID' ? (
                <div className="text-xs font-bold text-purple-700">Overpaid by: {formatMoney(overpaidAmount(booking), booking.currency)}</div>
              ) : (
                <div className="text-xs font-bold text-emerald-600 flex items-center justify-end gap-1">
                  <CheckCircle2 className="size-3.5" /> Fully Reconciled
                </div>
              )}
            </div>
          </div>

          {/* Progress Timeline */}
          <div className="mt-8 pt-4 border-t border-slate-200/60">
            <TicketTimeline status={booking.ticketStatus} />
          </div>
        </div>
      </Card>

      {/* Flight Itinerary Segments */}
      <Card className="border-slate-200 bg-white shadow-xs">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Plane className="size-5 text-[#1769AA]" />
            <CardTitle className="text-base font-bold text-slate-900">Flight Itinerary & Schedule</CardTitle>
          </div>
          <CardDescription className="text-xs text-slate-500">Times displayed in East Africa Time (EAT, UTC+3)</CardDescription>
        </CardHeader>
        <CardContent className="p-6 space-y-4">
          {booking.segments.map((seg, i) => (
            <div
              key={i}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 transition hover:bg-slate-50 hover:border-slate-300"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                {/* Origin */}
                <div>
                  <div className="text-3xl font-black text-[#102A43]">{seg.origin}</div>
                  <div className="text-xs text-slate-500 font-medium">Departure</div>
                  <div className="mt-1 font-semibold text-slate-800 text-sm">{formatDateTime(seg.departAt)}</div>
                </div>

                {/* Mid Flight details */}
                <div className="flex flex-1 flex-col items-center px-4">
                  <div className="text-xs font-bold text-[#1769AA]">
                    {seg.airline} · {seg.flightNo}
                  </div>
                  <div className="relative my-2 w-full max-w-[200px] border-t-2 border-dashed border-sky-400">
                    <Plane className="absolute -top-2.5 left-1/2 -translate-x-1/2 size-5 text-[#1769AA]" />
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 flex items-center gap-2">
                    <span>{seg.travelClass}</span>
                    <span>·</span>
                    <span className="flex items-center gap-1">
                      <Luggage className="size-3" /> Standard Baggage Included
                    </span>
                  </div>
                </div>

                {/* Destination */}
                <div className="text-right">
                  <div className="text-3xl font-black text-[#102A43]">{seg.destination}</div>
                  <div className="text-xs text-slate-500 font-medium">Arrival</div>
                  <div className="mt-1 font-semibold text-slate-800 text-sm">{formatDateTime(seg.arriveAt)}</div>
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Split: Passenger Manifest & Payment Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Passenger Manifest */}
        <Card className="border-slate-200 bg-white shadow-xs">
          <CardHeader className="pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Users className="size-5 text-[#1769AA]" />
              <CardTitle className="text-base font-bold text-slate-900">Passenger Manifest</CardTitle>
            </div>
            <CardDescription className="text-xs text-slate-500">Travelers registered on this reservation</CardDescription>
          </CardHeader>
          <CardContent className="p-5 space-y-3">
            {booking.passengers.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-sm"
              >
                <div className="flex items-center gap-3">
                  <div className="grid size-8 place-items-center rounded-full bg-blue-100 text-[#1769AA] font-bold text-xs">
                    {p.firstName.charAt(0)}
                  </div>
                  <div>
                    <div className="font-bold text-slate-900">{p.fullName}</div>
                    <div className="text-xs text-slate-500 capitalize">
                      {p.passengerType} · {p.nationality ?? 'Standard'}
                    </div>
                  </div>
                </div>

                <div className="text-right text-xs">
                  {p.ticketNumber && (
                    <div className="font-mono font-medium text-slate-700">Ticket #{p.ticketNumber}</div>
                  )}
                  {p.passportMasked ? (
                    <div className="font-mono text-slate-500">Passport: {p.passportMasked}</div>
                  ) : (
                    <div className="text-slate-400">Passport on file</div>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Payments Ledger for this booking */}
        <Card className="border-slate-200 bg-white shadow-xs">
          <CardHeader className="pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <CreditCard className="size-5 text-[#1769AA]" />
              <CardTitle className="text-base font-bold text-slate-900">Payment Breakdown</CardTitle>
            </div>
            <CardDescription className="text-xs text-slate-500">Invoices and transactions for this booking</CardDescription>
          </CardHeader>
          <CardContent className="p-5 space-y-3">
            <div className="space-y-1.5 rounded-lg bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between text-xs text-slate-500">
                <span>Subtotal Fares</span>
                <span>{formatMoney(booking.subtotal, booking.currency)}</span>
              </div>
              <div className="flex justify-between text-xs text-slate-500">
                <span>Taxes & Service Fees</span>
                <span>{formatMoney(Number(booking.serviceFee) + Number(booking.taxAmount), booking.currency)}</span>
              </div>
              {Number(booking.discount) > 0 && (
                <div className="flex justify-between text-xs text-emerald-600">
                  <span>Discount Applied</span>
                  <span>-{formatMoney(booking.discount, booking.currency)}</span>
                </div>
              )}
              <div className="border-t border-slate-200 pt-2 flex justify-between font-bold text-slate-900">
                <span>Total Amount Due</span>
                <span>{formatMoney(booking.amountDue, booking.currency)}</span>
              </div>
              <div className="flex justify-between font-bold text-emerald-700 text-xs">
                <span>Total Confirmed Payments</span>
                <span>{formatMoney(booking.totalPaid, booking.currency)}</span>
              </div>
            </div>

            {booking.payments.length > 0 ? (
              <div className="space-y-2 pt-2">
                <div className="text-xs font-semibold text-slate-700">Payment Receipts:</div>
                {booking.payments.map((pm) => (
                  <div
                    key={pm.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-800">{pm.paymentReference}</div>
                      <div className="text-slate-400">{formatDateTime(pm.paidAt)} · via {pm.method}</div>
                    </div>
                    <div className="text-right">
                      <div className={cn('font-bold', pm.isRefund ? 'text-rose-600' : 'text-slate-900')}>
                        {pm.isRefund ? '-' : ''}{formatMoney(Math.abs(Number(pm.amount)), pm.currency)}
                      </div>
                      <span className="text-[10px] font-semibold text-emerald-700">{pm.status}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-center py-4 text-xs text-slate-400">No payment receipts issued yet</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
export default PortalBookingDetailPage;
