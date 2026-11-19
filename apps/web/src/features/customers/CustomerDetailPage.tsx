import { Alert, Button, Result, Skeleton, Space, Tabs, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { useCustomer } from './api';
import CustomerActions from './profile/CustomerActions';
import OverviewTab from './profile/OverviewTab';
import { InquiriesTab, SalesTab, SupportTab } from './profile/RecordTabs';
import TelegramTab from './profile/TelegramTab';
import TimelineTab from './profile/TimelineTab';
import TravelTab from './profile/TravelTab';

export const PROFILE_TABS = ['overview', 'inquiries', 'sales', 'travel', 'support', 'telegram', 'timeline'] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export const parseTab = (v: string | null): ProfileTab => ((PROFILE_TABS as readonly string[]).includes(v ?? '') ? (v as ProfileTab) : 'overview');

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get('tab'));
  const { data: c, isPending, isError, error, refetch } = useCustomer(id);

  if (isPending) return <Skeleton active paragraph={{ rows: 10 }} />;

  if (isError) {
    const status = (error as ApiError).status;
    if (status === 404 || status === 400) {
      return (
        <Result
          status="404"
          title="Customer not found"
          extra={
            <Link to="/customers">
              <Button type="primary">Back to customers</Button>
            </Link>
          }
        />
      );
    }
    return (
      <Alert
        type="error"
        showIcon
        message="Could not load the customer"
        description={(error as Error).message}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Space wrap>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {c.fullName}
          </Typography.Title>
          {!c.isActive && <Tag>Inactive</Tag>}
          {c.telegramStatus.isLinked && <Tag color="blue">Telegram{c.telegramStatus.username ? ` @${c.telegramStatus.username}` : ''}</Tag>}
        </Space>
        <CustomerActions c={c} />
      </div>

      {!c.isActive && (
        <Alert
          type="warning"
          showIcon
          message="This customer is deactivated"
          description="They are hidden from customer selection lists, but all of their history is kept. Use More → Reactivate customer to bring them back."
        />
      )}

      <Tabs
        activeKey={tab}
        onChange={(key) => setSearchParams(key === 'overview' ? {} : { tab: key }, { replace: true })}
        // Tabs mount (and fetch their data) the first time they are opened, not all at once.
        items={[
          { key: 'overview', label: 'Overview', children: <OverviewTab c={c} /> },
          { key: 'inquiries', label: 'Inquiries', children: <InquiriesTab c={c} /> },
          { key: 'sales', label: 'Sales', children: <SalesTab c={c} /> },
          { key: 'travel', label: 'Travel History', children: <TravelTab customerId={c.id} /> },
          { key: 'support', label: 'Support Cases', children: <SupportTab c={c} /> },
          { key: 'telegram', label: 'Telegram Messages', children: <TelegramTab c={c} /> },
          { key: 'timeline', label: 'Activity Timeline', children: <TimelineTab customerId={c.id} /> },
        ]}
      />
    </Space>
  );
}
