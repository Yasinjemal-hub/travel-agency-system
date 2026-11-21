import { Table, Tag, Typography } from 'antd';
import { formatCalendarDate, formatDate } from '../../../lib/format';
import type { CustomerDetail } from '../types';
import { formatAmount, paymentLines } from './paymentSummary';
import ModuleEmpty from './ModuleEmpty';

const LIMIT = 10;
const date = formatDate;
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase();

const STATUS_COLORS: Record<string, string> = {
  CONVERTED_TO_SALE: 'green',
  NEW: 'blue',
  IN_PROGRESS: 'cyan',
  ASSIGNED: 'geekblue',
  PRICE_CONFIRMED: 'gold',
  RESPONSE_SENT: 'purple',
  CLOSED: 'default',
  CANCELLED: 'error',
  PAID: 'success',
  TICKET_ISSUED: 'green',
  RESERVED: 'warning',
  TRAVEL_COMPLETED: 'blue',
  REFUNDED: 'magenta',
  OPEN: 'blue',
  WAITING_FOR_CUSTOMER: 'orange',
  RESOLVED: 'green',
};

function RecordTable<T extends { id: string }>({
  rows,
  columns,
  noun,
  empty,
}: {
  rows: T[];
  columns: Array<{ title: string; render: (r: T) => React.ReactNode }>;
  noun: string;
  empty: { title: string; description: string };
}) {
  if (rows.length === 0) return <ModuleEmpty {...empty} />;
  return (
    <>
      <Table<T>
        rowKey="id"
        size="middle"
        dataSource={rows}
        pagination={false}
        scroll={{ x: 'max-content' }}
        columns={columns.map((c) => ({
          title: c.title,
          key: c.title,
          render: (_: unknown, r: T) => c.render(r),
        }))}
      />
      {rows.length >= LIMIT && (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12, fontSize: 13 }}>
          Showing the {LIMIT} most recent {noun}.
        </Typography.Text>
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
        {
          title: 'Reference',
          render: (r) => (
            <span style={{ fontWeight: 600, color: '#2563eb' }}>{r.reference}</span>
          ),
        },
        {
          title: 'Flight Route',
          render: (r) => (
            <span style={{ fontWeight: 600 }}>
              {r.origin} → {r.destination}
            </span>
          ),
        },
        { title: 'Travel Date', render: (r) => formatCalendarDate(r.travelDate) },
        {
          title: 'Status',
          render: (r) => (
            <Tag color={STATUS_COLORS[r.status] ?? 'default'} style={{ borderRadius: 12 }}>
              {label(r.status)}
            </Tag>
          ),
        },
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
        {
          title: 'Reference',
          render: (r) => (
            <span style={{ fontWeight: 600, color: '#2563eb' }}>{r.reference}</span>
          ),
        },
        {
          title: 'Itinerary',
          render: (r) => (
            <span style={{ fontWeight: 500 }}>
              {r.segments.map((s) => `${s.origin}→${s.destination}`).join(', ') || '—'}
            </span>
          ),
        },
        {
          title: 'Total Amount',
          render: (r) => (
            <span style={{ fontWeight: 700, color: '#0f172a' }}>
              {r.amountDue} {r.currency}
            </span>
          ),
        },
        {
          title: 'Status',
          render: (r) => (
            <Tag color={STATUS_COLORS[r.ticketStatus] ?? 'default'} style={{ borderRadius: 12 }}>
              {label(r.ticketStatus)}
            </Tag>
          ),
        },
        { title: 'Booked On', render: (r) => date(r.createdAt) },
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
        {
          title: 'Reference',
          render: (r) => (
            <span style={{ fontWeight: 600, color: '#2563eb' }}>{r.reference}</span>
          ),
        },
        { title: 'Subject', render: (r) => <span style={{ fontWeight: 500 }}>{r.subject}</span> },
        {
          title: 'Priority',
          render: (r) => (
            <Tag
              color={
                r.priority === 'URGENT'
                  ? 'error'
                  : r.priority === 'HIGH'
                    ? 'warning'
                    : r.priority === 'MEDIUM'
                      ? 'processing'
                      : 'default'
              }
              style={{ borderRadius: 12 }}
            >
              {label(r.priority)}
            </Tag>
          ),
        },
        {
          title: 'Status',
          render: (r) => (
            <Tag color={STATUS_COLORS[r.status] ?? 'default'} style={{ borderRadius: 12 }}>
              {label(r.status)}
            </Tag>
          ),
        },
        { title: 'Opened', render: (r) => date(r.createdAt) },
      ]}
    />
  );
}

const PAYMENT_COLORS: Record<string, string> = { CONFIRMED: 'success', PENDING: 'warning', FAILED: 'error', CANCELLED: 'default', REFUNDED: 'magenta' };

export function PaymentsTab({ c }: { c: CustomerDetail }) {
  const rows = paymentLines(c);
  return (
    <>
      <RecordTable
        rows={rows}
        noun="payments"
        empty={{ title: 'No payments yet', description: 'Payments recorded against this customer’s sales will be listed here.' }}
        columns={[
          { title: 'Payment', render: (r) => <span style={{ fontWeight: 600, color: '#123b72' }}>{r.paymentReference}</span> },
          { title: 'Sale', render: (r) => r.saleReference },
          { title: 'Amount', render: (r) => <span style={{ fontWeight: 700 }}>{formatAmount(Number(r.amount), r.currency)}</span> },
          { title: 'Method', render: (r) => label(r.method) },
          { title: 'Status', render: (r) => <Tag color={PAYMENT_COLORS[r.status] ?? 'default'} style={{ borderRadius: 12 }}>{label(r.status)}{r.isRefund ? ' (refund)' : ''}</Tag> },
          { title: 'Date', render: (r) => date(r.paidAt) },
        ]}
      />
      {c.sales.length >= LIMIT && (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12, fontSize: 13 }}>
          Based on this customer's {LIMIT} most recent sales.
        </Typography.Text>
      )}
    </>
  );
}
