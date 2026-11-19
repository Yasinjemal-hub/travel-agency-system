import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Typography, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { apiFetch, ApiError } from '../lib/api';
import { useAuth } from './AuthProvider';

/** SRS SEC-01: at least 8 characters, letters and numbers. Mirrors the backend rule. */
export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

export default function ChangePasswordPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const forced = !!user?.mustChangePassword;

  const onFinish = async (v: { currentPassword: string; newPassword: string }) => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: v.currentPassword, newPassword: v.newPassword },
      });
      await refreshUser();
      message.success('Password changed');
      navigate('/customers', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not change the password. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card style={{ maxWidth: 440, margin: '0 auto' }}>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        {forced ? 'Choose a new password' : 'Change password'}
      </Typography.Title>
      {forced && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="You are using a temporary password"
          description="Set your own password to continue."
        />
      )}
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <Form layout="vertical" onFinish={onFinish} requiredMark={false} disabled={saving}>
        <Form.Item name="currentPassword" label={forced ? 'Temporary password' : 'Current password'} rules={[{ required: true, message: 'Enter your current password' }]}>
          <Input.Password autoComplete="current-password" autoFocus />
        </Form.Item>
        <Form.Item
          name="newPassword"
          label="New password"
          extra="At least 8 characters, with letters and numbers."
          rules={[
            { required: true, message: 'Enter a new password' },
            { pattern: PASSWORD_PATTERN, message: 'Use at least 8 characters with letters and numbers' },
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="Confirm new password"
          dependencies={['newPassword']}
          rules={[
            { required: true, message: 'Confirm your new password' },
            ({ getFieldValue }) => ({
              validator: (_, value) =>
                !value || getFieldValue('newPassword') === value ? Promise.resolve() : Promise.reject(new Error('Passwords do not match')),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={saving}>
          Change password
        </Button>
      </Form>
    </Card>
  );
}
