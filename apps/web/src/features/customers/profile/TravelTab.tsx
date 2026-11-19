import { Skeleton, Table, Tag, Typography } from 'antd';
import { formatDateTime } from '../../../lib/format';
import { useTravelHistory } from '../api';
import type { TravelSegment } from '../types';
import ModuleEmpty, { QueryError } from './ModuleEmpty';

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase();

function SegmentTable({ rows }: { rows: TravelSegment[] }) {
  return (
    <Table<TravelSegment>
      rowKey="id"
      size="small"
      dataSource={rows}
      pagination={false}
      scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Departure', key: 'd', render: (_, r) => formatDateTime(r.departAt) },
        { title: 'Route', key: 'r', render: (_, r) => `${r.origin} → ${r.destination}` },
        { title: 'Flight', key: 'f', render: (_, r) => `${r.airline} ${r.flightNo}` },
        { title: 'Class', key: 'c', render: (_, r) => r.travelClass },
        { title: 'Sale', key: 's', render: (_, r) => r.sale.reference },
        { title: 'Ticket', key: 't', render: (_, r) => <Tag>{label(r.sale.ticketStatus)}</Tag> },
      ]}
    />
  );
}

export default function TravelTab({ customerId }: { customerId: string }) {
  const { data, isPending, isError, error, refetch } = useTravelHistory(customerId);
  if (isPending) return <Skeleton active />;
  if (isError) return <QueryError message={(error as Error).message} onRetry={() => refetch()} />;
  if (!data.upcoming.length && !data.past.length) {
    return (
      <ModuleEmpty
        title="No travel recorded"
        description="Trips appear here once a ticket sale with flight segments is recorded for this customer."
      />
    );
  }
  return (
    <>
      <Typography.Title level={5}>Upcoming trips</Typography.Title>
      {data.upcoming.length ? <SegmentTable rows={data.upcoming} /> : <Typography.Text type="secondary">No upcoming trips.</Typography.Text>}
      <Typography.Title level={5} style={{ marginTop: 24 }}>
        Past trips (most recent first)
      </Typography.Title>
      {data.past.length ? <SegmentTable rows={data.past} /> : <Typography.Text type="secondary">No past trips.</Typography.Text>}
    </>
  );
}
