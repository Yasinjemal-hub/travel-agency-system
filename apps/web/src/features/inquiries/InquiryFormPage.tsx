import { useEffect } from 'react';
import { Alert, Button, Card, Checkbox, Col, DatePicker, Form, Input, InputNumber, Row, Select, Spin, message } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { DATE_PICKER_FORMAT } from '../../lib/format';
import { SALES_ROLES } from '../../lib/permissions';
import { CHANNELS, CHANNEL_LABEL } from '../../lib/workflow';
import CustomerPicker from '../customers/CustomerPicker';
import { StaffPicker, errorText, useStaff } from '../shared/common';
import {
  TRAVEL_CLASS_LABEL,
  TRIP_TYPE_LABEL,
  useCreateInquiry,
  useInquiry,
  useUpdateInquiry,
  type InquiryPayload,
  type TravelClass,
  type TripType,
} from './api';

interface FormValues {
  customerId?: string;
  tripType: TripType;
  origin: string;
  destination: string;
  travelDate?: Dayjs;
  returnDate?: Dayjs | null;
  adults: number;
  children: number;
  infants: number;
  travelClass?: TravelClass;
  preferredAirline?: string;
  channel: string;
  budget?: number | null;
  budgetCurrency?: string;
  nextFollowUpAt?: Dayjs | null;
  notes?: string;
  assignToMe?: boolean;
  assignedTo?: string;
}

const IATA_RULE = { pattern: /^[A-Za-z]{3}$/, message: 'Use the 3-letter airport code, e.g. ADD' };
const day = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : undefined);

export default function InquiryFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form] = Form.useForm<FormValues>();
  const existing = useInquiry(id);
  const create = useCreateInquiry();
  const update = useUpdateInquiry(id ?? '');
  const { allowed: canPickStaff } = useStaff([]);
  const isSalesRole = user?.role === 'SALES_AGENT' || user?.role === 'MANAGER';
  const tripType = Form.useWatch('tripType', form);

  useEffect(() => {
    const i = existing.data;
    if (!i) return;
    form.setFieldsValue({
      tripType: i.tripType,
      origin: i.origin,
      destination: i.destination,
      travelDate: dayjs(i.travelDate.slice(0, 10)),
      returnDate: i.returnDate ? dayjs(i.returnDate.slice(0, 10)) : null,
      adults: i.adults,
      children: i.children,
      infants: i.infants,
      travelClass: i.travelClass ?? undefined,
      preferredAirline: i.preferredAirline ?? undefined,
      channel: i.channel,
      budget: i.budget ? Number(i.budget) : null,
      budgetCurrency: i.budgetCurrency ?? 'ETB',
      nextFollowUpAt: i.nextFollowUpAt ? dayjs(i.nextFollowUpAt) : null,
      notes: i.notes ?? undefined,
    });
  }, [existing.data]);

  const submit = async (v: FormValues) => {
    const body: InquiryPayload = {
      tripType: v.tripType,
      origin: v.origin.toUpperCase(),
      destination: v.destination.toUpperCase(),
      travelDate: day(v.travelDate),
      returnDate: v.tripType === 'ONE_WAY' ? (editing ? null : undefined) : day(v.returnDate) ?? (editing ? null : undefined),
      adults: v.adults,
      children: v.children ?? 0,
      infants: v.infants ?? 0,
      travelClass: v.travelClass,
      preferredAirline: v.preferredAirline?.trim() || (editing ? null : undefined),
      channel: v.channel,
      budget: v.budget ?? (editing ? null : undefined),
      budgetCurrency: v.budget ? v.budgetCurrency || 'ETB' : undefined,
      nextFollowUpAt: v.nextFollowUpAt ? v.nextFollowUpAt.toISOString() : editing ? null : undefined,
      notes: v.notes?.trim() || (editing ? null : undefined),
    };
    try {
      if (editing) {
        await update.mutateAsync(body);
        message.success('Inquiry updated');
        navigate(`/inquiries/${id}`);
      } else {
        const assignedTo = canPickStaff ? v.assignedTo : v.assignToMe && isSalesRole ? user?.id : undefined;
        const created = await create.mutateAsync({ ...body, customerId: v.customerId, assignedTo });
        message.success(`Inquiry ${created.reference} recorded`);
        navigate(`/inquiries/${created.id}`);
      }
    } catch (e) {
      message.error(errorText(e, 'Could not save the inquiry.'));
    }
  };

  if (editing && existing.isPending) return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  if (editing && existing.isError) return <Alert type="error" showIcon message="Could not load this inquiry" description={(existing.error as Error)?.message} />;

  const title = editing ? `Edit ${existing.data?.reference}` : 'New inquiry';
  return (
    <>
      <PageHeader
        title={title}
        subtitle={editing ? existing.data?.customer.fullName : 'Record a customer’s travel request.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries', to: '/inquiries' }, ...(editing ? [{ label: existing.data!.reference, to: `/inquiries/${id}` }] : []), { label: editing ? 'Edit' : 'New' }]}
      />
      <Card className="modern-card" style={{ maxWidth: 900 }}>
        <Form<FormValues>
          form={form}
          layout="vertical"
          onFinish={submit}
          requiredMark="optional"
          initialValues={{ tripType: 'RETURN', adults: 1, children: 0, infants: 0, channel: 'phone', budgetCurrency: 'ETB', assignToMe: true, travelClass: 'ECONOMY' }}
        >
          {!editing && (
            <Form.Item name="customerId" label="Customer" rules={[{ required: true, message: 'Choose the customer' }]}>
              <CustomerPicker />
            </Form.Item>
          )}
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="tripType" label="Trip type" rules={[{ required: true }]}>
                <Select options={(Object.keys(TRIP_TYPE_LABEL) as TripType[]).map((t) => ({ value: t, label: TRIP_TYPE_LABEL[t] }))} />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item name="origin" label="From" rules={[{ required: true, message: 'Required' }, IATA_RULE]} normalize={(v: string) => v?.toUpperCase()}>
                <Input maxLength={3} placeholder="ADD" />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item
                name="destination"
                label="To"
                dependencies={['origin']}
                normalize={(v: string) => v?.toUpperCase()}
                rules={[
                  { required: true, message: 'Required' },
                  IATA_RULE,
                  ({ getFieldValue }) => ({ validator: (_, v) => (v && v === getFieldValue('origin') ? Promise.reject(new Error('Must differ from the origin')) : Promise.resolve()) }),
                ]}
              >
                <Input maxLength={3} placeholder="DXB" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="travelDate" label="Departure date" rules={[{ required: true, message: 'Required' }]}>
                <DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} disabledDate={(d) => !editing && d.isBefore(dayjs().startOf('day'))} />
              </Form.Item>
            </Col>
            {tripType !== 'ONE_WAY' && (
              <Col xs={24} md={8}>
                <Form.Item
                  name="returnDate"
                  label="Return date"
                  dependencies={['travelDate']}
                  rules={[
                    { required: tripType === 'RETURN', message: 'Required for a return trip' },
                    ({ getFieldValue }) => ({
                      validator: (_, v: Dayjs | null) => (v && getFieldValue('travelDate') && v.isBefore(getFieldValue('travelDate'), 'day') ? Promise.reject(new Error('Cannot be before departure')) : Promise.resolve()),
                    }),
                  ]}
                >
                  <DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            )}
            <Col xs={24} md={8}>
              <Form.Item name="travelClass" label="Class">
                <Select options={(Object.keys(TRAVEL_CLASS_LABEL) as TravelClass[]).map((t) => ({ value: t, label: TRAVEL_CLASS_LABEL[t] }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={8} md={4}>
              <Form.Item name="adults" label="Adults" rules={[{ required: true }]}>
                <InputNumber min={1} max={99} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={8} md={4}>
              <Form.Item name="children" label="Children">
                <InputNumber min={0} max={99} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={8} md={4}>
              <Form.Item name="infants" label="Infants">
                <InputNumber min={0} max={99} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="preferredAirline" label="Preferred airline">
                <Input maxLength={100} placeholder="Any" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="channel" label="Received via" rules={[{ required: true }]}>
                <Select options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} />
              </Form.Item>
            </Col>
            <Col xs={16} md={10}>
              <Form.Item name="budget" label="Budget">
                <InputNumber min={0} precision={2} style={{ width: '100%' }} placeholder="Optional" />
              </Form.Item>
            </Col>
            <Col xs={8} md={6}>
              <Form.Item name="budgetCurrency" label="Currency" normalize={(v: string) => v?.toUpperCase()} rules={[{ pattern: /^[A-Za-z]{3}$/, message: '3 letters' }]}>
                <Input maxLength={3} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item name="nextFollowUpAt" label="Next follow-up">
                <DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            {!editing && (
              <Col xs={24} md={12}>
                {canPickStaff ? (
                  <Form.Item name="assignedTo" label="Assign to" extra="Sales agents and managers can own inquiries.">
                    <StaffPicker roles={SALES_ROLES} placeholder="Leave unassigned" />
                  </Form.Item>
                ) : isSalesRole ? (
                  <Form.Item name="assignToMe" label="Owner" valuePropName="checked">
                    <Checkbox>Assign to me</Checkbox>
                  </Form.Item>
                ) : null}
              </Col>
            )}
          </Row>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} maxLength={5000} showCount placeholder="Seat preferences, flexibility, anything the customer mentioned" />
          </Form.Item>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button onClick={() => navigate(editing ? `/inquiries/${id}` : '/inquiries')}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={create.isPending || update.isPending}>
              {editing ? 'Save changes' : 'Record inquiry'}
            </Button>
          </div>
        </Form>
      </Card>
    </>
  );
}
