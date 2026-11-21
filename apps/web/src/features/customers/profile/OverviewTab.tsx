import {
  Alert,
  Badge,
  Card,
  Col,
  Descriptions,
  Divider,
  Row,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  CalendarOutlined,
  CompassOutlined,
  EnvironmentOutlined,
  FileProtectOutlined,
  GlobalOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  MailOutlined,
  PhoneOutlined,
  RocketOutlined,
  SendOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { formatCalendarDate, formatDate, formatDateTime } from '../../../lib/format';
import { useTravelHistory } from '../api';
import type { CustomerDetail } from '../types';

const dash = (v: string | null | undefined) => v || '—';

export default function OverviewTab({ c }: { c: CustomerDetail }) {
  const travel = useTravelHistory(c.id);
  const next = travel.data?.upcoming[0];
  const tg = c.telegramStatus;

  // Passport expiration status
  const isPassportExpired = c.passportExpiry ? dayjs(c.passportExpiry).isBefore(dayjs()) : false;
  const isPassportExpiringSoon = c.passportExpiry
    ? !isPassportExpired && dayjs(c.passportExpiry).isBefore(dayjs().add(6, 'month'))
    : false;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%', marginTop: 8 }}>
      {/* Upcoming Trip Alert Card */}
      {next && (
        <Card
          size="small"
          style={{
            background: 'linear-gradient(135deg, #eff6ff 0%, #e0f2fe 100%)',
            border: '1px solid #bfdbfe',
            borderRadius: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  backgroundColor: '#2563eb',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  boxShadow: '0 2px 6px rgba(37,99,235,0.3)',
                }}
              >
                <RocketOutlined />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16, color: '#1e3a8a' }}>
                  Next Upcoming Flight: {next.origin} → {next.destination}
                </div>
                <div style={{ color: '#3b82f6', fontSize: 13, marginTop: 2 }}>
                  <b>{next.airline}</b> ({next.flightNo}) · Scheduled for{' '}
                  <b>{formatDateTime(next.departAt)}</b>
                </div>
              </div>
            </div>
            <Tag color="blue" style={{ fontSize: 13, padding: '4px 12px', borderRadius: 16 }}>
              Booking Ref: {next.sale.reference}
            </Tag>
          </div>
        </Card>
      )}

      {/* Grid of Profile Detail Cards */}
      <Row gutter={[16, 16]}>
        {/* Personal & Contact Details */}
        <Col xs={24} lg={12}>
          <Card
            title={
              <Space>
                <UserOutlined style={{ color: '#2563eb' }} />
                <span>Personal & Contact Information</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            <Descriptions column={{ xs: 1, sm: 2 }} size="middle">
              <Descriptions.Item label="Full Legal Name">
                <span style={{ fontWeight: 600 }}>{c.fullName}</span>
              </Descriptions.Item>
              <Descriptions.Item label="Primary Phone">
                <span style={{ fontWeight: 600, color: '#2563eb' }}>{c.phone}</span>
              </Descriptions.Item>
              <Descriptions.Item label="Email Address">
                {c.email ? (
                  <span style={{ color: '#475569' }}>{c.email}</span>
                ) : (
                  <span style={{ color: '#94a3b8' }}>Not provided</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Nationality">
                {c.nationality ? (
                  <Tag color="geekblue">{c.nationality}</Tag>
                ) : (
                  <span style={{ color: '#94a3b8' }}>—</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Date of Birth">
                {formatCalendarDate(c.dateOfBirth)}
              </Descriptions.Item>
              <Descriptions.Item label="Gender">
                {c.gender ? <Tag>{c.gender}</Tag> : <span style={{ color: '#94a3b8' }}>—</span>}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>

        {/* Passport & Travel Documents */}
        <Col xs={24} lg={12}>
          <Card
            title={
              <Space>
                <FileProtectOutlined style={{ color: '#0d9488' }} />
                <span>Travel Documents & Passport</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            <Descriptions column={{ xs: 1, sm: 2 }} size="middle">
              <Descriptions.Item label="Passport Number">
                {c.passportNo ? (
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontWeight: 700,
                      backgroundColor: '#f1f5f9',
                      padding: '2px 8px',
                      borderRadius: 4,
                      letterSpacing: '0.05em',
                    }}
                  >
                    {c.passportNo}
                  </span>
                ) : (
                  <span style={{ color: '#94a3b8' }}>No passport registered</span>
                )}
              </Descriptions.Item>

              <Descriptions.Item label="Passport Expiry">
                {c.passportExpiry ? (
                  <Space size={6}>
                    <span>{formatCalendarDate(c.passportExpiry)}</span>
                    {isPassportExpired ? (
                      <Tag color="error">Expired</Tag>
                    ) : isPassportExpiringSoon ? (
                      <Tag color="warning">Expiring &lt; 6 mos</Tag>
                    ) : (
                      <Tag color="success">Valid</Tag>
                    )}
                  </Space>
                ) : (
                  <span style={{ color: '#94a3b8' }}>—</span>
                )}
              </Descriptions.Item>

              <Descriptions.Item label="Physical Address" span={2}>
                {c.address ? (
                  <Space align="start" size={6}>
                    <EnvironmentOutlined style={{ color: '#94a3b8', marginTop: 3 }} />
                    <span>{c.address}</span>
                  </Space>
                ) : (
                  <span style={{ color: '#94a3b8' }}>No physical address recorded</span>
                )}
              </Descriptions.Item>

              <Descriptions.Item label="Telegram Channel" span={2}>
                {tg.isLinked ? (
                  <Tag color="cyan" icon={<SendOutlined />}>
                    {tg.username ? `Connected (@${tg.username})` : 'Connected'}
                  </Tag>
                ) : (
                  <Tag style={{ color: '#94a3b8' }}>Not connected</Tag>
                )}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>

        {/* Internal Agency Notes */}
        <Col xs={24}>
          <Card
            title={
              <Space>
                <InfoCircleOutlined style={{ color: '#6366f1' }} />
                <span>Internal Staff Notes & Preferences</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            {c.notes ? (
              <div
                style={{
                  background: '#f8fafc',
                  borderLeft: '4px solid #2563eb',
                  padding: '12px 16px',
                  borderRadius: '0 8px 8px 0',
                  color: '#334155',
                  lineHeight: 1.6,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {c.notes}
              </div>
            ) : (
              <Typography.Text orientation="center" type="secondary">
                No internal notes entered for this client.
              </Typography.Text>
            )}
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
