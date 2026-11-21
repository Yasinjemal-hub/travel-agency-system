import { useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Modal } from 'antd';
import { Compass, Lock, Mail, Plane } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { ApiError } from '../lib/api';

const REMEMBER_KEY = 'tams.rememberedEmail';

/** Only the e-mail address is remembered (on this device); the session itself stays in the httpOnly refresh cookie. */
const readRemembered = () => {
  try {
    return localStorage.getItem(REMEMBER_KEY) ?? '';
  } catch {
    return '';
  }
};

function Scene() {
  return (
    <svg className="scene" viewBox="0 0 800 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="sun" x1="0" x2="1">
          <stop offset="0" stopColor="#f97316" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fdba74" stopOpacity="0.5" />
        </linearGradient>
      </defs>
      <circle cx="610" cy="140" r="70" fill="url(#sun)" opacity="0.85" />
      <path d="M0 320 L120 210 L210 280 L330 150 L450 290 L560 200 L690 300 L800 230 V400 H0Z" fill="#0b1f3a" opacity="0.55" />
      <path d="M0 360 L100 290 L200 340 L320 250 L430 345 L560 275 L680 350 L800 300 V400 H0Z" fill="#0b1f3a" opacity="0.8" />
      <path d="M-20 120 C 180 40, 420 40, 640 110" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="2" strokeDasharray="3 9" strokeLinecap="round" />
    </svg>
  );
}

export default function LoginPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const remembered = readRemembered();

  if (user) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/customers'} replace />;

  const onFinish = async (v: { email: string; password: string; remember?: boolean }) => {
    setSubmitting(true);
    setError(null);
    try {
      await login(v.email.trim(), v.password);
      try {
        if (v.remember) localStorage.setItem(REMEMBER_KEY, v.email.trim());
        else localStorage.removeItem(REMEMBER_KEY);
      } catch {
        /* storage unavailable: nothing to remember */
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-hero" aria-label="Welcome">
        <div className="brand" style={{ padding: 0, position: 'relative', zIndex: 1 }}>
          <span className="brand-mark"><Compass size={22} aria-hidden /></span>
          <span>
            <div className="brand-name">SkyRoute Travel</div>
            <div className="brand-sub" style={{ color: '#b7c9e2' }}>Agency Management System</div>
          </span>
        </div>
        <div className="auth-hero-copy">
          <p style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: '0 0 16px', color: '#fdba74', fontWeight: 600, fontSize: 13 }}>
            <Plane size={16} aria-hidden /> Customers · Bookings · Payments
          </p>
          <h2 className="auth-tagline">Your Journey Starts Here.</h2>
          <p className="auth-lede">One workspace for your customers, their trips and every conversation, so your team spends its time on travellers, not paperwork.</p>
        </div>
        <Scene />
      </section>

      <section className="auth-form-side">
        <div className="auth-card">
          <h1>Welcome back</h1>
          <p className="sub">Sign in with your staff account to continue.</p>
          {error && <Alert type="error" showIcon message={error} role="alert" style={{ marginBottom: 16, borderRadius: 10 }} />}
          <Form layout="vertical" onFinish={onFinish} requiredMark={false} initialValues={{ email: remembered, remember: !!remembered }}>
            <Form.Item name="email" label="Email" rules={[{ required: true, message: 'Enter your email address' }, { type: 'email', message: 'That email address does not look right' }]}>
              <Input prefix={<Mail size={16} color="#94a3b8" aria-hidden />} autoComplete="username" autoFocus={!remembered} placeholder="you@agency.com" />
            </Form.Item>
            <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}>
              <Input.Password prefix={<Lock size={16} color="#94a3b8" aria-hidden />} autoComplete="current-password" autoFocus={!!remembered} placeholder="Your password" />
            </Form.Item>
            <div className="auth-row">
              <Form.Item name="remember" valuePropName="checked" noStyle>
                <Checkbox>Remember me</Checkbox>
              </Form.Item>
              <Button
                type="link"
                style={{ padding: 0 }}
                onClick={() =>
                  Modal.info({
                    title: 'Forgot your password?',
                    content: 'Passwords are reset by an administrator. Ask yours to reset it; you will get a temporary password and be asked to choose a new one when you sign in.',
                    okText: 'Got it',
                  })
                }
              >
                Forgot password?
              </Button>
            </div>
            <Button type="primary" htmlType="submit" block size="large" loading={submitting} style={{ height: 46 }}>
              Sign in
            </Button>
          </Form>
        </div>
      </section>
    </div>
  );
}
