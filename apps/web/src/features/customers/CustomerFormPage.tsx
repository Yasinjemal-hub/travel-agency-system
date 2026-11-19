import { useEffect, useState } from 'react';
import { Alert, Button, Card, Col, DatePicker, Form, Input, Row, Select, Skeleton, Space, Typography, message } from 'antd';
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

const PHONE_HINT = 'e.g. 0911223344 or +251911223344';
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

  // Fill the form once, when the customer arrives. Later refetches must not overwrite edits.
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

  if (isEdit && customer.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (isEdit && customer.isError) {
    const notFound = (customer.error as ApiError).status === 404;
    return (
      <Alert
        type="error"
        showIcon
        message={notFound ? 'Customer not found' : 'Could not load the customer'}
        description={(customer.error as Error).message}
        action={
          notFound ? (
            <Link to="/customers">Back to customers</Link>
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
    form.setFields((Object.keys(values) as Array<keyof CustomerFormValues>).map((name) => ({ name, errors: [] })));
    try {
      const saved = isEdit
        ? await update.mutateAsync(toUpdatePayload(values))
        : await create.mutateAsync(toCreatePayload(values));
      message.success(isEdit ? 'Customer updated' : 'Customer created');
      navigate(`/customers/${saved.id}`);
    } catch (err) {
      // The form is never reset here, so everything the user typed is preserved.
      const dup = getDuplicatePhone(err);
      if (dup) {
        setDuplicate(dup);
        form.setFields([{ name: 'phone', errors: ['This phone number is already in use'] }]);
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
      setFormError([err instanceof ApiError ? err.message : 'Something went wrong. Please try again.']);
    }
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {isEdit ? `Edit ${customer.data?.fullName ?? 'customer'}` : 'New customer'}
      </Typography.Title>

      {duplicate && <DuplicatePhoneAlert duplicate={duplicate} phone={form.getFieldValue('phone')} />}
      {formError.length > 0 && (
        <Alert type="error" showIcon message="The customer could not be saved" description={formError.join(' ')} />
      )}

      <Card>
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
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item name="fullName" label="Full name" rules={[{ required: true, whitespace: true, message: 'Full name is required' }]}>
                <Input maxLength={255} autoFocus />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="phone"
                label="Phone"
                extra={PHONE_HINT}
                rules={[
                  { required: true, whitespace: true, message: 'Phone number is required' },
                  { pattern: /^[+\d\s\-()]{7,20}$/, message: 'Enter a valid phone number' },
                ]}
              >
                <Input inputMode="tel" maxLength={20} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter a valid email address' }]}>
                <Input maxLength={255} inputMode="email" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="gender" label="Gender">
                <Select
                  allowClear
                  options={['Male', 'Female', 'Other'].map((g) => ({ value: g, label: g }))}
                  placeholder="Select"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="dateOfBirth" label="Date of birth" {...dateField}>
                <DatePicker style={{ width: '100%' }} format={DATE_PICKER_FORMAT} disabledDate={(d) => d.isAfter(dayjs())} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="nationality" label="Nationality">
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="passportNo" label="Passport number">
                <Input maxLength={50} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="passportExpiry" label="Passport expiry" {...dateField}>
                <DatePicker style={{ width: '100%' }} format={DATE_PICKER_FORMAT} />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="address" label="Address">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="notes" label="Notes">
                <Input.TextArea rows={3} />
              </Form.Item>
            </Col>
          </Row>
          <Space wrap>
            <Button type="primary" htmlType="submit" loading={saving}>
              {isEdit ? 'Save changes' : 'Create customer'}
            </Button>
            <Button disabled={saving} onClick={() => navigate(isEdit ? `/customers/${id}` : '/customers')}>
              Cancel
            </Button>
          </Space>
        </Form>
      </Card>
    </Space>
  );
}
