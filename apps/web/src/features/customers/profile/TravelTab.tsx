import { Link } from 'react-router-dom';
import { StatusBadge } from '@/components/app/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/format';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { useTravelHistory } from '../api';
import type { TravelSegment } from '../types';
import ModuleEmpty, { MiniTable, QueryError } from './ModuleEmpty';

function SegmentTable({ rows, label }: { rows: TravelSegment[]; label: string }) {
  return (
    <MiniTable
      label={label}
      rows={rows}
      columns={[
        { header: 'Departure', cell: (r) => formatDateTime(r.departAt) },
        { header: 'Route', cell: (r) => <span className="font-medium">{r.origin} → {r.destination}</span> },
        { header: 'Flight', cell: (r) => `${r.airline} ${r.flightNo}` },
        { header: 'Class', cell: (r) => r.travelClass },
        {
          header: 'Sale',
          cell: (r) => (
            <Link to={`/sales/${r.sale.id}`} className="font-semibold text-primary hover:underline">
              {r.sale.reference}
            </Link>
          ),
        },
        { header: 'Ticket', cell: (r) => <StatusBadge value={r.sale.ticketStatus as TicketStatus} table={TICKET_STATUS} /> },
      ]}
    />
  );
}

export default function TravelTab({ customerId }: { customerId: string }) {
  const { data, isPending, isError, error, refetch } = useTravelHistory(customerId);
  if (isPending)
    return (
      <div aria-busy className="space-y-2">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  if (isError) return <QueryError message={(error as Error).message} onRetry={() => refetch()} />;
  if (!data.upcoming.length && !data.past.length) return <ModuleEmpty title="No travel recorded" description="Trips appear here once a ticket sale with flights is recorded for this customer." />;
  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 font-semibold text-navy">Upcoming trips</h3>
        {data.upcoming.length ? <SegmentTable rows={data.upcoming} label="Upcoming trips" /> : <p className="text-sm text-muted-foreground">No upcoming trips.</p>}
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-navy">Past trips (most recent first)</h3>
        {data.past.length ? <SegmentTable rows={data.past} label="Past trips" /> : <p className="text-sm text-muted-foreground">No past trips.</p>}
      </section>
    </div>
  );
}
