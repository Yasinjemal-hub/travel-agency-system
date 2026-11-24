import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { Ban, Check, ChevronDown, CreditCard, Pencil, Plus, Undo2, UserPlus, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { ApiError } from '../../lib/api';
import { DATE_PICKER_FORMAT, formatCalendarDate, formatDateTime, formatMoney } from '../../lib/format';
import { SALES_ROLES, can, isManagerial } from '../../lib/permissions';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  PAYMENT_STATUS,
  TICKET_STATUS,
  isSaleClosed,
  saleStatusChoices,
  type PaymentMethod,
  type TicketStatus,
} from '../../lib/workflow';
import { HistoryTimeline, StaffPicker, StatusTag, errorText } from '../shared/common';
import {
  GENDER_LABEL,
  PASSENGER_TYPE_LABEL,
  PAYMENT_STATE_LABEL,
  useAddPassenger,
  usePaymentStatus,
  useRecordPayment,
  useRefund,
  useSale,
  useSaleHistory,
  useSalePayments,
  useSaleStatus,
  useUpdatePassenger,
  useUpdateSale,
  type Gender,
  type Passenger,
  type PassengerInput,
  type PassengerType,
  type Payment,
  type SaleDetail,
  type Segment,
} from './api';

export default function SaleDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { data: sale, isPending, isError, error } = useSale(id);
  const payments = useSalePayments(id);
  const [tab, setTab] = useState('payments');
  const history = useSaleHistory(id, tab === 'history');

  if (isPending) return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  if (isError || !sale) {
    const notFound = (error as { status?: number })?.status === 404;
    return <Alert type={notFound ? 'warning' : 'error'} showIcon message={notFound ? 'Sale not found' : 'Could not load this sale'} description={notFound ? 'It may not exist, or it is not visible to you.' : (error as Error)?.message} />;
  }

  const canUpdate = can(user?.role, 'SALES', 'UPDATE') && sale.isEditable;
  const b = payments.data?.balance;
  const state = b ? PAYMENT_STATE_LABEL[b.paymentStatus] : undefined;

  return (
    <>
      <PageHeader
        title={sale.reference}
        subtitle={`${sale.customer.fullName} · ${formatMoney(sale.amountDue, sale.currency)}`}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales', to: '/sales' }, { label: sale.reference }]}
        actions={<SaleActions sale={sale} canUpdate={can(user?.role, 'SALES', 'UPDATE')} />}
      />
      {sale.ticketStatus === 'CANCELLED' && (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`Cancelled ${formatDateTime(sale.cancelledAt)}`} description={sale.cancellationReason ?? undefined} />
      )}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <Card className="modern-card" title="Booking" style={{ marginBottom: 16 }}>
            <Descriptions column={1} size="small" styles={{ label: { width: 130, color: '#64748b' } }}>
              <Descriptions.Item label="Status"><StatusTag value={sale.ticketStatus} table={TICKET_STATUS} /></Descriptions.Item>
              <Descriptions.Item label="Customer">
                <div>
                  <Link to={`/customers/${sale.customer.id}`}>{sale.customer.fullName}</Link>
                  <div style={{ color: '#64748b', fontSize: 13 }}>{sale.customer.phone}{sale.customer.email ? ` · ${sale.customer.email}` : ''}</div>
                </div>
              </Descriptions.Item>
              <Descriptions.Item label="Sales agent">{sale.salesAgent?.name ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="From inquiry">{sale.inquiry ? <Link to={`/inquiries/${sale.inquiry.id}`}>{sale.inquiry.reference}</Link> : 'Direct sale'}</Descriptions.Item>
              <Descriptions.Item label="Sale date">{formatCalendarDate(sale.saleDate)}</Descriptions.Item>
              <Descriptions.Item label="PNR">{sale.pnr ?? <Typography.Text type="secondary">Not set</Typography.Text>}</Descriptions.Item>
              <Descriptions.Item label="Payment due">{sale.paymentDueDate ? formatCalendarDate(sale.paymentDueDate) : '—'}</Descriptions.Item>
              {sale.issuedAt && <Descriptions.Item label="Issued">{formatDateTime(sale.issuedAt)}</Descriptions.Item>}
            </Descriptions>
            {sale.notes && <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 8, color: '#334155' }}>{sale.notes}</Typography.Paragraph>}
          </Card>
          <Card className="modern-card" title="Price">
            <Descriptions column={1} size="small" styles={{ label: { width: 130, color: '#64748b' }, content: { justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' } }}>
              <Descriptions.Item label="Fares">{formatMoney(sale.subtotal, sale.currency)}</Descriptions.Item>
              <Descriptions.Item label="Service fee">{formatMoney(sale.serviceFee, sale.currency)}</Descriptions.Item>
              {Number(sale.discount) > 0 && <Descriptions.Item label="Discount">− {formatMoney(sale.discount, sale.currency)}{sale.discountReason ? ` (${sale.discountReason})` : ''}</Descriptions.Item>}
              {Number(sale.taxAmount) > 0 && <Descriptions.Item label={`Tax ${sale.taxRate}%`}>{formatMoney(sale.taxAmount, sale.currency)}</Descriptions.Item>}
              <Descriptions.Item label={<b>Amount due</b>}><b>{formatMoney(sale.amountDue, sale.currency)}</b></Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col xs={24} xl={15}>
          {b && (
            <Card className="modern-card" style={{ marginBottom: 16 }}>
              <Row gutter={16}>
                <Col xs={12} md={6}><Statistic title="Paid (confirmed)" value={formatMoney(b.netPaid)} suffix={b.currency} valueStyle={{ fontSize: 20 }} /></Col>
                <Col xs={12} md={6}><Statistic title="Awaiting confirmation" value={formatMoney(b.pending)} suffix={b.currency} valueStyle={{ fontSize: 20, color: Number(b.pending) > 0 ? '#b45309' : undefined }} /></Col>
                <Col xs={12} md={6}><Statistic title="Outstanding" value={formatMoney(b.outstanding)} suffix={b.currency} valueStyle={{ fontSize: 20, color: Number(b.outstanding) > 0 ? '#dc2626' : '#16a34a' }} /></Col>
                <Col xs={12} md={6} style={{ display: 'flex', alignItems: 'center' }}>{state && <Tag color={state.color} style={{ fontSize: 14, padding: '4px 10px' }}>{state.label}</Tag>}</Col>
              </Row>
            </Card>
          )}
          <Card className="modern-card" styles={{ body: { paddingTop: 4 } }}>
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                { key: 'payments', label: `Payments (${payments.data?.data.length ?? '…'})`, children: <PaymentsTab sale={sale} data={payments.data} loading={payments.isLoading} /> },
                { key: 'flights', label: `Flights (${sale.segments.length})`, children: <FlightsTab segments={sale.segments} /> },
                { key: 'passengers', label: `Passengers (${sale.passengers.length})`, children: <PassengersTab sale={sale} canUpdate={canUpdate} /> },
                { key: 'history', label: 'History', children: <HistoryTimeline entries={history.data?.data} loading={history.isLoading} /> },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}

// ───────────────────────── header actions ─────────────────────────

function SaleActions({ sale, canUpdate }: { sale: SaleDetail; canUpdate: boolean }) {
  const { user } = useAuth();
  const status = useSaleStatus(sale.id);
  const [editing, setEditing] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const choices = canUpdate ? saleStatusChoices(sale.ticketStatus) : [];

  const change = async (to: TicketStatus, reason?: string) => {
    try {
      await status.mutateAsync({ status: to, version: sale.version, reason });
      message.success(`Status changed to ${TICKET_STATUS[to].label}`);
      setCancelling(false);
    } catch (e) {
      message.error(staleAware(e, 'Could not change the status.'));
    }
  };

  return (
    <>
      {canUpdate && isManagerial(user?.role) && !isSaleClosed(sale.ticketStatus) && (
        <Button icon={<UserPlus size={16} />} onClick={() => setReassigning(true)}>Reassign</Button>
      )}
      {canUpdate && <Button icon={<Pencil size={16} />} onClick={() => setEditing(true)}>Edit</Button>}
      {choices.length > 0 && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: choices.map((c) => ({
              key: c.status,
              disabled: !!c.disabledReason,
              danger: c.status === 'CANCELLED',
              label: c.disabledReason ? <Tooltip title={c.disabledReason} placement="left"><span>{TICKET_STATUS[c.status].label} (automatic)</span></Tooltip> : TICKET_STATUS[c.status].label,
            })),
            onClick: ({ key }) => (key === 'CANCELLED' ? setCancelling(true) : change(key as TicketStatus)),
          }}
        >
          <Button type="primary" loading={status.isPending}>Change status <ChevronDown size={14} style={{ marginLeft: 4 }} /></Button>
        </Dropdown>
      )}
      {editing && <EditSaleModal sale={sale} onClose={() => setEditing(false)} />}
      {reassigning && <ReassignModal sale={sale} onClose={() => setReassigning(false)} />}
      <ReasonModal open={cancelling} title={`Cancel ${sale.reference}?`} okText="Cancel sale" danger loading={status.isPending} onCancel={() => setCancelling(false)} onOk={(r) => change('CANCELLED', r)} />
    </>
  );
}

/** Two people editing the same sale: the API refuses the second save (STALE_VERSION); say so plainly. */
const staleAware = (e: unknown, fallback: string) =>
  e instanceof ApiError && e.code === 'STALE_VERSION' ? 'Someone else changed this sale meanwhile. The page has been refreshed; please try again.' : errorText(e, fallback);

function EditSaleModal({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const [form] = Form.useForm<{ pnr?: string; paymentDueDate?: Dayjs | null; notes?: string; serviceFee?: number; discount?: number; discountReason?: string }>();
  const update = useUpdateSale(sale.id);
  const discount = Form.useWatch('discount', form);
  const submit = async (v: { pnr?: string; paymentDueDate?: Dayjs | null; notes?: string; serviceFee?: number; discount?: number; discountReason?: string }) => {
    const body: Parameters<typeof update.mutateAsync>[0] = { version: sale.version };
    const pnr = v.pnr?.trim().toUpperCase() || null;
    if (pnr !== sale.pnr) body.pnr = pnr;
    const due = v.paymentDueDate ? v.paymentDueDate.format('YYYY-MM-DD') : null;
    if (due !== (sale.paymentDueDate?.slice(0, 10) ?? null)) body.paymentDueDate = due;
    const notes = v.notes?.trim() || null;
    if (notes !== sale.notes) body.notes = notes;
    if (v.serviceFee !== undefined && v.serviceFee !== Number(sale.serviceFee)) body.serviceFee = v.serviceFee ?? 0;
    if (v.discount !== undefined && v.discount !== Number(sale.discount)) {
      body.discount = v.discount ?? 0;
      if (v.discount) body.discountReason = v.discountReason?.trim();
    }
    if (Object.keys(body).length === 1) return onClose();
    try {
      await update.mutateAsync(body);
      message.success('Sale updated');
      onClose();
    } catch (e) {
      message.error(staleAware(e, 'Could not save the sale.'));
    }
  };
  return (
    <Modal title={`Edit ${sale.reference}`} open onCancel={onClose} onOk={() => form.submit()} okText="Save" confirmLoading={update.isPending} destroyOnHidden>
      <Form
        form={form}
        layout="vertical"
        onFinish={submit}
        initialValues={{
          pnr: sale.pnr ?? undefined,
          paymentDueDate: sale.paymentDueDate ? dayjs(sale.paymentDueDate.slice(0, 10)) : null,
          notes: sale.notes ?? undefined,
          serviceFee: Number(sale.serviceFee),
          discount: Number(sale.discount),
          discountReason: sale.discountReason ?? undefined,
        }}
      >
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="pnr" label="PNR" normalize={(v: string) => v?.toUpperCase()} rules={[{ pattern: /^[A-Za-z0-9]{5,8}$/, message: '5–8 letters or digits' }]}>
              <Input maxLength={8} placeholder="Airline booking code" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="paymentDueDate" label="Payment due">
              <DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="serviceFee" label={`Service fee (${sale.currency})`} extra="Locked once payments are recorded.">
              <InputNumber min={0} precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="discount" label={`Discount (${sale.currency})`}>
              <InputNumber min={0} precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        {!!discount && (
          <Form.Item name="discountReason" label="Discount reason" rules={[{ required: true, whitespace: true, message: 'Say why the discount was given' }]}>
            <Input maxLength={500} />
          </Form.Item>
        )}
        <Form.Item name="notes" label="Notes">
          <Input.TextArea rows={3} maxLength={5000} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ReassignModal({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const update = useUpdateSale(sale.id);
  const [to, setTo] = useState<string | undefined>(sale.salesAgentId ?? undefined);
  const run = async () => {
    try {
      await update.mutateAsync({ version: sale.version, salesAgentId: to });
      message.success('Sale reassigned');
      onClose();
    } catch (e) {
      message.error(staleAware(e, 'Could not reassign the sale.'));
    }
  };
  return (
    <Modal title="Reassign sale" open onCancel={onClose} onOk={run} okText="Reassign" okButtonProps={{ disabled: !to || to === sale.salesAgentId }} confirmLoading={update.isPending}>
      <p style={{ color: '#64748b' }}>Sales agents and managers can own sales.</p>
      <StaffPicker roles={SALES_ROLES} value={to} onChange={setTo} allowClear={false} />
    </Modal>
  );
}

function ReasonModal({ open, title, okText, danger, loading, onCancel, onOk }: { open: boolean; title: string; okText: string; danger?: boolean; loading: boolean; onCancel: () => void; onOk: (r: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={title} open={open} onCancel={onCancel} okText={okText} okButtonProps={{ danger, disabled: reason.trim().length < 3, loading }} onOk={() => onOk(reason.trim())} afterClose={() => setReason('')} destroyOnHidden>
      <Input.TextArea rows={3} maxLength={500} showCount autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the history)" />
    </Modal>
  );
}

// ───────────────────────── flights ─────────────────────────

function FlightsTab({ segments }: { segments: Segment[] }) {
  const columns: ColumnsType<Segment> = [
    { title: '#', dataIndex: 'sequence', key: 'sequence', width: 48 },
    { title: 'Flight', key: 'flight', render: (_, s) => <span><b>{s.flightNo}</b> · {s.airline}</span> },
    { title: 'Route', key: 'route', render: (_, s) => `${s.origin} → ${s.destination}` },
    { title: 'Departs', key: 'departAt', render: (_, s) => formatDateTime(s.departAt) },
    { title: 'Arrives', key: 'arriveAt', responsive: ['md'], render: (_, s) => formatDateTime(s.arriveAt) },
    { title: 'Class', dataIndex: 'travelClass', key: 'travelClass', responsive: ['lg'] },
  ];
  return <Table<Segment> rowKey="id" size="middle" columns={columns} dataSource={[...segments].sort((a, b) => a.sequence - b.sequence)} pagination={false} scroll={{ x: 560 }} />;
}

// ───────────────────────── passengers ─────────────────────────

interface PassengerForm {
  firstName: string;
  middleName?: string;
  lastName: string;
  passengerType: PassengerType;
  dateOfBirth?: Dayjs | null;
  gender?: Gender;
  nationality?: string;
  passportNumber?: string;
  passportExpiryDate?: Dayjs | null;
}

function PassengersTab({ sale, canUpdate }: { sale: SaleDetail; canUpdate: boolean }) {
  const [editing, setEditing] = useState<Passenger | 'new' | null>(null);
  const columns: ColumnsType<Passenger> = [
    { title: 'Name', key: 'name', render: (_, p) => <b>{p.fullName}</b> },
    { title: 'Type', key: 'type', render: (_, p) => PASSENGER_TYPE_LABEL[p.passengerType] },
    { title: 'Date of birth', key: 'dob', responsive: ['md'], render: (_, p) => formatCalendarDate(p.dateOfBirth) },
    { title: 'Passport', key: 'passport', responsive: ['md'], render: (_, p) => (p.hasPassport ? p.passportNumber ?? 'On file' : <Typography.Text type="secondary">Missing</Typography.Text>) },
    { title: 'Ticket', key: 'ticket', responsive: ['lg'], render: (_, p) => p.ticketNumber ?? '—' },
    { title: '', key: 'edit', align: 'right', render: (_, p) => canUpdate && <Button size="small" type="text" icon={<Pencil size={14} />} aria-label={`Edit ${p.fullName}`} onClick={() => setEditing(p)} /> },
  ];
  return (
    <>
      {canUpdate && (
        <div style={{ textAlign: 'right', marginBottom: 12 }}>
          <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>Add passenger</Button>
        </div>
      )}
      <Table<Passenger> rowKey="id" size="middle" columns={columns} dataSource={sale.passengers} pagination={false} scroll={{ x: 560 }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No passengers yet" /> }} />
      {editing && <PassengerModal sale={sale} passenger={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function PassengerModal({ sale, passenger, onClose }: { sale: SaleDetail; passenger: Passenger | null; onClose: () => void }) {
  const [form] = Form.useForm<PassengerForm>();
  const add = useAddPassenger(sale.id);
  const update = useUpdatePassenger();
  const cal = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null);

  const save = async (v: PassengerForm, confirmDuplicate = false) => {
    const body: PassengerInput = {
      firstName: v.firstName.trim(),
      middleName: v.middleName?.trim() || null,
      lastName: v.lastName.trim(),
      passengerType: v.passengerType,
      dateOfBirth: cal(v.dateOfBirth),
      gender: v.gender ?? null,
      nationality: v.nationality?.trim().toUpperCase() || null,
      passportExpiryDate: cal(v.passportExpiryDate),
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
    };
    // The passport number is only sent when typed: the stored one is masked and must not be overwritten with the mask.
    if (v.passportNumber?.trim()) body.passportNumber = v.passportNumber.trim().toUpperCase();
    if (!passenger) {
      for (const k of Object.keys(body) as (keyof PassengerInput)[]) if (body[k] === null) delete body[k];
    }
    try {
      if (passenger) await update.mutateAsync({ id: passenger.id, version: passenger.version, ...body });
      else await add.mutateAsync(body);
      message.success(passenger ? 'Passenger updated' : 'Passenger added');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_PASSENGER' && !confirmDuplicate) {
        Modal.confirm({
          title: 'Possible duplicate passenger',
          content: `${e.message} Is this a different person?`,
          okText: 'Yes, a different person',
          onOk: () => save(v, true),
        });
        return;
      }
      message.error(errorText(e, 'Could not save the passenger.'));
    }
  };

  return (
    <Modal title={passenger ? `Edit ${passenger.fullName}` : 'Add passenger'} open onCancel={onClose} onOk={() => form.submit()} okText="Save" confirmLoading={add.isPending || update.isPending} width={640} destroyOnHidden>
      <Form<PassengerForm>
        form={form}
        layout="vertical"
        requiredMark="optional"
        onFinish={(v) => save(v)}
        initialValues={
          passenger
            ? {
                firstName: passenger.firstName,
                middleName: passenger.middleName ?? undefined,
                lastName: passenger.lastName,
                passengerType: passenger.passengerType,
                dateOfBirth: passenger.dateOfBirth ? dayjs(passenger.dateOfBirth.slice(0, 10)) : null,
                gender: passenger.gender ?? undefined,
                nationality: passenger.nationality ?? undefined,
                passportExpiryDate: passenger.passportExpiryDate ? dayjs(passenger.passportExpiryDate.slice(0, 10)) : null,
              }
            : { passengerType: 'adult' }
        }
      >
        <Row gutter={12}>
          <Col xs={24} md={8}><Form.Item name="firstName" label="First name" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item name="middleName" label="Middle name"><Input maxLength={100} /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item name="lastName" label="Last name" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={12} md={8}><Form.Item name="passengerType" label="Type" rules={[{ required: true }]}><Select options={(Object.keys(PASSENGER_TYPE_LABEL) as PassengerType[]).map((t) => ({ value: t, label: PASSENGER_TYPE_LABEL[t] }))} /></Form.Item></Col>
          <Col xs={12} md={8}><Form.Item name="dateOfBirth" label="Date of birth"><DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} disabledDate={(d) => d.isAfter(dayjs())} /></Form.Item></Col>
          <Col xs={12} md={8}><Form.Item name="gender" label="Gender"><Select allowClear options={(Object.keys(GENDER_LABEL) as Gender[]).map((g) => ({ value: g, label: GENDER_LABEL[g] }))} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={12} md={6}><Form.Item name="nationality" label="Nationality" normalize={(v: string) => v?.toUpperCase()} rules={[{ pattern: /^[A-Za-z]{3}$/, message: '3 letters, e.g. ETH' }]}><Input maxLength={3} placeholder="ETH" /></Form.Item></Col>
          <Col xs={12} md={10}>
            <Form.Item name="passportNumber" label="Passport number" extra={passenger?.hasPassport ? 'Leave empty to keep the stored number.' : undefined} normalize={(v: string) => v?.toUpperCase()} rules={[{ pattern: /^[A-Za-z0-9]{5,20}$/, message: '5–20 letters or digits' }]}>
              <Input maxLength={20} placeholder={passenger?.hasPassport ? passenger.passportNumber ?? '••••••' : undefined} />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}><Form.Item name="passportExpiryDate" label="Passport expiry"><DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

// ───────────────────────── payments ─────────────────────────

function PaymentsTab({ sale, data, loading }: { sale: SaleDetail; data?: { data: Payment[] }; loading: boolean }) {
  const { user } = useAuth();
  const canRecord = can(user?.role, 'PAYMENTS', 'CREATE') && !isSaleClosed(sale.ticketStatus);
  const canManage = can(user?.role, 'PAYMENTS', 'UPDATE');
  const setStatus = usePaymentStatus();
  const [recording, setRecording] = useState(false);
  const [refunding, setRefunding] = useState<Payment | null>(null);
  const [rejecting, setRejecting] = useState<{ p: Payment; to: 'FAILED' | 'CANCELLED' } | null>(null);

  const decide = async (p: Payment, to: 'CONFIRMED' | 'FAILED' | 'CANCELLED', reason?: string) => {
    try {
      await setStatus.mutateAsync({ id: p.id, status: to, reason });
      message.success(to === 'CONFIRMED' ? `${p.paymentReference} confirmed` : `${p.paymentReference} marked ${PAYMENT_STATUS[to].label.toLowerCase()}`);
      setRejecting(null);
    } catch (e) {
      message.error(errorText(e, 'Could not update the payment.'));
    }
  };

  const columns: ColumnsType<Payment> = [
    {
      title: 'Payment',
      key: 'ref',
      render: (_, p) => (
        <div>
          <b>{p.paymentReference}</b> {p.isRefund && <Tag color="magenta">Refund</Tag>}
          <div style={{ color: '#64748b', fontSize: 13 }}>{formatDateTime(p.paidAt)}</div>
        </div>
      ),
    },
    {
      title: 'Amount',
      key: 'amount',
      align: 'right',
      render: (_, p) => <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: p.isRefund ? '#be185d' : undefined }}>{p.isRefund ? '− ' : ''}{formatMoney(p.amount, p.currency)}</span>,
    },
    {
      title: 'Method',
      key: 'method',
      responsive: ['md'],
      render: (_, p) => (
        <div style={{ fontSize: 13 }}>
          {PAYMENT_METHOD_LABEL[p.method] ?? p.method}{p.channel ? ` · ${p.channel}` : ''}
          {p.transactionReference && <div style={{ color: '#64748b' }}>{p.transactionReference}</div>}
        </div>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, p) => (
        <div>
          <StatusTag value={p.status} table={PAYMENT_STATUS} />
          <div style={{ color: '#64748b', fontSize: 12, marginTop: 2 }}>
            {p.confirmedBy ? `by ${p.confirmedBy.name}` : p.receivedBy ? `recorded by ${p.receivedBy.name}` : ''}
          </div>
          {p.reason && <div style={{ color: '#64748b', fontSize: 12 }}>{p.reason}</div>}
        </div>
      ),
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, p) => {
        if (!canManage) return null;
        if (p.status === 'PENDING')
          return (
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <Button size="small" type="primary" icon={<Check size={14} />} loading={setStatus.isPending} onClick={() => decide(p, 'CONFIRMED')}>Confirm</Button>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'FAILED', label: 'Mark as failed (money not received)', icon: <X size={14} /> },
                    { key: 'CANCELLED', label: 'Cancel (recorded by mistake)', icon: <Ban size={14} /> },
                  ],
                  onClick: ({ key }) => setRejecting({ p, to: key as 'FAILED' | 'CANCELLED' }),
                }}
              >
                <Button size="small" aria-label="More actions"><ChevronDown size={14} /></Button>
              </Dropdown>
            </span>
          );
        if (p.status === 'CONFIRMED' && !p.isRefund) return <Button size="small" icon={<Undo2 size={14} />} onClick={() => setRefunding(p)}>Refund</Button>;
        return null;
      },
    },
  ];

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          {canManage ? 'Payments count towards the balance once you confirm them.' : 'Recorded payments count once finance confirms them.'}
        </Typography.Text>
        {canRecord && <Button type="primary" icon={<CreditCard size={16} />} onClick={() => setRecording(true)}>Record payment</Button>}
      </div>
      <Table<Payment>
        rowKey="id"
        size="middle"
        columns={columns}
        dataSource={data?.data}
        loading={loading}
        pagination={false}
        scroll={{ x: 640 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No payments yet" /> }}
      />
      {recording && <RecordPaymentModal sale={sale} onClose={() => setRecording(false)} />}
      {refunding && <RefundModal payment={refunding} onClose={() => setRefunding(null)} />}
      <ReasonModal
        open={!!rejecting}
        title={rejecting ? `${rejecting.to === 'FAILED' ? 'Mark as failed' : 'Cancel'}: ${rejecting.p.paymentReference}` : ''}
        okText={rejecting?.to === 'FAILED' ? 'Mark failed' : 'Cancel payment'}
        danger
        loading={setStatus.isPending}
        onCancel={() => setRejecting(null)}
        onOk={(r) => rejecting && decide(rejecting.p, rejecting.to, r)}
      />
    </>
  );
}

function RecordPaymentModal({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const [form] = Form.useForm<{ amount: number; method: PaymentMethod; channel?: string; transactionReference?: string; paidAt?: Dayjs; note?: string }>();
  const record = useRecordPayment(sale.id);
  const submit = async (v: { amount: number; method: PaymentMethod; channel?: string; transactionReference?: string; paidAt?: Dayjs; note?: string }) => {
    try {
      await record.mutateAsync({
        amount: v.amount,
        method: v.method,
        currency: sale.currency,
        channel: v.channel?.trim() || undefined,
        transactionReference: v.transactionReference?.trim() || undefined,
        paidAt: v.paidAt?.toISOString(),
        note: v.note?.trim() || undefined,
      });
      message.success('Payment recorded. It counts once finance confirms it.');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not record the payment.'));
    }
  };
  return (
    <Modal title={`Record payment for ${sale.reference}`} open onCancel={onClose} onOk={() => form.submit()} okText="Record payment" confirmLoading={record.isPending} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={submit} requiredMark="optional" initialValues={{ method: 'MOBILE_MONEY' }}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="amount" label={`Amount (${sale.currency})`} rules={[{ required: true, message: 'Required' }]}><InputNumber min={0.01} precision={2} style={{ width: '100%' }} autoFocus /></Form.Item></Col>
          <Col span={12}><Form.Item name="method" label="Method" rules={[{ required: true }]}><Select options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="channel" label="Channel"><Input maxLength={100} placeholder="Telebirr, CBE, …" /></Form.Item></Col>
          <Col span={12}><Form.Item name="transactionReference" label="Transaction reference" rules={[{ min: 3, message: 'At least 3 characters' }]}><Input maxLength={100} /></Form.Item></Col>
        </Row>
        <Form.Item name="paidAt" label="Paid at" extra="Leave empty for now."><DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} disabledDate={(d) => d.isAfter(dayjs())} /></Form.Item>
        <Form.Item name="note" label="Note"><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}

function RefundModal({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const [form] = Form.useForm<{ amount: number; reason: string; method?: PaymentMethod; transactionReference?: string }>();
  const refund = useRefund();
  const submit = async (v: { amount: number; reason: string; method?: PaymentMethod; transactionReference?: string }) => {
    try {
      await refund.mutateAsync({ id: payment.id, amount: v.amount, reason: v.reason.trim(), method: v.method, transactionReference: v.transactionReference?.trim() || undefined });
      message.success('Refund recorded');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not record the refund.'));
    }
  };
  return (
    <Modal title={`Refund ${payment.paymentReference}`} open onCancel={onClose} onOk={() => form.submit()} okText="Record refund" okButtonProps={{ danger: true }} confirmLoading={refund.isPending} destroyOnHidden>
      <p style={{ color: '#64748b' }}>Original payment: {formatMoney(payment.amount, payment.currency)} by {PAYMENT_METHOD_LABEL[payment.method]}.</p>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ amount: Number(payment.amount), method: payment.method }}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="amount" label={`Amount (${payment.currency})`} rules={[{ required: true }]}><InputNumber min={0.01} max={Number(payment.amount)} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="method" label="Paid back by"><Select options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))} /></Form.Item></Col>
        </Row>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'At least 3 characters' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        <Form.Item name="transactionReference" label="Transaction reference"><Input maxLength={100} /></Form.Item>
      </Form>
    </Modal>
  );
}
