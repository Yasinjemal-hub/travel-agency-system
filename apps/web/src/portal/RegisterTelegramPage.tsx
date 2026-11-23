import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Result, Spin, Tag, Typography } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { portalFetch } from './portalApi';

interface Prefill {
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  expiresAt: string;
}

type View = { kind: 'loading' } | { kind: 'form'; prefill: Prefill } | { kind: 'done'; notified: boolean } | { kind: 'bad'; code: string; message: string };

const BAD_TITLES: Record<string, string> = {
  TOKEN_EXPIRED: 'This link has expired',
  TOKEN_USED: 'This link was already used',
  INVALID_TOKEN: 'This link is not valid',
};

/** The personal link from the Telegram bot. The Telegram identity is shown but never editable or sent: the server holds it. */
export default function RegisterTelegramPage() {
  const { token = '' } = useParams();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    portalFetch<Prefill>(`/register/telegram/${encodeURIComponent(token)}`, { auth: false })
      .then((prefill) => !cancelled && setView({ kind: 'form', prefill }))
      .catch((e) => !cancelled && setView({ kind: 'bad', code: e instanceof ApiError ? e.code : 'ERROR', message: e instanceof ApiError ? e.message : 'Something went wrong' }));
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (view.kind === 'loading') return <Spin size="large" fullscreen tip="Checking your link…" />;
  if (view.kind === 'bad') {
    return (
      <Result status="warning" title={BAD_TITLES[view.code] ?? 'Something went wrong'} subTitle={view.message}
        extra={<Typography.Text>Open our Telegram bot and send <b>/start</b> to get a new personal link.</Typography.Text>} />
    );
  }
  if (view.kind === 'done') {
    return (
      <Result status="success" title="Registration successful!"
        subTitle={view.notified ? 'Your account was created and linked to your Telegram account. We sent you a confirmation on Telegram.' : 'Your account was created and linked to your Telegram account.'}
        extra={<Link to="/portal/login"><Button type="primary">Go to my customer portal</Button></Link>} />
    );
  }

  const { prefill } = view;
  const tgName = [prefill.firstName, prefill.lastName].filter(Boolean).join(' ');
  const onFinish = async (v: Record<string, string>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await portalFetch<{ telegramNotified: boolean }>(`/register/telegram/${encodeURIComponent(token)}`, {
        method: 'POST', auth: false,
        body: { fullName: v.fullName, email: v.email, phone: v.phone, password: v.password, passwordConfirm: v.passwordConfirm, ...(v.nationality ? { nationality: v.nationality } : {}) },
      });
      setView({ kind: 'done', notified: r.telegramNotified });
    } catch (e) {
      if (e instanceof ApiError && ['TOKEN_EXPIRED', 'TOKEN_USED', 'INVALID_TOKEN'].includes(e.code)) setView({ kind: 'bad', code: e.code, message: e.message });
      else setError({ code: e instanceof ApiError ? e.code : 'ERROR', message: e instanceof ApiError ? e.message : 'Something went wrong. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 520, margin: '6vh auto', padding: 16 }}>
      <Card>
        <Typography.Title level={3}>Complete your registration</Typography.Title>
        <Alert type="info" showIcon style={{ marginBottom: 16 }}
          message={<>Your Telegram account <Tag color="blue">{prefill.username ? `@${prefill.username}` : tgName || 'detected'}</Tag> will be linked to your customer profile automatically.</>} />
        {error && <Alert type="error" showIcon role="alert" style={{ marginBottom: 16 }} message={error.message} />}
        <Form layout="vertical" requiredMark={false} onFinish={onFinish} initialValues={{ fullName: tgName }}>
          <Form.Item name="fullName" label="Full name" rules={[{ required: true, min: 2, message: 'Enter your full name' }]}><Input autoComplete="name" /></Form.Item>
          <Form.Item name="email" label="Email address" rules={[{ required: true, type: 'email', message: 'Enter a valid email address' }]}><Input autoComplete="email" /></Form.Item>
          <Form.Item name="phone" label="Phone number" extra="For example +251911223344 or 0911223344"
            rules={[{ required: true, message: 'Enter your phone number' }]}><Input autoComplete="tel" /></Form.Item>
          <Form.Item name="nationality" label="Nationality (optional)"><Input /></Form.Item>
          <Form.Item name="password" label="Password" hasFeedback
            rules={[{ required: true, min: 8, message: 'At least 8 characters' }, { pattern: /^(?=.*[A-Za-z])(?=.*\d).+$/, message: 'Use both letters and numbers' }]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Form.Item name="passwordConfirm" label="Confirm password" dependencies={['password']} hasFeedback
            rules={[{ required: true, message: 'Confirm your password' }, ({ getFieldValue }) => ({ validator: (_, v) => (!v || getFieldValue('password') === v ? Promise.resolve() : Promise.reject(new Error('Passwords do not match'))) })]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={busy}>Create my account</Button>
        </Form>
        <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
          This link is personal and can be used once. It expires at {new Date(prefill.expiresAt).toLocaleTimeString()}.
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
