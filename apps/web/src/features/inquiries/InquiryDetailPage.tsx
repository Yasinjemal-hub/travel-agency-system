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
  List,
  Modal,
  Row,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowRightLeft, CalendarClock, ChevronDown, Pencil, Plus, Send, ShoppingCart, UserCheck, UserPlus } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { DATE_PICKER_FORMAT, formatCalendarDate, formatDateTime, formatMoney } from '../../lib/format';
import { SALES_ROLES, can, isManagerial } from '../../lib/permissions';
import { CHANNEL_LABEL, INQUIRY_STATUS, TICKET_STATUS, isInquiryOpen, manualInquiryTargets, type InquiryStatus } from '../../lib/workflow';
import { HistoryTimeline, StaffPicker, StatusTag, Why, errorText, useStaff } from '../shared/common';
import {
  TRAVEL_CLASS_LABEL,
  TRIP_TYPE_LABEL,
  travellers,
  useAddInquiryNote,
  useAddOption,
  useAssignInquiry,
  useConvertInquiry,
  useInquiry,
  useInquiryHistory,
  useInquiryStatus,
  useOptionsPreview,
  useSendOptions,
  useUpdateInquiry,
  type InquiryDetail,
  type InquiryOption,
  type OptionPayload,
} from './api';

/** Statuses that need a short reason from the person changing them. */
const NEEDS_REASON: InquiryStatus[] = ['CANCELLED', 'CLOSED'];

export default function InquiryDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { data: inq, isPending, isError, error } = useInquiry(id);
  const [tab, setTab] = useState('options');
  const history = useInquiryHistory(id, tab === 'history');

  if (isPending) return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  if (isError || !inq) {
    const notFound = (error as { status?: number })?.status === 404;
    return <Alert type={notFound ? 'warning' : 'error'} showIcon message={notFound ? 'Inquiry not found' : 'Could not load this inquiry'} description={notFound ? 'It may not exist, or it is not visible to you.' : (error as Error)?.message} />;
  }

  const canUpdate = can(user?.role, 'INQUIRIES', 'UPDATE');
  const mine = inq.assignedTo === user?.id;
  // The API lets a sales agent work only an inquiry assigned to them; managers and administrators may work any.
  const canWork = canUpdate && (isManagerial(user?.role) || mine);
  const open = isInquiryOpen(inq.status);

  return (
    <>
      <PageHeader
        title={inq.reference}
        subtitle={`${inq.origin} → ${inq.destination} · ${inq.customer.fullName}`}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries', to: '/inquiries' }, { label: inq.reference }]}
        actions={<HeaderActions inq={inq} canWork={canWork} canUpdate={canUpdate} />}
      />

      <OwnershipNotice inq={inq} canUpdate={canUpdate} mine={mine} />

      {inq.sale && (
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 16 }}
          message={
            <span>
              Converted to sale <Link to={`/sales/${inq.sale.id}`}>{inq.sale.reference}</Link> · {formatMoney(inq.sale.amountDue, inq.sale.currency)} ·{' '}
              <StatusTag value={inq.sale.ticketStatus} table={TICKET_STATUS} />
            </span>
          }
        />
      )}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <Card className="modern-card" title="Trip request">
            <Descriptions column={1} size="small" styles={{ label: { width: 130, color: '#64748b' } }}>
              <Descriptions.Item label="Status"><StatusTag value={inq.status} table={INQUIRY_STATUS} /></Descriptions.Item>
              <Descriptions.Item label="Customer">
                <div>
                  <Link to={`/customers/${inq.customer.id}`}>{inq.customer.fullName}</Link>
                  <div style={{ color: '#64748b', fontSize: 13 }}>{inq.customer.phone}{inq.customer.email ? ` · ${inq.customer.email}` : ''}</div>
                </div>
              </Descriptions.Item>
              <Descriptions.Item label="Trip">{TRIP_TYPE_LABEL[inq.tripType]} · {inq.origin} → {inq.destination}</Descriptions.Item>
              <Descriptions.Item label="Dates">{formatCalendarDate(inq.travelDate)}{inq.returnDate ? ` – ${formatCalendarDate(inq.returnDate)}` : ''}</Descriptions.Item>
              <Descriptions.Item label="Travellers">{travellers(inq)}</Descriptions.Item>
              <Descriptions.Item label="Class">{inq.travelClass ? TRAVEL_CLASS_LABEL[inq.travelClass] : '—'}</Descriptions.Item>
              <Descriptions.Item label="Airline">{inq.preferredAirline ?? 'Any'}</Descriptions.Item>
              <Descriptions.Item label="Budget">{inq.budget ? formatMoney(inq.budget, inq.budgetCurrency) : '—'}</Descriptions.Item>
              <Descriptions.Item label="Received via">{CHANNEL_LABEL[inq.channel as keyof typeof CHANNEL_LABEL] ?? inq.channel}</Descriptions.Item>
              <Descriptions.Item label="Agent">{inq.agent?.name ?? <Typography.Text type="secondary">Unassigned</Typography.Text>}</Descriptions.Item>
              <Descriptions.Item label="Follow-up">
                {inq.nextFollowUpAt ? formatDateTime(inq.nextFollowUpAt) : '—'}
                {inq.isFollowUpDue && <Tag color="orange" style={{ marginLeft: 6 }}>Due</Tag>}
                {inq.isOverdue && <Tag color="red" style={{ marginLeft: 6 }}>Overdue</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Recorded">{formatDateTime(inq.createdAt)}{inq.creator ? ` by ${inq.creator.name}` : ''}</Descriptions.Item>
            </Descriptions>
            {inq.notes && (
              <>
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>Notes from the customer</Typography.Text>
                <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{inq.notes}</Typography.Paragraph>
              </>
            )}
          </Card>
        </Col>
        <Col xs={24} xl={15}>
          <Card className="modern-card" styles={{ body: { paddingTop: 4 } }}>
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                { key: 'options', label: `Price options (${inq.options.length})`, children: <OptionsTab inq={inq} canWork={canWork && open} /> },
                { key: 'notes', label: `Internal notes (${inq.internalNotes.length})`, children: <NotesTab inq={inq} canWork={canWork} /> },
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

function HeaderActions({ inq, canWork, canUpdate }: { inq: InquiryDetail; canWork: boolean; canUpdate: boolean }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const status = useInquiryStatus(inq.id);
  const [reasonFor, setReasonFor] = useState<InquiryStatus | null>(null);
  const [followUp, setFollowUp] = useState(false);
  const targets = canWork ? manualInquiryTargets(inq.status, user?.role) : [];
  const open = isInquiryOpen(inq.status);

  const change = async (to: InquiryStatus, reason?: string) => {
    try {
      await status.mutateAsync({ status: to, reason });
      message.success(`Status changed to ${INQUIRY_STATUS[to].label}`);
      setReasonFor(null);
    } catch (e) {
      message.error(errorText(e, 'Could not change the status.'));
    }
  };

  return (
    <>
      {canUpdate && open && <AssignButton inq={inq} />}
      {canWork && open && (
        <Button icon={<CalendarClock size={16} />} onClick={() => setFollowUp(true)}>Follow-up</Button>
      )}
      {canWork && open && (
        <Button icon={<Pencil size={16} />} onClick={() => navigate(`/inquiries/${inq.id}/edit`)}>Edit</Button>
      )}
      {targets.length > 0 && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: targets.map((s) => ({ key: s, label: INQUIRY_STATUS[s].label, danger: s === 'CANCELLED' })),
            onClick: ({ key }) => (NEEDS_REASON.includes(key as InquiryStatus) ? setReasonFor(key as InquiryStatus) : change(key as InquiryStatus)),
          }}
        >
          <Button type="primary" loading={status.isPending}>
            Change status <ChevronDown size={14} style={{ marginLeft: 4 }} />
          </Button>
        </Dropdown>
      )}
      <ReasonModal
        open={!!reasonFor}
        title={reasonFor ? `${INQUIRY_STATUS[reasonFor].label}: why?` : ''}
        loading={status.isPending}
        onCancel={() => setReasonFor(null)}
        onOk={(reason) => reasonFor && change(reasonFor, reason)}
      />
      <FollowUpModal inq={inq} open={followUp} onClose={() => setFollowUp(false)} />
    </>
  );
}

function AssignButton({ inq }: { inq: InquiryDetail }) {
  const { user } = useAuth();
  const assign = useAssignInquiry(inq.id);
  const { allowed: canPickStaff } = useStaff([]);
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<string | undefined>(inq.assignedTo ?? undefined);
  const isSalesRole = user?.role === 'SALES_AGENT' || user?.role === 'MANAGER';

  const run = async (to?: string) => {
    try {
      await assign.mutateAsync(to);
      message.success('Inquiry assigned');
      setPicking(false);
    } catch (e) {
      message.error(errorText(e, 'Could not assign the inquiry.'));
    }
  };

  if (canPickStaff) {
    return (
      <>
        <Button icon={<UserPlus size={16} />} onClick={() => setPicking(true)}>{inq.assignedTo ? 'Reassign' : 'Assign'}</Button>
        <Modal title="Assign inquiry" open={picking} onCancel={() => setPicking(false)} okText="Assign" okButtonProps={{ disabled: !choice, loading: assign.isPending }} onOk={() => run(choice)}>
          <p style={{ color: '#64748b' }}>Sales agents and managers can own inquiries.</p>
          <StaffPicker roles={SALES_ROLES} value={choice} onChange={setChoice} allowClear={false} />
        </Modal>
      </>
    );
  }
  // Sales agents can pick up an unassigned inquiry themselves.
  if (isSalesRole && !inq.assignedTo) {
    return <Button icon={<UserCheck size={16} />} loading={assign.isPending} onClick={() => run(undefined)}>Assign to me</Button>;
  }
  return null;
}

function OwnershipNotice({ inq, canUpdate, mine }: { inq: InquiryDetail; canUpdate: boolean; mine: boolean }) {
  const { user } = useAuth();
  if (user?.role !== 'SALES_AGENT' || !canUpdate || mine || !isInquiryOpen(inq.status)) return null;
  return (
    <Alert
      type="info"
      showIcon
      style={{ marginBottom: 16 }}
      message={inq.assignedTo ? `This inquiry belongs to ${inq.agent?.name ?? 'another agent'}. You can view it, but only they (or a manager) can work on it.` : 'This inquiry is unassigned. Assign it to yourself to work on it.'}
    />
  );
}

function ReasonModal({ open, title, loading, onCancel, onOk }: { open: boolean; title: string; loading: boolean; onCancel: () => void; onOk: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={title} open={open} onCancel={onCancel} okText="Confirm" okButtonProps={{ disabled: reason.trim().length < 3, loading }} onOk={() => onOk(reason.trim())} afterClose={() => setReason('')} destroyOnHidden>
      <Input.TextArea rows={3} maxLength={500} showCount value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the history)" autoFocus />
    </Modal>
  );
}

function FollowUpModal({ inq, open, onClose }: { inq: InquiryDetail; open: boolean; onClose: () => void }) {
  const update = useUpdateInquiry(inq.id);
  const [when, setWhen] = useState<Dayjs | null>(inq.nextFollowUpAt ? dayjs(inq.nextFollowUpAt) : null);
  const save = async (value: string | null) => {
    try {
      await update.mutateAsync({ nextFollowUpAt: value });
      message.success(value ? 'Follow-up scheduled' : 'Follow-up cleared');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not save the follow-up.'));
    }
  };
  return (
    <Modal
      title="Next follow-up"
      open={open}
      onCancel={onClose}
      footer={[
        inq.nextFollowUpAt && <Button key="clear" danger onClick={() => save(null)} loading={update.isPending}>Clear</Button>,
        <Button key="cancel" onClick={onClose}>Cancel</Button>,
        <Button key="ok" type="primary" disabled={!when} loading={update.isPending} onClick={() => when && save(when.toISOString())}>Save</Button>,
      ]}
    >
      <p style={{ color: '#64748b' }}>The assigned agent is reminded when the follow-up is due.</p>
      <DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} value={when} onChange={setWhen} style={{ width: '100%' }} disabledDate={(d) => d.isBefore(dayjs().startOf('day'))} />
    </Modal>
  );
}

// ───────────────────────── options ─────────────────────────

function OptionsTab({ inq, canWork }: { inq: InquiryDetail; canWork: boolean }) {
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);
  const [converting, setConverting] = useState<InquiryOption | null>(null);
  const { user } = useAuth();
  const canSend = can(user?.role, 'TELEGRAM_SEND', 'EXECUTE');
  const canConvert = canWork && inq.status === 'RESPONSE_SENT';
  const convertWhy = inq.status === 'PRICE_CONFIRMED' ? 'Send the options to the customer (status “Response sent”) before converting.' : undefined;

  const columns: ColumnsType<InquiryOption> = [
    {
      title: 'Flight',
      key: 'flight',
      render: (_, o) => (
        <div>
          <div style={{ fontWeight: 600 }}>{o.airline} {o.selected && <Tag color="green">Chosen</Tag>}</div>
          <div style={{ color: '#64748b', fontSize: 13 }}>{o.flightNumbers} · {o.travelClass} · {o.stops === 0 ? 'Direct' : `${o.stops} stop${o.stops > 1 ? 's' : ''}`}</div>
        </div>
      ),
    },
    {
      title: 'Departs / arrives',
      key: 'times',
      render: (_, o) => (
        <div style={{ fontSize: 13 }}>
          <div>{formatDateTime(o.departAt)}</div>
          <div style={{ color: '#64748b' }}>{formatDateTime(o.arriveAt)}</div>
        </div>
      ),
    },
    {
      title: 'Price',
      key: 'price',
      align: 'right',
      render: (_, o) => (
        <div>
          <div style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(o.totalPrice, o.currency)}</div>
          <div style={{ color: '#64748b', fontSize: 12 }}>adult {formatMoney(o.fareAdult)}</div>
        </div>
      ),
    },
    { title: 'Baggage', dataIndex: 'baggage', key: 'baggage', responsive: ['lg'], render: (v: string | null) => v ?? '—' },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, o) =>
        canWork && (
          <Why reason={!canConvert ? convertWhy : undefined}>
            <Button size="small" type={canConvert ? 'primary' : 'default'} disabled={!canConvert} icon={<ShoppingCart size={14} />} onClick={() => setConverting(o)}>
              Convert to sale
            </Button>
          </Why>
        ),
    },
  ];

  return (
    <>
      {canWork && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 12, flexWrap: 'wrap' }}>
          <Button icon={<Plus size={16} />} onClick={() => setAdding(true)}>Add price option</Button>
          {canSend && inq.options.length > 0 && (
            <Button icon={<Send size={16} />} onClick={() => setSending(true)}>Send options to customer</Button>
          )}
        </div>
      )}
      <Table<InquiryOption>
        rowKey="id"
        size="middle"
        columns={columns}
        dataSource={inq.options}
        pagination={false}
        scroll={{ x: 640 }}
        expandable={{
          rowExpandable: (o) => !!(o.conditions || o.fareChild || o.fareInfant || o.expiresAt),
          expandedRowRender: (o) => (
            <Descriptions size="small" column={2}>
              {Number(o.fareChild) > 0 && <Descriptions.Item label="Child fare">{formatMoney(o.fareChild, o.currency)}</Descriptions.Item>}
              {Number(o.fareInfant) > 0 && <Descriptions.Item label="Infant fare">{formatMoney(o.fareInfant, o.currency)}</Descriptions.Item>}
              {o.expiresAt && <Descriptions.Item label="Valid until">{formatDateTime(o.expiresAt)}</Descriptions.Item>}
              {o.conditions && <Descriptions.Item label="Conditions" span={2}>{o.conditions}</Descriptions.Item>}
            </Descriptions>
          ),
        }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={canWork ? 'No price options yet. Add the flights you found.' : 'No price options yet'} /> }}
      />
      <AddOptionModal inq={inq} open={adding} onClose={() => setAdding(false)} />
      {sending && <SendOptionsModal inq={inq} onClose={() => setSending(false)} />}
      {converting && <ConvertModal inq={inq} option={converting} onClose={() => setConverting(null)} />}
    </>
  );
}

interface OptionForm {
  airline: string;
  flightNumbers: string;
  depart: Dayjs;
  arrive: Dayjs;
  stops: number;
  travelClass: string;
  fareAdult: number;
  fareChild?: number;
  fareInfant?: number;
  currency: string;
  baggage?: string;
  conditions?: string;
  expiresAt?: Dayjs;
}

function AddOptionModal({ inq, open, onClose }: { inq: InquiryDetail; open: boolean; onClose: () => void }) {
  const [form] = Form.useForm<OptionForm>();
  const add = useAddOption(inq.id);
  const fares = Form.useWatch([], form);
  // A preview only: the API computes the stored total.
  const total = (fares?.fareAdult ?? 0) * inq.adults + (fares?.fareChild ?? 0) * inq.children + (fares?.fareInfant ?? 0) * inq.infants;

  const submit = async (v: OptionForm) => {
    const body: OptionPayload = {
      airline: v.airline.trim(),
      flightNumbers: v.flightNumbers.trim(),
      departAt: v.depart.toISOString(),
      arriveAt: v.arrive.toISOString(),
      stops: v.stops ?? 0,
      travelClass: v.travelClass.trim(),
      fareAdult: v.fareAdult,
      fareChild: v.fareChild ?? undefined,
      fareInfant: v.fareInfant ?? undefined,
      currency: v.currency?.toUpperCase(),
      baggage: v.baggage?.trim() || undefined,
      conditions: v.conditions?.trim() || undefined,
      expiresAt: v.expiresAt?.toISOString(),
    };
    try {
      await add.mutateAsync(body);
      message.success('Price option added');
      form.resetFields();
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not add the option.'));
    }
  };

  return (
    <Modal title="Add price option" open={open} onCancel={onClose} onOk={() => form.submit()} okText="Add option" confirmLoading={add.isPending} width={720} destroyOnHidden>
      <Form<OptionForm> form={form} layout="vertical" onFinish={submit} requiredMark="optional" initialValues={{ stops: 0, currency: 'ETB', travelClass: inq.travelClass ? TRAVEL_CLASS_LABEL[inq.travelClass] : 'Economy', airline: inq.preferredAirline ?? undefined }}>
        <Row gutter={12}>
          <Col xs={24} md={12}><Form.Item name="airline" label="Airline" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} placeholder="Ethiopian Airlines" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="flightNumbers" label="Flight numbers" rules={[{ required: true, whitespace: true }]}><Input maxLength={255} placeholder="ET 600, ET 601" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={24} md={12}><Form.Item name="depart" label="Departs (EAT)" rules={[{ required: true }]}><DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} md={12}>
            <Form.Item
              name="arrive"
              label="Arrives (EAT)"
              dependencies={['depart']}
              rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, v: Dayjs) => (v && getFieldValue('depart') && !v.isAfter(getFieldValue('depart')) ? Promise.reject(new Error('Must be after departure')) : Promise.resolve()) })]}
            >
              <DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col xs={12} md={6}><Form.Item name="stops" label="Stops"><InputNumber min={0} max={10} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={10}><Form.Item name="travelClass" label="Class" rules={[{ required: true, whitespace: true }]}><Input maxLength={50} /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item name="baggage" label="Baggage"><Input maxLength={255} placeholder="2 × 23 kg" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={12} md={6}><Form.Item name="fareAdult" label={`Adult fare (×${inq.adults})`} rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="fareChild" label={`Child fare (×${inq.children})`}><InputNumber min={0} precision={2} style={{ width: '100%' }} disabled={!inq.children} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="fareInfant" label={`Infant fare (×${inq.infants})`}><InputNumber min={0} precision={2} style={{ width: '100%' }} disabled={!inq.infants} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="currency" label="Currency" rules={[{ required: true, pattern: /^[A-Za-z]{3}$/, message: '3 letters' }]}><Input maxLength={3} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={24} md={12}><Form.Item name="expiresAt" label="Price valid until"><DatePicker showTime={{ format: 'HH:mm' }} format={`${DATE_PICKER_FORMAT} HH:mm`} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} md={12}>
            <Form.Item label="Estimated total">
              <Typography.Text strong style={{ fontSize: 16 }}>{formatMoney(total || 0, fares?.currency?.toUpperCase())}</Typography.Text>
              <div style={{ color: '#64748b', fontSize: 12 }}>The system calculates the exact total.</div>
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="conditions" label="Conditions"><Input.TextArea rows={2} maxLength={5000} placeholder="Change and refund rules" /></Form.Item>
      </Form>
    </Modal>
  );
}

function SendOptionsModal({ inq, onClose }: { inq: InquiryDetail; onClose: () => void }) {
  const preview = useOptionsPreview(inq.id, true);
  const send = useSendOptions(inq.id);
  const status = useInquiryStatus(inq.id);
  const p = preview.data;

  const viaTelegram = async () => {
    try {
      await send.mutateAsync();
      message.success('Options queued for the customer on Telegram');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not send the options.'));
    }
  };
  // When the options went out another way (phone, e-mail, in person), record that the customer has them.
  const markSent = async () => {
    try {
      await status.mutateAsync({ status: 'RESPONSE_SENT' });
      message.success('Marked as sent to the customer');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not update the status.'));
    }
  };

  return (
    <Modal
      title={`Options for ${inq.customer.fullName}`}
      open
      onCancel={onClose}
      width={640}
      footer={[
        <Button key="close" onClick={onClose}>Close</Button>,
        inq.status === 'PRICE_CONFIRMED' && (
          <Button key="mark" icon={<ArrowRightLeft size={14} />} loading={status.isPending} onClick={markSent}>I sent them another way</Button>
        ),
        <Button key="tg" type="primary" icon={<Send size={14} />} disabled={!p?.canSendViaTelegram} loading={send.isPending} onClick={viaTelegram}>Send on Telegram</Button>,
      ]}
    >
      {preview.isLoading ? (
        <Spin />
      ) : preview.isError ? (
        <Alert type="error" showIcon message={errorText(preview.error, 'Could not prepare the message.')} />
      ) : (
        <>
          {p && !p.canSendViaTelegram && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={p.message ?? 'The customer has no linked Telegram chat.'} />}
          <pre style={{ whiteSpace: 'pre-wrap', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, fontFamily: 'inherit', maxHeight: 360, overflow: 'auto' }}>{p?.renderedText}</pre>
        </>
      )}
    </Modal>
  );
}

function ConvertModal({ inq, option, onClose }: { inq: InquiryDetail; option: InquiryOption; onClose: () => void }) {
  const navigate = useNavigate();
  const convert = useConvertInquiry(inq.id);
  const [form] = Form.useForm<{ serviceFee?: number; paymentDueDate?: Dayjs }>();
  const submit = async (v: { serviceFee?: number; paymentDueDate?: Dayjs }) => {
    try {
      const r = await convert.mutateAsync({ optionId: option.id, serviceFee: v.serviceFee ?? undefined, paymentDueDate: v.paymentDueDate?.format('YYYY-MM-DD') });
      message.success(`Sale ${r.sale.reference} created`);
      navigate(`/sales/${r.sale.id}`);
    } catch (e) {
      message.error(errorText(e, 'Could not convert the inquiry.'));
    }
  };
  return (
    <Modal title="Convert to sale" open onCancel={onClose} onOk={() => form.submit()} okText="Create sale" confirmLoading={convert.isPending} destroyOnHidden>
      <p>
        <b>{option.airline}</b> · {option.flightNumbers} · {formatMoney(option.totalPrice, option.currency)}
      </p>
      <p style={{ color: '#64748b' }}>The customer becomes the first passenger; add the others on the sale. This cannot be undone.</p>
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item name="serviceFee" label={`Service fee (${option.currency})`}>
          <InputNumber min={0} precision={2} style={{ width: '100%' }} placeholder="0.00" />
        </Form.Item>
        <Form.Item name="paymentDueDate" label="Payment due" extra="Reminders go out 1, 4 and 7 days after this date while money is owed.">
          <DatePicker format={DATE_PICKER_FORMAT} style={{ width: '100%' }} disabledDate={(d) => d.isBefore(dayjs().startOf('day'))} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// ───────────────────────── notes ─────────────────────────

function NotesTab({ inq, canWork }: { inq: InquiryDetail; canWork: boolean }) {
  const add = useAddInquiryNote(inq.id);
  const [body, setBody] = useState('');
  const save = async () => {
    try {
      await add.mutateAsync(body.trim());
      setBody('');
      message.success('Note added');
    } catch (e) {
      message.error(errorText(e, 'Could not add the note.'));
    }
  };
  const notes = [...inq.internalNotes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      {canWork && (
        <div style={{ marginBottom: 16 }}>
          <Input.TextArea rows={3} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Calls, decisions, anything colleagues should know. Customers never see these notes." />
          <div style={{ textAlign: 'right', marginTop: 8 }}>
            <Button type="primary" disabled={!body.trim()} loading={add.isPending} onClick={save}>Add note</Button>
          </div>
        </div>
      )}
      <List
        dataSource={notes}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No notes yet" /> }}
        renderItem={(n) => (
          <List.Item>
            <List.Item.Meta
              title={<span style={{ fontWeight: 500 }}>{n.author?.name ?? 'Unknown'} <span style={{ color: '#94a3b8', fontWeight: 400, fontSize: 13 }}>· {formatDateTime(n.createdAt)}</span></span>}
              description={<span style={{ whiteSpace: 'pre-wrap', color: '#334155' }}>{n.body}</span>}
            />
          </List.Item>
        )}
      />
    </>
  );
}
