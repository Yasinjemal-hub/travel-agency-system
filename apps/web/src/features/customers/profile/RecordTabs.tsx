import { Link } from 'react-router-dom';
import { StatusBadge } from '@/components/app/StatusBadge';
import { formatCalendarDate, formatDate, formatMoney } from '@/lib/format';
import { CASE_PRIORITY, CASE_STATUS, INQUIRY_STATUS, PAYMENT_STATUS, humanize, type CasePriority, type CaseStatus, type InquiryStatus, type PaymentStatus, type TicketStatus, TICKET_STATUS } from '@/lib/workflow';
import type { CustomerDetail } from '../types';
import ModuleEmpty, { MiniTable } from './ModuleEmpty';
import { formatAmount, paymentLines } from './paymentSummary';

/** The profile endpoint returns the latest 10 of each record type. */
const LIMIT = 10;
const more = (n: number, noun: string) => (n >= LIMIT ? `Showing the ${LIMIT} most recent ${noun}.` : undefined);
const ref = (to: string, text: string) => (
  <Link to={to} className="font-semibold text-primary hover:underline">
    {text}
  </Link>
);

export function InquiriesTab({ c }: { c: CustomerDetail }) {
  if (!c.inquiries.length) return <ModuleEmpty title="No inquiries recorded" description="Travel requests registered for this customer appear here with their status." />;
  return (
    <MiniTable
      label="Inquiries"
      rows={c.inquiries}
      footnote={more(c.inquiries.length, 'inquiries')}
      columns={[
        { header: 'Reference', cell: (r) => ref(`/inquiries/${r.id}`, r.reference) },
        { header: 'Route', cell: (r) => <span className="font-medium">{r.origin} → {r.destination}</span> },
        { header: 'Travel date', cell: (r) => formatCalendarDate(r.travelDate) },
        { header: 'Status', cell: (r) => <StatusBadge value={r.status as InquiryStatus} table={INQUIRY_STATUS} /> },
        { header: 'Logged', cell: (r) => formatDate(r.createdAt) },
      ]}
    />
  );
}

export function SalesTab({ c }: { c: CustomerDetail }) {
  if (!c.sales.length) return <ModuleEmpty title="No bookings yet" description="Ticket sales for this customer appear here with their totals." />;
  return (
    <MiniTable
      label="Bookings and sales"
      rows={c.sales}
      footnote={more(c.sales.length, 'sales')}
      columns={[
        { header: 'Reference', cell: (r) => ref(`/sales/${r.id}`, r.reference) },
        { header: 'Itinerary', cell: (r) => r.segments.map((s) => `${s.origin}→${s.destination}`).join(', ') || '—' },
        { header: 'Amount due', className: 'text-right', cell: (r) => <span className="font-semibold tabular-nums">{formatMoney(r.amountDue, r.currency)}</span> },
        { header: 'Status', cell: (r) => <StatusBadge value={r.ticketStatus as TicketStatus} table={TICKET_STATUS} /> },
        { header: 'Booked', cell: (r) => formatDate(r.createdAt) },
      ]}
    />
  );
}

export function SupportTab({ c }: { c: CustomerDetail }) {
  if (!c.supportCases.length) return <ModuleEmpty title="No support cases" description="Requests for help from this customer appear here with their priority." />;
  return (
    <MiniTable
      label="Support cases"
      rows={c.supportCases}
      footnote={more(c.supportCases.length, 'support cases')}
      columns={[
        { header: 'Case', cell: (r) => ref(`/support/${r.id}`, r.reference) },
        { header: 'Subject', cell: (r) => <span className="font-medium">{r.subject}</span> },
        { header: 'Priority', cell: (r) => <StatusBadge value={r.priority as CasePriority} table={CASE_PRIORITY} /> },
        { header: 'Status', cell: (r) => <StatusBadge value={r.status as CaseStatus} table={CASE_STATUS} /> },
        { header: 'Opened', cell: (r) => formatDate(r.createdAt) },
      ]}
    />
  );
}

export function PaymentsTab({ c }: { c: CustomerDetail }) {
  const rows = paymentLines(c);
  if (!rows.length) return <ModuleEmpty title="No payments yet" description="Payments recorded against this customer’s sales appear here." />;
  return (
    <MiniTable
      label="Payments"
      rows={rows}
      footnote={c.sales.length >= LIMIT ? `Based on this customer's ${LIMIT} most recent sales.` : undefined}
      columns={[
        { header: 'Payment', cell: (r) => <span className="font-semibold text-navy">{r.paymentReference}</span> },
        { header: 'Sale', cell: (r) => r.saleReference },
        { header: 'Amount', className: 'text-right', cell: (r) => <span className="font-semibold tabular-nums">{formatAmount(Number(r.amount), r.currency)}</span> },
        { header: 'Method', cell: (r) => humanize(r.method) },
        {
          header: 'Status',
          cell: (r) => (
            <span className="inline-flex items-center gap-1">
              <StatusBadge value={r.status as PaymentStatus} table={PAYMENT_STATUS} />
              {r.isRefund && <span className="text-xs text-muted-foreground">(refund)</span>}
            </span>
          ),
        },
        { header: 'Date', cell: (r) => formatDate(r.paidAt) },
      ]}
    />
  );
}
