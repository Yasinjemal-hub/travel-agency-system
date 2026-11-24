import { Button, Card, Col, Form, Input, Row, Select, message } from 'antd';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { formatCalendarDate } from '../../lib/format';
import { SUPPORT_ASSIGNEE_ROLES } from '../../lib/permissions';
import { CASE_PRIORITY, CHANNELS, CHANNEL_LABEL, type CasePriority } from '../../lib/workflow';
import CustomerPicker from '../customers/CustomerPicker';
import { StaffPicker, errorText, useStaff } from '../shared/common';
import { useCategories, useCreateCase, useCustomerSales, type CasePayload } from './api';

interface CaseForm {
  customerId: string;
  subject: string;
  description: string;
  priority: CasePriority;
  categoryId?: string;
  saleId?: string;
  channel: string;
  assignedTo?: string;
  takeIt?: boolean;
}

/** Open a support case. Linking it to a sale is optional; ?customerId= and ?saleId= prefill the form. */
export default function SupportFormPage() {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const { user } = useAuth();
  const [form] = Form.useForm<CaseForm>();
  const create = useCreateCase();
  const categories = useCategories();
  const customerId = Form.useWatch('customerId', form);
  const sales = useCustomerSales(customerId);
  const { allowed: canPickStaff } = useStaff([]);

  const submit = async (v: CaseForm) => {
    const body: CasePayload = {
      customerId: v.customerId,
      subject: v.subject.trim(),
      description: v.description.trim(),
      priority: v.priority,
      categoryId: v.categoryId,
      saleId: v.saleId,
      channel: v.channel,
      assignedTo: canPickStaff ? v.assignedTo : undefined,
    };
    try {
      const c = await create.mutateAsync(body);
      message.success(`Case ${c.caseNumber} opened`);
      navigate(`/support/${c.id}`);
    } catch (e) {
      message.error(errorText(e, 'Could not open the case.'));
    }
  };

  return (
    <>
      <PageHeader title="New support case" subtitle="Record a customer’s problem so the support team can resolve it." crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases', to: '/support' }, { label: 'New' }]} />
      <Card className="modern-card" style={{ maxWidth: 860 }}>
        <Form<CaseForm>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={submit}
          initialValues={{ priority: 'MEDIUM', channel: 'phone', customerId: sp.get('customerId') ?? undefined, saleId: sp.get('saleId') ?? undefined }}
        >
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item name="customerId" label="Customer" rules={[{ required: true, message: 'Choose the customer' }]}>
                <CustomerPicker onChange={() => form.setFieldValue('saleId', undefined)} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="saleId" label="Related booking" extra={customerId && !sales.isLoading && !sales.data?.data.length ? 'No bookings you can see for this customer.' : undefined}>
                <Select
                  allowClear
                  disabled={!customerId}
                  loading={sales.isLoading}
                  placeholder={customerId ? 'Not about a specific booking' : 'Choose the customer first'}
                  options={(sales.data?.data ?? []).map((s) => ({ value: s.id, label: `${s.reference} · ${formatCalendarDate(s.saleDate)}` }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true, message: 'Required' }]} extra="The customer can see the subject and description in the customer portal. Write it the way you would say it to them.">
            <Input maxLength={500} placeholder="Short summary, e.g. Change flight date" />
          </Form.Item>
          <Form.Item name="description" label="What happened" rules={[{ required: true, whitespace: true, message: 'Required' }]}>
            <Input.TextArea rows={5} maxLength={10000} showCount />
          </Form.Item>
          <Row gutter={16}>
            <Col xs={12} md={6}>
              <Form.Item name="priority" label="Priority" rules={[{ required: true }]}>
                <Select options={(Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label }))} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="channel" label="Reported via">
                <Select options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="categoryId" label="Category" extra="Leave empty for General.">
                <Select allowClear loading={categories.isLoading} options={(categories.data?.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
              </Form.Item>
            </Col>
          </Row>
          {canPickStaff && (
            <Form.Item name="assignedTo" label="Assign to" extra="Support agents, managers and administrators can work cases. Leave empty to let the team pick it up.">
              <StaffPicker roles={SUPPORT_ASSIGNEE_ROLES} placeholder="Unassigned" />
            </Form.Item>
          )}
          {!canPickStaff && user?.role === 'SUPPORT_AGENT' && (
            <p style={{ color: '#64748b' }}>You can take the case yourself from its page after opening it.</p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button onClick={() => navigate('/support')}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={create.isPending}>Open case</Button>
          </div>
        </Form>
      </Card>
    </>
  );
}
