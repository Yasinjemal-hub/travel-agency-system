import { Alert, Button, Card, Col, DatePicker, Divider, Form, Input, InputNumber, Row, message } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Plus, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '../../layout/PageHeader';
import { DATE_PICKER_FORMAT, formatMoney } from '../../lib/format';
import { SALES_ROLES } from '../../lib/permissions';
import CustomerPicker from '../customers/CustomerPicker';
import { StaffPicker, errorText, useStaff } from '../shared/common';
import { useCreateSale, type CreateSalePayload } from './api';

interface SegmentForm {
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  depart: Dayjs;
  arrive: Dayjs;
  travelClass: string;
}
interface SaleForm {
  customerId: string;
  salesAgentId?: string;
  saleDate?: Dayjs;
  paymentDueDate?: Dayjs;
  pnr?: string;
  currency: string;
  subtotal: number;
  serviceFee?: number;
  discount?: number;
  discountReason?: string;
  taxRate?: number;
  notes?: string;
  segments: SegmentForm[];
}

const IATA = { pattern: /^[A-Za-z]{3}$/, message: '3 letters' };
const upper = (v: string) => v?.toUpperCase();

export default function SaleFormPage() {
  const navigate = useNavigate();
  const [form] = Form.useForm<SaleForm>();
  const create = useCreateSale();
  const { allowed: canPickStaff } = useStaff([]);
  const v = Form.useWatch([], form);
  const gross = (v?.subtotal ?? 0) + (v?.serviceFee ?? 0) - (v?.discount ?? 0);
  const preview = gross + (gross * (v?.taxRate ?? 0)) / 100;

  const submit = async (f: SaleForm) => {
    const body: CreateSalePayload = {
      customerId: f.customerId,
      salesAgentId: f.salesAgentId,
      saleDate: f.saleDate?.format('YYYY-MM-DD'),
      paymentDueDate: f.paymentDueDate?.format('YYYY-MM-DD'),
      pnr: f.pnr?.trim().toUpperCase() || undefined,
      currency: f.currency.toUpperCase(),
      subtotal: f.subtotal,
      serviceFee: f.serviceFee ?? undefined,
      discount: f.discount || undefined,
      discountReason: f.discount ? f.discountReason?.trim() : undefined,
      taxRate: f.taxRate ?? undefined,
      notes: f.notes?.trim() || undefined,
      segments: f.segments.map((s) => ({
        airline: s.airline.trim(),
        flightNo: s.flightNo.trim().toUpperCase(),
        origin: s.origin.toUpperCase(),
        destination: s.destination.toUpperCase(),
        departAt: s.depart.toISOString(),
        arriveAt: s.arrive.toISOString(),
        travelClass: s.travelClass.trim(),
      })),
    };
    try {
      const sale = await create.mutateAsync(body);
      message.success(`Sale ${sale.reference} created`);
      navigate(`/sales/${sale.id}`);
    } catch (e) {
      message.error(errorText(e, 'Could not create the sale.'));
    }
  };

  return (
    <>
      <PageHeader title="New sale" subtitle="A booking that did not start as an inquiry." crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales', to: '/sales' }, { label: 'New' }]} />
      <Alert type="info" showIcon style={{ marginBottom: 16, maxWidth: 960 }} message="Most sales are created from an inquiry with “Convert to sale”, which copies the flights and price for you." />
      <Card className="modern-card" style={{ maxWidth: 960 }}>
        <Form<SaleForm>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={submit}
          initialValues={{ currency: 'ETB', saleDate: dayjs(), segments: [{ travelClass: 'Economy' }] as unknown as SegmentForm[] }}
        >
          <Row gutter={16}>
            <Col xs={24} md={canPickStaff ? 12 : 24}>
              <Form.Item name="customerId" label="Customer" rules={[{ required: true, message: 'Choose the customer' }]}><CustomerPicker /></Form.Item>
            </Col>
            {canPickStaff && (
              <Col xs={24} md={12}>
                <Form.Item name="salesAgentId" label="Sales agent" extra="Leave empty to own it yourself.">
                  <StaffPicker roles={SALES_ROLES} placeholder="Me" />
                </Form.Item>
              </Col>
            )}
          </Row>

          <Divider orientation="left" plain>Flights</Divider>
          <Form.List name="segments" rules={[{ validator: (_, s) => (s?.length ? Promise.resolve() : Promise.reject(new Error('Add at least one flight'))) }]}>
            {(fields, { add, remove }, { errors }) => (
              <>
                {fields.map((f, i) => (
                  <Card key={f.key} size="small" style={{ marginBottom: 12, background: '#f8fafc' }} title={`Flight ${i + 1}`} extra={fields.length > 1 && <Button type="text" danger icon={<Trash2 size={14} />} aria-label={`Remove flight ${i + 1}`} onClick={() => remove(f.name)} />}>
                    <Row gutter={12}>
                      <Col xs={24} md={8}><Form.Item name={[f.name, 'airline']} label="Airline" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item></Col>
                      <Col xs={12} md={4}><Form.Item name={[f.name, 'flightNo']} label="Flight no." normalize={upper} rules={[{ required: true }, { pattern: /^[A-Za-z0-9]{2}\s?\d{1,4}[A-Za-z]?$/, message: 'e.g. ET 600' }]}><Input maxLength={8} placeholder="ET 600" /></Form.Item></Col>
                      <Col xs={6} md={3}><Form.Item name={[f.name, 'origin']} label="From" normalize={upper} rules={[{ required: true, message: 'Required' }, IATA]}><Input maxLength={3} /></Form.Item></Col>
                      <Col xs={6} md={3}><Form.Item name={[f.name, 'destination']} label="To" normalize={upper} rules={[{ required: true, message: 'Required' }, IATA]}><Input maxLength={3} /></Form.Item></Col>
                      <Col xs={24} md={6}><Form.Item name={[f.name, 'travelClass']} label="Class" rules={[{ required: true, whitespace: true }]}><Input maxLength={50} /></Form.Item></Col>
                    </Row>
                    <Row gutter={12}>
                      <Col xs={24} md={12}><Form.Item name={[f.name, 'depart']} label="Departs (EAT)" rules={[{ required: true }]}><DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} /></Form.Item></Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name={[f.name, 'arrive']}
                          label="Arrives (EAT)"
                          dependencies={[['segments', f.name, 'depart']]}
                          rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, a: Dayjs) => { const d = getFieldValue(['segments', f.name, 'depart']); return a && d && !a.isAfter(d) ? Promise.reject(new Error('Must be after departure')) : Promise.resolve(); } })]}
                        >
                          <DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Card>
                ))}
                <Button icon={<Plus size={16} />} onClick={() => add({ travelClass: 'Economy' })} disabled={fields.length >= 16}>Add flight</Button>
                <Form.ErrorList errors={errors} />
              </>
            )}
          </Form.List>

          <Divider orientation="left" plain>Price and dates</Divider>
          <Row gutter={16}>
            <Col xs={12} md={6}><Form.Item name="subtotal" label="Fares total" rules={[{ required: true, message: 'Required' }]}><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} md={6}><Form.Item name="serviceFee" label="Service fee"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} md={4}><Form.Item name="currency" label="Currency" normalize={upper} rules={[{ required: true }, IATA]}><Input maxLength={3} /></Form.Item></Col>
            <Col xs={12} md={4}><Form.Item name="taxRate" label="Tax %"><InputNumber min={0} max={100} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item name="discount" label="Discount"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          {!!v?.discount && (
            <Form.Item name="discountReason" label="Discount reason" rules={[{ required: true, whitespace: true, message: 'Say why the discount was given' }]}><Input maxLength={500} /></Form.Item>
          )}
          <Row gutter={16}>
            <Col xs={24} md={6}><Form.Item name="saleDate" label="Sale date"><DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} disabledDate={(d) => d.isAfter(dayjs())} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="paymentDueDate" label="Payment due"><DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="pnr" label="PNR" normalize={upper} rules={[{ pattern: /^[A-Za-z0-9]{5,8}$/, message: '5–8 letters or digits' }]}><Input maxLength={8} /></Form.Item></Col>
            <Col xs={24} md={6}>
              <Form.Item label="Amount due (preview)">
                <b style={{ fontSize: 16 }}>{formatMoney(preview > 0 ? preview : 0, v?.currency)}</b>
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Notes"><Input.TextArea rows={2} maxLength={5000} /></Form.Item>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button onClick={() => navigate('/sales')}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={create.isPending}>Create sale</Button>
          </div>
        </Form>
      </Card>
    </>
  );
}
