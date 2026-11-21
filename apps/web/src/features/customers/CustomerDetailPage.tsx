import {
  Alert,
  Avatar,
  Breadcrumb,
  Button,
  Card,
  Result,
  Skeleton,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  CalendarOutlined,
  CompassOutlined,
  CustomerServiceOutlined,
  DollarOutlined,
  HistoryOutlined,
  MailOutlined,
  MessageOutlined,
  PhoneOutlined,
  ReloadOutlined,
  SendOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useCustomer } from './api';
import CustomerActions from './profile/CustomerActions';
import OverviewTab from './profile/OverviewTab';
import { InquiriesTab, PaymentsTab, SalesTab, SupportTab } from './profile/RecordTabs';
import { formatAmount, paymentLines, totalSpentByCurrency } from './profile/paymentSummary';
import TelegramTab from './profile/TelegramTab';
import TimelineTab from './profile/TimelineTab';
import TravelTab from './profile/TravelTab';

export const PROFILE_TABS = [
  'overview',
  'inquiries',
  'sales',
  'payments',
  'travel',
  'support',
  'telegram',
  'timeline',
] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export const parseTab = (v: string | null): ProfileTab =>
  (PROFILE_TABS as readonly string[]).includes(v ?? '') ? (v as ProfileTab) : 'overview';

const AVATAR_COLORS = [
  '#2563eb',
  '#0d9488',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#0284c7',
  '#4f46e5',
];

function getAvatarColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get('tab'));
  const { data: c, isPending, isError, error, refetch } = useCustomer(id);

  if (isPending) return <Skeleton active paragraph={{ rows: 12 }} />;


  if (isError) {
    const status = (error as ApiError).status;
    if (status === 404 || status === 400) {
      return (
        <Result
          status="404"
          title="Customer not found"
          subTitle="The customer ID you requested does not exist or has been removed."
          extra={
            <Link to="/customers">
              <Button type="primary" style={{ borderRadius: 6 }}>
                Back to directory
              </Button>
            </Link>
          }
        />
      );
    }
    return (
      <Alert
        type="error"
        showIcon
        message="Could not load customer profile"
        description={(error as Error).message}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  const payments = paymentLines(c);
  const spent = totalSpentByCurrency(payments);

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {/* Breadcrumb Navigation */}
      <Breadcrumb
        items={[
          { title: <Link to="/">Home</Link> },
          { title: <Link to="/customers">Customer Management</Link> },
          { title: c.fullName },
        ]}
      />

      {/* Hero Header Card */}
      <div className="customer-hero">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 20,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <Avatar
              size={{ xs: 48, sm: 56, md: 68 }}
              style={{
                backgroundColor: getAvatarColor(c.fullName),
                fontSize: 22,
                fontWeight: 700,
                boxShadow: '0 4px 10px rgba(0,0,0,0.12)',
                flexShrink: 0,
              }}
            >
              {getInitials(c.fullName)}
            </Avatar>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Typography.Title
                  level={2}
                  style={{
                    margin: 0,
                    fontWeight: 700,
                    color: '#0f172a',
                    fontSize: 'clamp(20px, 4vw, 28px)',
                  }}
                >
                  {c.fullName}
                </Typography.Title>
                <span
                  className={`status-pill ${c.isActive ? 'status-pill-active' : 'status-pill-inactive'}`}
                >
                  <span className={`status-dot ${c.isActive ? 'status-dot-active' : 'status-dot-inactive'}`} />
                  {c.isActive ? 'Active Client' : 'Deactivated'}
                </span>
                {c.telegramStatus.isLinked && (
                  <Tag
                    color="cyan"
                    icon={<SendOutlined />}
                    style={{ borderRadius: 12, padding: '2px 10px', fontWeight: 500 }}
                  >
                    Telegram{c.telegramStatus.username ? ` @${c.telegramStatus.username}` : ' Linked'}
                  </Tag>
                )}
              </div>

              {/* Quick Contact Bar */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 16,
                  marginTop: 10,
                  flexWrap: 'wrap',
                  color: '#475569',
                  fontSize: 13,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  <PhoneOutlined style={{ color: '#2563eb' }} />
                  {c.phone}
                </span>
                {c.email && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <MailOutlined style={{ color: '#2563eb' }} />
                    {c.email}
                  </span>
                )}
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#94a3b8' }}>
                  <CalendarOutlined />
                  Member since {formatDate(c.createdAt)}
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <CustomerActions c={c} />
        </div>
      </div>

      {/* Summary strip: money and activity at a glance */}
      <section aria-label="Customer summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
        <div className="stat-card">
          <div>
            <div className="stat-label">Total amount spent</div>
            {spent.length ? spent.map((t) => <div key={t.currency} className="stat-value" style={{ fontSize: 22 }}>{formatAmount(t.amount, t.currency)}</div>) : <div className="stat-value">–</div>}
            <div className="stat-hint">Confirmed payments only</div>
          </div>
        </div>
        <div className="stat-card"><div><div className="stat-label">Bookings</div><div className="stat-value">{c.sales.length}</div></div></div>
        <div className="stat-card"><div><div className="stat-label">Payments</div><div className="stat-value">{payments.length}</div></div></div>
        <div className="stat-card"><div><div className="stat-label">Inquiries · Support cases</div><div className="stat-value">{c.inquiries.length} · {c.supportCases.length}</div></div></div>
      </section>

      {/* Deactivated Notice */}
      {!c.isActive && (
        <Alert
          type="warning"
          showIcon
          message="Account is currently deactivated"
          description="This customer is hidden from lookup selectors and sales creation, but their full history, tickets, and messages are preserved. Use the 'Reactivate' option in the actions menu to restore the profile."
          style={{ borderRadius: 10 }}
        />
      )}

      {/* Tabs Container */}
      <Card className="modern-card" bodyStyle={{ padding: '8px 20px 24px 20px' }}>
        <Tabs
          activeKey={tab}
          onChange={(key) =>
            setSearchParams(key === 'overview' ? {} : { tab: key }, { replace: true })
          }
          items={[
            {
              key: 'overview',
              label: (
                <span>
                  <UserOutlined /> Overview
                </span>
              ),
              children: <OverviewTab c={c} />,
            },
            {
              key: 'inquiries',
              label: (
                <span>
                  <SendOutlined /> Inquiries {c.inquiries.length > 0 && `(${c.inquiries.length})`}
                </span>
              ),
              children: <InquiriesTab c={c} />,
            },
            {
              key: 'sales',
              label: (
                <span>
                  <DollarOutlined /> Bookings & Sales {c.sales.length > 0 && `(${c.sales.length})`}
                </span>
              ),
              children: <SalesTab c={c} />,
            },
            {
              key: 'payments',
              label: (
                <span>
                  <DollarOutlined /> Payments {payments.length > 0 && `(${payments.length})`}
                </span>
              ),
              children: <PaymentsTab c={c} />,
            },
            {
              key: 'travel',
              label: (
                <span>
                  <CompassOutlined /> Flight History
                </span>
              ),
              children: <TravelTab customerId={c.id} />,
            },
            {
              key: 'support',
              label: (
                <span>
                  <CustomerServiceOutlined /> Support Cases{' '}
                  {c.supportCases.length > 0 && `(${c.supportCases.length})`}
                </span>
              ),
              children: <SupportTab c={c} />,
            },
            {
              key: 'telegram',
              label: (
                <span>
                  <MessageOutlined /> Telegram Messages
                </span>
              ),
              children: <TelegramTab c={c} />,
            },
            {
              key: 'timeline',
              label: (
                <span>
                  <HistoryOutlined /> Audit Timeline
                </span>
              ),
              children: <TimelineTab customerId={c.id} />,
            },
          ]}
        />
      </Card>
    </Space>
  );
}
