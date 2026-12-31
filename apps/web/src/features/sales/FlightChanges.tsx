import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRing, CalendarClock, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { DateTimePicker } from '@/components/app/DatePickers';
import { StatusBadge } from '@/components/app/StatusBadge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AIRLINE_LIST } from '@/components/app/AirlineNames';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { DELIVERY_STATUS, failureText, type DeliveryStatus } from '../messages/delivery';
import AirportPicker from '../shared/AirportPicker';
import { Field } from '../shared/records';
import { useRescheduleSale, type SaleDetail } from './api';
import { flightProblem, nextFlight, withMissing, type EditedFlight } from './flights';

interface Reminder {
  id: string;
  status: DeliveryStatus;
  scheduledFor: string | null;
  sentAt: string | null;
  createdAt: string;
  failureKind: string | null;
}

/** TG-05: the departure reminders of this sale and what became of each. */
export function Reminders({ saleId }: { saleId: string }) {
  const q = useQuery({ queryKey: ['sales', 'reminders', saleId], queryFn: ({ signal }) => apiFetch<{ data: Reminder[] }>(`/sales/${saleId}/reminders`, { signal }) });
  if (q.isError) return <p className="mt-5 text-sm text-destructive">Could not load the reminders.</p>;
  if (!q.data) return null;
  return (
    <section aria-labelledby="reminders" className="mt-5">
      <h3 id="reminders" className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <BellRing className="size-4 text-primary" aria-hidden /> Departure reminders
      </h3>
      {q.data.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">When the tickets are issued, the reminder is set to go out before the flight (the hours are in Settings).</p>
      ) : (
        <ul className="divide-y rounded-lg border text-sm">
          {q.data.data.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 p-3">
              <span>
                {r.status === 'QUEUED' && r.scheduledFor && new Date(r.scheduledFor) > new Date() && 'Will be sent '}
                {r.status === 'SENT' && 'Sent '}
                {formatDateTime(r.sentAt ?? r.scheduledFor ?? r.createdAt)}
                {r.failureKind && <span className="text-muted-foreground"> · {failureText(r.failureKind)}</span>}
              </span>
              <StatusBadge value={r.status} table={DELIVERY_STATUS} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The airline moved a flight, or a flight of the trip still has to be added (the way back, the next city). Opens with the
 * missing flights started. Reminders move with the times; the price does not change.
 */
export function RescheduleDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const save = useRescheduleSale(sale.id);
  const [reason, setReason] = useState(sale.missingFlight ? 'Missing flight added' : '');
  const [flights, setFlights] = useState<EditedFlight[]>(() => {
    const now = [...sale.segments]
      .sort((a, b) => a.sequence - b.sequence)
      .map(({ airline, flightNo, origin, destination, departAt, arriveAt, travelClass }) => ({ airline, flightNo, origin, destination, departAt, arriveAt, travelClass }));
    return withMissing(now, sale.missingFlight);
  });
  const set = (i: number, patch: Partial<EditedFlight>) => setFlights(flights.map((f, n) => (n === i ? { ...f, ...patch } : f)));
  const problems = flights.map((_, i) => flightProblem(flights, i));

  const submit = async () => {
    try {
      await save.mutateAsync({ version: sale.version, reason: reason.trim(), segments: flights.map(({ added: _added, planned: _planned, ...f }) => f) });
      toast.success('Flights changed; reminders follow the new times');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not change the flights.'));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Change flights of {sale.reference}</DialogTitle>
          <DialogDescription>Times are Addis Ababa time (EAT). The price does not change.</DialogDescription>
        </DialogHeader>
        {flights.map((f, i) => (
          <fieldset key={i} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-semibold">
              Flight {i + 1}: {f.origin || '?'} → {f.destination || '?'}
            </legend>
            <Field label="From">{(id) => <AirportPicker id={id} value={f.origin} onChange={(v) => set(i, { origin: v })} placeholder="City or airport" />}</Field>
            <Field label="To">{(id) => <AirportPicker id={id} value={f.destination} onChange={(v) => set(i, { destination: v })} placeholder="City or airport" />}</Field>
            <Field label="Airline">{(id) => <Input id={id} list={AIRLINE_LIST} maxLength={100} value={f.airline} onChange={(e) => set(i, { airline: e.target.value })} />}</Field>
            <Field label="Flight no.">{(id) => <Input id={id} maxLength={8} value={f.flightNo} onChange={(e) => set(i, { flightNo: e.target.value.toUpperCase() })} />}</Field>
            <Field label="Departs">{(id) => <DateTimePicker id={id} value={f.departAt || undefined} onChange={(v) => v && set(i, { departAt: v })} />}</Field>
            <Field label="Arrives">{(id) => <DateTimePicker id={id} value={f.arriveAt || undefined} onChange={(v) => v && set(i, { arriveAt: v })} />}</Field>
            <div className="flex items-center justify-between gap-3 sm:col-span-2">
              <p role="status" className="text-sm text-destructive">
                {problems[i]}
                {f.planned && <span className="block text-muted-foreground">Planned for {formatCalendarDate(f.planned)}</span>}
              </p>
              {f.added && (
                <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setFlights(flights.filter((_, n) => n !== i))}>
                  <Trash2 className="size-4" /> Remove flight {i + 1}
                </Button>
              )}
            </div>
          </fieldset>
        ))}
        <Button type="button" variant="outline" className="justify-self-start" disabled={flights.length >= 16} onClick={() => setFlights([...flights, nextFlight(flights)])}>
          <Plus className="size-4" /> Add flight
        </Button>
        <Field label="Why do the flights change?">{(id) => <Textarea id={id} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!reason.trim() || problems.some(Boolean) || save.isPending} onClick={submit}>
            {save.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CalendarClock className="size-4" />} Change flights
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
