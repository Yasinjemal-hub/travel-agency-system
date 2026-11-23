import { useState } from 'react';
import { Alert, Button, Card, Descriptions, Empty, Form, Input, Layout, Menu, Result, Skeleton, Space, Spin, Switch, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { PortalAuthProvider, usePortalAuth } from './PortalAuthProvider';
import { portalFetch } from './portalApi';
import PortalMessagesPage from './PortalMessagesPage';

const dt = (v: string) => new Date(v).toLocaleString();

function PortalLogin() {
  const { customer, login } = usePortalAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (customer) return <Navigate to="/portal/profile" replace />;
  const onFinish = async (v: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      await login(v.email.trim(), v.password);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ maxWidth: 420, margin: '10vh auto', padding: 16 }}>
      <Card>
        <Typography.Title level={3}>Customer portal</Typography.Title>
        <Typography.Paragraph type="secondary">Sign in with the email and password you chose when you registered.</Typography.Paragraph>
        {error && <Alert type="error" showIcon message={error} role="alert" style={{ marginBottom: 16 }} />}
        <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter your email address' }]}>
            <Input autoComplete="username" autoFocus />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>Sign in</Button>
        </Form>
        <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
          New here? Open our Telegram bot and send /start to get your personal registration link.
        </Typography.Paragraph>
      </Card>
    </div>
  );
}

function RequireCustomer() {
  const { status, customer, logout } = usePortalAuth();
  const location = useLocation();
  const navigate = useNavigate();
  if (status === 'loading') return <Spin size="large" fullscreen tip="Loading…" />;
  if (status === 'anonymous') return <Navigate to="/portal/login" replace state={{ from: location.pathname }} />;
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
        <Typography.Text style={{ color: '#fff', fontWeight: 600 }}>Sky Link Travel Agency</Typography.Text>
        <Menu theme="dark" mode="horizontal" selectedKeys={[location.pathname]} style={{ flex: 1 }}
          items={[
            { key: '/portal/profile', label: <Link to="/portal/profile">My Profile</Link> },
            { key: '/portal/trips', label: <Link to="/portal/trips">My Trips</Link> },
            { key: '/portal/messages', label: <Link to="/portal/messages">Messages</Link> },
          ]} />
        <Typography.Text style={{ color: '#cbd5e1' }}>{customer?.fullName}</Typography.Text>
        <Button onClick={async () => { await logout(); navigate('/portal/login', { replace: true }); }}>Log out</Button>
      </Layout.Header>
      <Layout.Content style={{ padding: 24, maxWidth: 1200, width: '100%', margin: '0 auto' }}>
        <Outlet />
      </Layout.Content>
    </Layout>
  );
}

interface Profile {
  fullName: string; email: string | null; phone: string; nationality: string | null; registeredAt: string | null;
  emailNotifications: boolean;
  telegram: { username: string | null; firstName: string | null; lastName: string | null; linkedAt: string | null } | null;
}

function ProfilePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'me'], queryFn: () => portalFetch<Profile>('/portal/me') });
  const prefs = useMutation({
    mutationFn: (emailNotifications: boolean) => portalFetch('/portal/me/preferences', { method: 'PATCH', body: { emailNotifications } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'me'] }),
  });
  if (q.isLoading) return <Skeleton active />;
  if (q.error || !q.data) return <Alert type="error" showIcon message="Could not load your profile." />;
  const p = q.data;
  return (
    <Card title="My Profile">
      <Descriptions column={1} bordered size="middle">
        <Descriptions.Item label="Full name">{p.fullName}</Descriptions.Item>
        <Descriptions.Item label="Email">{p.email ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Phone">{p.phone}</Descriptions.Item>
        <Descriptions.Item label="Nationality">{p.nationality ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Telegram">
          {p.telegram ? <Space><Tag color="green">Linked</Tag>{p.telegram.username ? `@${p.telegram.username}` : [p.telegram.firstName, p.telegram.lastName].filter(Boolean).join(' ')}</Space> : <Tag>Not linked</Tag>}
        </Descriptions.Item>
        <Descriptions.Item label="Email notifications">
          <Space>
            <Switch checked={q.data.emailNotifications} loading={prefs.isPending} onChange={(v) => prefs.mutate(v)} aria-label="Receive email notifications" />
            {q.data.emailNotifications ? 'On: booking, payment and support updates are emailed to you' : 'Off: we will not email you'}
          </Space>
          {prefs.isError && <Alert type="error" showIcon message="Could not save your preference." style={{ marginTop: 8 }} />}
        </Descriptions.Item>
        <Descriptions.Item label="Registered">{p.registeredAt ? dt(p.registeredAt) : '—'}</Descriptions.Item>
      </Descriptions>
    </Card>
  );
}

interface Trip {
  id: string; reference: string; pnr: string | null; ticketStatus: string; amountDue: string; currency: string; paymentDueDate: string | null;
  segments: Array<{ airline: string; flightNo: string; origin: string; destination: string; departAt: string; arriveAt: string; travelClass: string }>;
  passengers: Array<{ firstName: string; lastName: string }>;
}

function TripsPage() {
  const q = useQuery({ queryKey: ['portal', 'trips'], queryFn: () => portalFetch<Trip[]>('/portal/trips') });
  if (q.isLoading) return <Skeleton active />;
  if (q.error) return <Alert type="error" showIcon message="Could not load your trips." />;
  if (!q.data?.length) return <Card title="My Trips"><Empty description="You have no trips yet. Your travel agent will add them here." /></Card>;
  return (
    <Space direction="vertical" style={{ width: '100%' }} size={16}>
      <Typography.Title level={4} style={{ margin: 0 }}>My Trips</Typography.Title>
      {q.data.map((t) => (
        <Card key={t.id} title={<Space>{t.reference}<Tag>{t.ticketStatus}</Tag></Space>} extra={t.pnr ? `PNR ${t.pnr}` : undefined}>
          {t.segments.map((s, i) => (
            <div key={i} style={{ marginBottom: 8 }}>
              <strong>{s.origin} → {s.destination}</strong> · {s.airline} {s.flightNo} · {s.travelClass}
              <div style={{ color: '#64748b' }}>{dt(s.departAt)} – {dt(s.arriveAt)}</div>
            </div>
          ))}
          <div>Passengers: {t.passengers.map((p) => `${p.firstName} ${p.lastName}`).join(', ') || '—'}</div>
          <div>Amount due: {t.amountDue} {t.currency}{t.paymentDueDate ? ` · due ${t.paymentDueDate.slice(0, 10)}` : ''}</div>
        </Card>
      ))}
    </Space>
  );
}

/** Everything under /portal/*, with its own auth provider. */
export default function PortalRoutes() {
  return (
    <PortalAuthProvider>
      <Routes>
        <Route path="login" element={<PortalLogin />} />
        <Route element={<RequireCustomer />}>
          <Route path="profile" element={<ProfilePage />} />
          <Route path="trips" element={<TripsPage />} />
          <Route path="messages" element={<PortalMessagesPage />} />
          <Route path="messages/:id" element={<PortalMessagesPage />} />
          <Route path="*" element={<Navigate to="/portal/profile" replace />} />
        </Route>
        <Route path="*" element={<Result status="404" title="Page not found" />} />
      </Routes>
    </PortalAuthProvider>
  );
}
