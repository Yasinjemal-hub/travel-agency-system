import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { linkToken, type TrackedInquiry } from './publicInquiry';
import PublicPage from './PublicPage';

const STAGE: Record<TrackedInquiry['stage'], { title: string; text: string }> = {
  WORKING: { title: 'We are working on it', text: 'A travel agent is checking seats and prices. The options appear here as soon as we send them.' },
  OPTIONS_READY: { title: 'Your options are ready', text: 'Prices and seats can change until the booking is made. To choose one, contact us and give your request number.' },
  BOOKED: { title: 'You are booked', text: 'We turned this request into a booking. For questions about payment or tickets, please contact us.' },
  CLOSED: { title: 'This request is closed', text: 'If you still want to travel, please contact us or send a new request.' },
};
const plural = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);

/** CR-001, WEB-03: one inquiry, for whoever holds its private link. */
export default function TrackInquiryPage() {
  const token = linkToken(useLocation().hash);
  const q = useQuery({
    queryKey: ['public', 'inquiry', token],
    queryFn: ({ signal }) => apiFetch<TrackedInquiry>('/public/inquiries/track', { method: 'POST', body: { token }, signal }),
    refetchInterval: (s) => (s.state.status === 'error' ? false : 60_000),
  });

  if (q.isPending)
    return (
      <PublicPage title="Your request">
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-hidden /> Loading…
        </p>
      </PublicPage>
    );
  if (!q.data)
    return (
      <PublicPage title="We can't show this request" subtitle={errorText(q.error)}>
        <div className="flex gap-2">
          <Button onClick={() => q.refetch()} variant="outline">
            Try again
          </Button>
          <Button asChild>
            <Link to="/request">Send a new request</Link>
          </Button>
        </div>
      </PublicPage>
    );

  const i = q.data;
  const travellers = [plural(i.adults, 'adult', 'adults'), plural(i.children, 'child', 'children'), plural(i.infants, 'infant', 'infants')].filter(Boolean).join(', ');
  const facts = [
    ['Trip', i.route],
    ['Departure', formatCalendarDate(i.travelDate)],
    ...(i.returnDate ? [['Return', formatCalendarDate(i.returnDate)]] : []),
    ['Travellers', travellers],
    ['Sent', formatDateTime(i.sentAt)],
  ];
  return (
    <PublicPage title={STAGE[i.stage].title} subtitle={STAGE[i.stage].text}>
      <section aria-label="Your request" className="rounded-xl border bg-card p-4 shadow-card sm:p-6">
        <h2 className="text-lg font-semibold text-navy">Request {i.reference}</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-sm text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      {i.options.length > 0 && (
        <section aria-label="Flight options" className="mt-6 space-y-4">
          <h2 className="text-lg font-semibold text-navy">{i.stage === 'BOOKED' ? 'Your flight' : 'Flight options'}</h2>
          {i.options.map((o) => (
            <article key={o.id} className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-card sm:flex-row sm:justify-between sm:p-6">
              <div className="space-y-1">
                <h3 className="font-semibold text-navy">
                  {o.airline} · {o.flightNumbers}
                </h3>
                <p className="text-sm">
                  {formatDateTime(o.departAt)} → {formatDateTime(o.arriveAt)}
                </p>
                <p className="text-sm text-muted-foreground">
                  {[o.stops === 0 ? 'Direct' : plural(o.stops, 'stop', 'stops'), o.travelClass, o.baggage && `Baggage: ${o.baggage}`].filter(Boolean).join(' · ')}
                </p>
                {o.conditions && <p className="whitespace-pre-line text-sm text-muted-foreground">{o.conditions}</p>}
              </div>
              <div className="sm:text-right">
                <p className="text-xl font-semibold text-navy">{formatMoney(o.totalPrice, o.currency)}</p>
                <p className="text-sm text-muted-foreground">for all travellers</p>
                {o.expiresAt && i.stage !== 'BOOKED' && <p className="text-sm text-muted-foreground">Price until {formatDateTime(o.expiresAt)}</p>}
              </div>
            </article>
          ))}
          <p className="text-sm text-muted-foreground">Times are Addis Ababa time.</p>
        </section>
      )}
    </PublicPage>
  );
}
