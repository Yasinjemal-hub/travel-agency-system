import { Alert, Badge, Card, Descriptions, Space, Typography } from 'antd';
import { formatCalendarDate, formatDate, formatDateTime } from '../../../lib/format';
import { useTravelHistory } from '../api';
import type { CustomerDetail } from '../types';

const dash = (v: string | null | undefined) => v || '—';

export default function OverviewTab({ c }: { c: CustomerDetail }) {
  const travel = useTravelHistory(c.id);
  const next = travel.data?.upcoming[0];
  const tg = c.telegramStatus;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {next && (
        <Alert
          type="info"
          showIcon
          message={`Next trip: ${next.origin} → ${next.destination} on ${formatDateTime(next.departAt)}`}
          description={`${next.airline} ${next.flightNo} · sale ${next.sale.reference}`}
        />
      )}
      <Card title="Profile" size="small">
        <Descriptions column={{ xs: 1, sm: 2, lg: 3 }} size="small">
          <Descriptions.Item label="Phone">{c.phone}</Descriptions.Item>
          <Descriptions.Item label="Email">{dash(c.email)}</Descriptions.Item>
          <Descriptions.Item label="Telegram">
            {tg.isLinked ? (
              <Badge status="success" text={tg.username ? `Linked (@${tg.username})` : 'Linked'} />
            ) : (
              <Badge status="default" text="Not linked" />
            )}
          </Descriptions.Item>
          <Descriptions.Item label="Gender">{dash(c.gender)}</Descriptions.Item>
          <Descriptions.Item label="Date of birth">{formatCalendarDate(c.dateOfBirth)}</Descriptions.Item>
          <Descriptions.Item label="Nationality">{dash(c.nationality)}</Descriptions.Item>
          <Descriptions.Item label="Passport number">{dash(c.passportNo)}</Descriptions.Item>
          <Descriptions.Item label="Passport expiry">{formatCalendarDate(c.passportExpiry)}</Descriptions.Item>
          <Descriptions.Item label="Customer since">{formatDate(c.createdAt)}</Descriptions.Item>
          <Descriptions.Item label="Address" span={3}>
            {dash(c.address)}
          </Descriptions.Item>
          <Descriptions.Item label="Notes" span={3}>
            <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{dash(c.notes)}</Typography.Text>
          </Descriptions.Item>
        </Descriptions>
      </Card>
    </Space>
  );
}
