import { useEffect, useState } from 'react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Col,
  DatePicker,
  Divider,
  Form,
  Input,
  Row,
  Select,
  Skeleton,
  Space,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  EnvironmentOutlined,
  FileProtectOutlined,
  GlobalOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  MailOutlined,
  PhoneOutlined,
  SaveOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import { DATE_PICKER_FORMAT } from '../../lib/format';
import { canCustomers } from '../../lib/permissions';
import { useCreateCustomer, useCustomer, useUpdateCustomer } from './api';
import {
  fromCustomer,
  getDuplicatePhone,
  parseValidationErrors,
  toCreatePayload,
  toUpdatePayload,
  type CustomerFormValues,
  type DuplicatePhone,
} from './customerForm';
import DuplicatePhoneAlert from './DuplicatePhoneAlert';
import Forbidden from '../../layout/Forbidden';

const PHONE_HINT = 'e.g. 0911223344 or +251911223344 (E.164)';
const dateField = {
  getValueProps: (v?: string | null) => ({ value: v ? dayjs(v) : null }),
  normalize: (d: dayjs.Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null),
};

export default function CustomerFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const { user } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm<CustomerFormValues>();
  const [duplicate, setDuplicate] = useState<DuplicatePhone | null>(null);
  const [formError, setFormError] = useState<string[]>([]);

  const customer = useCustomer(id);
  const create = useCreateCustomer();
  const update = useUpdateCustomer(id ?? '');
  const saving = create.isPending || update.isPending;

  const [initialised, setInitialised] = useState(false);
  useEffect(() => {
    if (isEdit && customer.data && !initialised) {
      form.setFieldsValue(fromCustomer(customer.data));
      setInitialised(true);
    }
  }, [isEdit, customer.data, initialised, form]);

  if (!canCustomers(user?.role, isEdit ? 'UPDATE' : 'CREATE')) {
    return <Forbidden message={`Your role cannot ${isEdit ? 'edit' : 'create'} customers.`} />;
  }

  if (isEdit && customer.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (isEdit && customer.isError) {
    const notFound = (customer.error as ApiError).status === 404;
    return (
      <Alert
        type="error"
        showIcon
        message={notFound ? 'Customer not found' : 'Could not load customer'}
        description={(customer.error as Error).message}
        action={
          notFound ? (
            <Link to="/customers">Back to directory</Link>
          ) : (
            <Button size="small" onClick={() => customer.refetch()}>
              Retry
            </Button>
          )
        }
      />
    );
  }

  const onFinish = async (values: CustomerFormValues) => {
    setDuplicate(null);
    setFormError([]);
    form.setFields(
      (Object.keys(values) as Array<keyof CustomerFormValues>).map((name) => ({
        name,
        errors: [],
      })),
    );
    try {
      const saved = isEdit
        ? await update.mutateAsync(toUpdatePayload(values))
        : await create.mutateAsync(toCreatePayload(values));
      message.success(isEdit ? 'Customer profile updated' : 'Customer profile created');
      navigate(`/customers/${saved.id}`);
    } catch (err) {
      const dup = getDuplicatePhone(err);
      if (dup) {
        setDuplicate(dup);
        form.setFields([{ name: 'phone', errors: ['This phone number is already registered'] }]);
        form.scrollToField('phone');
        return;
      }
      const { fieldErrors, general } = parseValidationErrors(err);
      if (fieldErrors.length || general.length) {
        form.setFields(fieldErrors);
        setFormError(general);
        if (fieldErrors[0]) form.scrollToField(fieldErrors[0].name);
        return;
      }
      setFormError([
        err instanceof ApiError ? err.message : 'Something went wrong. Please try again.',
      ]);
    }
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {/* Breadcrumb */}
      <Breadcrumb
        items={[
          { title: <Link to="/customers">Customers</Link> },
          { title: isEdit ? `Edit: ${customer.data?.fullName ?? 'Profile'}` : 'New Registration' },
        ]}
      />

      {/* Header Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Typography.Title level={2} style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>
            {isEdit ? `Edit Client: ${customer.data?.fullName}` : 'Register New Client'}
          </Typography.Title>
          <Typography.Text type="secondary" style={{ fontSize: 14 }}>
            {isEdit
              ? 'Update contact information, passport details, or travel preferences'
              : 'Add customer to agency directory with travel document information'}
          </Typography.Text>
        </div>
        <Button
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate(isEdit ? `/customers/${id}` : '/customers')}
          style={{ borderRadius: 8 }}
        >
          Cancel
        </Button>
      </div>

      {duplicate && (
        <DuplicatePhoneAlert duplicate={duplicate} phone={form.getFieldValue('phone')} />
      )}
      {formError.length > 0 && (
        <Alert
          type="error"
          showIcon
          message="Could not save profile"
          description={formError.join(' ')}
          style={{ borderRadius: 8 }}
        />
      )}

      <Form<CustomerFormValues>
        form={form}
        layout="vertical"
        onFinish={onFinish}
        onValuesChange={(changed) => {
          if ('phone' in changed) setDuplicate(null);
        }}
        requiredMark="optional"
        disabled={saving}
        scrollToFirstError
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {/* Card 1: Identity & Contact */}
          <Card
            title={
              <Space>
                <UserOutlined style={{ color: '#2563eb' }} />
                <span>Identity & Contact Details</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            <Row gutter={[16, 8]}>
              <Col xs={24} md={12}>
                <Form.Item
                  name="fullName"
                  label="Full Legal Name"
                  rules={[{ required: true, whitespace: true, message: 'Full name is required' }]}
                >
                  <Input
                    prefix={<UserOutlined style={{ color: '#94a3b8' }} />}
                    placeholder="e.g. Abebe Bikila"
                    maxLength={255}
                    autoFocus
                    style={{ height: 38, borderRadius: 8 }}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  name="phone"
                  label="Primary Phone Number"
                  extra={PHONE_HINT}
                  rules={[
                    { required: true, whitespace: true, message: 'Phone number is required' },
                    { pattern: /^[+\d\s\-()]{7,20}$/, message: 'Enter a valid phone number' },
                  ]}
                >
                  <Input
                    prefix={<PhoneOutlined style={{ color: '#94a3b8' }} />}
                    placeholder="0911223344"
                    inputMode="tel"
                    maxLength={20}
                    style={{ height: 38, borderRadius: 8 }}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  name="email"
                  label="Email Address"
                  rules={[{ type: 'email', message: 'Enter a valid email address' }]}
                >
                  <Input
                    prefix={<MailOutlined style={{ color: '#94a3b8' }} />}
                    placeholder="client@example.com"
                    maxLength={255}
                    inputMode="email"
                    style={{ height: 38, borderRadius: 8 }}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="nationality" label="Nationality">
                  <Input
                    prefix={<GlobalOutlined style={{ color: '#94a3b8' }} />}
                    placeholder="e.g. Ethiopian"
                    maxLength={100}
                    style={{ height: 38, borderRadius: 8 }}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="dateOfBirth" label="Date of Birth" {...dateField}>
                  <DatePicker
                    style={{ width: '100%', height: 38, borderRadius: 8 }}
                    format={DATE_PICKER_FORMAT}
                    disabledDate={(d) => d.isAfter(dayjs())}
                    placeholder="Select date of birth"
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="gender" label="Gender">
                  <Select
                    allowClear
                    options={['Male', 'Female', 'Other'].map((g) => ({ value: g, label: g }))}
                    placeholder="Select gender"
                    style={{ height: 38 }}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          {/* Card 2: Travel Documents */}
          <Card
            title={
              <Space>
                <FileProtectOutlined style={{ color: '#0d9488' }} />
                <span>Travel Documents</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            <Row gutter={[16, 8]}>
              <Col xs={24} md={12}>
                <Form.Item name="passportNo" label="Passport Number">
                  <Input
                    prefix={<IdcardOutlined style={{ color: '#94a3b8' }} />}
                    placeholder="e.g. EP1234567"
                    maxLength={50}
                    style={{ height: 38, borderRadius: 8, letterSpacing: '0.05em' }}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="passportExpiry" label="Passport Expiration Date" {...dateField}>
                  <DatePicker
                    style={{ width: '100%', height: 38, borderRadius: 8 }}
                    format={DATE_PICKER_FORMAT}
                    placeholder="Select passport expiry date"
                  />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="address" label="Residential / Postal Address">
                  <Input.TextArea
                    placeholder="Street, City, Country"
                    rows={2}
                    style={{ borderRadius: 8 }}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          {/* Card 3: Agency Notes */}
          <Card
            title={
              <Space>
                <InfoCircleOutlined style={{ color: '#6366f1' }} />
                <span>Internal Agency Notes</span>
              </Space>
            }
            className="modern-card"
            size="small"
          >
            <Form.Item
              name="notes"
              label="Staff Notes & Client Preferences"
              extra="Internal only — clients never see this information."
            >
              <Input.TextArea
                placeholder="Frequent flyer notes, seating preferences, dietary restrictions..."
                rows={3}
                style={{ borderRadius: 8 }}
              />
            </Form.Item>
          </Card>

          {/* Form Submit Bar */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 12,
              padding: '16px 0',
            }}
          >
            <Button
              disabled={saving}
              onClick={() => navigate(isEdit ? `/customers/${id}` : '/customers')}
              style={{ borderRadius: 8, height: 40, padding: '0 20px' }}
            >
              Cancel
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              icon={<SaveOutlined />}
              loading={saving}
              style={{
                borderRadius: 8,
                height: 40,
                padding: '0 24px',
                fontWeight: 600,
                boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)',
              }}
            >
              {isEdit ? 'Save Changes' : 'Create Profile'}
            </Button>
          </div>
        </Space>
      </Form>
    </Space>
  );
}
