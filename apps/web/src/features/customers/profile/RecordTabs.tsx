import { Table, Tag, Typography } from 'antd';
import { formatCalendarDate, formatDate } from '../../../lib/format';
import type { CustomerDetail } from '../types';
import ModuleEmpty from './ModuleEmpty';

const LIMIT = 10; // the profile endpoint returns each customer's 10 most recent records
const date = formatDate;
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase();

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
        size="small"
        dataSource={rows}
        pagination={false}
        scroll={{ x: 'max-content' }}
        columns={columns.map((c) => ({ title: c.title, key: c.title, render: (_: unknown, r: T) => c.render(r) }))}
      />
      {rows.length >= LIMIT && (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          Showing the {LIMIT} most recent {noun}.
        </Typography.Text>
      )}
    </>
  );
}

// Rows arrive newest first from the API (ordered by createdAt desc, scoped to this customer).

export function InquiriesTab({ c }: { c: CustomerDetail }) {
  return (
    <RecordTable
      rows={c.inquiries}
      noun="inquiries"
      empty={{
        title: 'No inquiries yet',
        description: 'Inquiry management is not available in the portal yet. Inquiries recorded for this customer will appear here.',
      }}
      columns={[
        { title: 'Reference', render: (r) => r.reference },
        { title: 'Route', render: (r) => `${r.origin} → ${r.destination}` },
        { title: 'Travel date', render: (r) => formatCalendarDate(r.travelDate) },
        { title: 'Status', render: (r) => <Tag>{label(r.status)}</Tag> },
        { title: 'Created', render: (r) => date(r.createdAt) },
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
        title: 'No sales yet',
        description: 'Sales management is not available in the portal yet. Ticket sales for this customer will appear here.',
      }}
      columns={[
        { title: 'Reference', render: (r) => r.reference },
        { title: 'Itinerary', render: (r) => r.segments.map((s) => `${s.origin}→${s.destination}`).join(', ') || '—' },
        { title: 'Amount', render: (r) => `${r.amountDue} ${r.currency}` },
        { title: 'Status', render: (r) => <Tag>{label(r.ticketStatus)}</Tag> },
        { title: 'Created', render: (r) => date(r.createdAt) },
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
        description: 'Support case management is not available in the portal yet. Cases for this customer will appear here.',
      }}
      columns={[
        { title: 'Reference', render: (r) => r.reference },
        { title: 'Subject', render: (r) => r.subject },
        { title: 'Priority', render: (r) => <Tag color={r.priority === 'URGENT' || r.priority === 'HIGH' ? 'red' : undefined}>{label(r.priority)}</Tag> },
        { title: 'Status', render: (r) => <Tag>{label(r.status)}</Tag> },
        { title: 'Opened', render: (r) => date(r.createdAt) },
      ]}
    />
  );
}
