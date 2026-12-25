import { routeText } from '../../inquiries/route';
import type { ReactNode } from 'react';
import { toneClass } from '@/components/app/StatusBadge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { formatCalendarDate, formatDate } from '../../../lib/format';
import type { CustomerDetail } from '../types';
import { paymentLines } from './paymentSummary';
import ModuleEmpty from './ModuleEmpty';

const LIMIT = 10;
const date = formatDate;
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase();

// Status colours, named as the shared badge tones (components/app/StatusBadge.tsx).
const STATUS_COLORS: Record<string, string> = {
  CONVERTED_TO_SALE: 'green',
  NEW: 'blue',
  IN_PROGRESS: 'cyan',
  ASSIGNED: 'geekblue',
  PRICE_CONFIRMED: 'gold',
  RESPONSE_SENT: 'purple',
  CLOSED: 'default',
  CANCELLED: 'red',
  PAID: 'green',
  TICKET_ISSUED: 'green',
  RESERVED: 'gold',
  TRAVEL_COMPLETED: 'blue',
  REFUNDED: 'magenta',
  OPEN: 'blue',
  WAITING_FOR_CUSTOMER: 'orange',
  RESOLVED: 'green',
};
const PRIORITY_COLORS: Record<string, string> = { URGENT: 'red', HIGH: 'orange', MEDIUM: 'blue' };

function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset', toneClass(tone))}>
      {children}
    </span>
  );
}
const Ref = ({ children }: { children: ReactNode }) => <span className="font-semibold text-primary">{children}</span>;
const Amount = ({ children }: { children: ReactNode }) => <span className="font-semibold text-foreground">{children}</span>;

function RecordTable<T extends { id: string }>({
  rows,
  columns,
  noun,
  empty,
}: {
  rows: T[];
  columns: Array<{ title: string; render: (r: T) => ReactNode }>;
  noun: string;
  empty: { title: string; description: string };
}) {
  if (rows.length === 0) return <ModuleEmpty {...empty} />;
  return (
    <>
      {/* Tablet and desktop: a table that scrolls sideways inside its card, never the page */}
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/60 hover:bg-muted/60">
              {columns.map((c) => (
                <TableHead key={c.title} className="whitespace-nowrap">
                  {c.title}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                {columns.map((c) => (
                  <TableCell key={c.title} className="whitespace-nowrap">
                    {c.render(r)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {/* Phones: one card per record */}
      <ul className="space-y-3 md:hidden" aria-label={noun}>
        {rows.map((r) => (
          <li key={r.id} className="rounded-lg border bg-card p-3">
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1.5 text-sm">
              {columns.map((c) => (
                <div key={c.title} className="contents">
                  <dt className="text-muted-foreground">{c.title}</dt>
                  <dd className="min-w-0 break-words">{c.render(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {rows.length >= LIMIT && (
        <p className="mt-3 text-sm text-muted-foreground">
          Showing the {LIMIT} most recent {noun}.
        </p>
      )}
    </>
  );
}

export function InquiriesTab({ c }: { c: CustomerDetail }) {
  return (
    <RecordTable
      rows={c.inquiries}
      noun="inquiries"
      empty={{
        title: 'No inquiries recorded',
        description: 'Flight inquiries registered for this customer will appear here with real-time status tracking.',
      }}
      columns={[
        { title: 'Reference', render: (r) => <Ref>{r.reference}</Ref> },
        {
          title: 'Flight Route',
          render: (r) => (
            <span className="font-semibold">
              {routeText(r)}
            </span>
          ),
        },
        { title: 'Travel Date', render: (r) => formatCalendarDate(r.travelDate) },
        { title: 'Status', render: (r) => <Tag tone={STATUS_COLORS[r.status] ?? 'default'}>{label(r.status)}</Tag> },
        { title: 'Logged', render: (r) => date(r.createdAt) },
      ]}
    />
  );
}

export function SalesTab({ c }: { c: CustomerDetail }) {
  return (
    <RecordTable
      rows={c.sales}
      noun="sales"
      empty={{
        title: 'No ticket sales yet',
        description: 'Bookings and issued flight tickets for this customer will be listed here with financial totals.',
      }}
      columns={[
        { title: 'Reference', render: (r) => <Ref>{r.reference}</Ref> },
        {
          title: 'Itinerary',
          render: (r) => <span className="font-medium">{r.segments.map((s) => `${s.origin}→${s.destination}`).join(', ') || '—'}</span>,
        },
        {
          title: 'Total Amount',
          render: (r) => (
            <Amount>
              {r.amountDue} {r.currency}
            </Amount>
          ),
        },
        { title: 'Status', render: (r) => <Tag tone={STATUS_COLORS[r.ticketStatus] ?? 'default'}>{label(r.ticketStatus)}</Tag> },
        { title: 'Booked On', render: (r) => date(r.createdAt) },
      ]}
    />
  );
}

export function PaymentsTab({ c }: { c: CustomerDetail }) {
  const rows = paymentLines(c);
  return (
    <RecordTable
      rows={rows}
      noun="payments"
      empty={{
        title: 'No payments recorded',
        description: 'Payment receipts and refund logs for this customer will appear here.',
      }}
      columns={[
        { title: 'Sale Ref', render: (r) => <Ref>{r.saleReference}</Ref> },
        { title: 'Method', render: (r) => <span className="font-medium capitalize">{label(r.method)}</span> },
        {
          title: 'Amount',
          render: (r) => (
            <Amount>
              {r.amount} {r.currency}
            </Amount>
          ),
        },
        { title: 'Status', render: (r) => <Tag tone={STATUS_COLORS[r.status] ?? 'default'}>{label(r.status)}</Tag> },
        { title: 'Date', render: (r) => date(r.paidAt) },
      ]}
    />
  );
}

export function SupportTab({ c }: { c: CustomerDetail }) {
  return (
    <RecordTable
      rows={c.supportCases}
      noun="support cases"
      empty={{
        title: 'No support cases',
        description: 'Assistance requests and customer service tickets will appear here with priority levels.',
      }}
      columns={[
        { title: 'Reference', render: (r) => <Ref>{r.reference}</Ref> },
        { title: 'Subject', render: (r) => <span className="font-medium">{r.subject}</span> },
        { title: 'Priority', render: (r) => <Tag tone={PRIORITY_COLORS[r.priority] ?? 'default'}>{label(r.priority)}</Tag> },
        { title: 'Status', render: (r) => <Tag tone={STATUS_COLORS[r.status] ?? 'default'}>{label(r.status)}</Tag> },
        { title: 'Opened', render: (r) => date(r.createdAt) },
      ]}
    />
  );
}
