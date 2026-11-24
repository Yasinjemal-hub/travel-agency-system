import { useState } from 'react';
import { Alert, Button, Card, Col, Descriptions, Dropdown, Empty, Form, Input, Modal, Row, Segmented, Select, Spin, Tabs, Tag, Typography, message } from 'antd';
import { ChevronDown, Lock, MessageSquare, Pencil, Send, UserCheck, UserPlus } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { formatDateTime } from '../../lib/format';
import { SUPPORT_ASSIGNEE_ROLES, can } from '../../lib/permissions';
import { CASE_OWNER_REQUIRED, CASE_PRIORITY, CASE_STATUS, CHANNEL_LABEL, caseStatusTargets, isCaseFinished, type CasePriority, type CaseStatus } from '../../lib/workflow';
import { HistoryTimeline, StaffPicker, StatusTag, errorText, useStaff } from '../shared/common';
import { minutesLabel, useAddCaseNote, useAssignCase, useCase, useCaseHistory, useCaseStatus, useCategories, useCustomerSales, useUpdateCase, type CaseComment, type CaseDetail } from './api';

export default function SupportDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { data: c, isPending, isError, error } = useCase(id);
  const [tab, setTab] = useState('conversation');
  const history = useCaseHistory(id, tab === 'history');

  if (isPending) return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  if (isError || !c) {
    const notFound = (error as { status?: number })?.status === 404;
    return <Alert type={notFound ? 'warning' : 'error'} showIcon message={notFound ? 'Support case not found' : 'Could not load this case'} description={notFound ? 'It may not exist, or it is not visible to you.' : (error as Error)?.message} />;
  }
  const canWork = can(user?.role, 'SUPPORT', 'UPDATE');

  return (
    <>
      <PageHeader
        title={c.caseNumber}
        subtitle={c.subject}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases', to: '/support' }, { label: c.caseNumber }]}
        actions={canWork ? <CaseActions c={c} /> : undefined}
      />
      {!canWork && <Alert type="info" showIcon style={{ marginBottom: 16 }} message="You can follow this case. The support team works on it and replies to the customer." />}
      {c.status === 'RESOLVED' && c.resolution && <Alert type="success" showIcon style={{ marginBottom: 16 }} message="Resolution" description={<span style={{ whiteSpace: 'pre-wrap' }}>{c.resolution}</span>} />}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={8}>
          <Card className="modern-card" title="Case">
            <Descriptions column={1} size="small" styles={{ label: { width: 120, color: '#64748b' } }}>
              <Descriptions.Item label="Status"><StatusTag value={c.status} table={CASE_STATUS} /></Descriptions.Item>
              <Descriptions.Item label="Priority"><StatusTag value={c.priority} table={CASE_PRIORITY} /></Descriptions.Item>
              <Descriptions.Item label="Customer"><div><Link to={`/customers/${c.customer.id}`}>{c.customer.fullName}</Link><div style={{ color: '#64748b', fontSize: 13 }}>{c.customer.phone}</div></div></Descriptions.Item>
              <Descriptions.Item label="Booking">{c.sale ? <Link to={`/sales/${c.sale.id}`}>{c.sale.reference}</Link> : '—'}</Descriptions.Item>
              <Descriptions.Item label="Category">{c.category?.name ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="Assigned to">{c.assignee?.name ?? <Typography.Text type="warning">Unassigned</Typography.Text>}</Descriptions.Item>
              <Descriptions.Item label="Reported via">{CHANNEL_LABEL[c.channel as keyof typeof CHANNEL_LABEL] ?? c.channel}</Descriptions.Item>
              <Descriptions.Item label="Opened">{formatDateTime(c.createdAt)}</Descriptions.Item>
              <Descriptions.Item label="First response">{c.firstResponseAt ? `${minutesLabel(c.firstResponseMinutes)} after opening` : 'Not yet'}</Descriptions.Item>
              {c.resolvedAt && <Descriptions.Item label="Resolved">{formatDateTime(c.resolvedAt)} ({minutesLabel(c.resolutionTimeMinutes)})</Descriptions.Item>}
            </Descriptions>
          </Card>
        </Col>
        <Col xs={24} xl={16}>
          <Card className="modern-card" styles={{ body: { paddingTop: 4 } }}>
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                { key: 'conversation', label: `Conversation (${c.comments.length + 1})`, children: <Conversation c={c} canWork={canWork} /> },
                { key: 'history', label: 'History', children: <HistoryTimeline entries={history.data?.data} loading={history.isLoading} /> },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}

// ───────────────────────── actions ─────────────────────────

function CaseActions({ c }: { c: CaseDetail }) {
  const { user } = useAuth();
  const status = useCaseStatus(c.id);
  const [target, setTarget] = useState<CaseStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const targets = caseStatusTargets(c.status, user?.role);

  const change = async (to: CaseStatus, text?: string) => {
    try {
      await status.mutateAsync(to === 'RESOLVED' ? { status: to, resolution: text } : { status: to, reason: text || undefined });
      message.success(`Status changed to ${CASE_STATUS[to].label}`);
      setTarget(null);
    } catch (e) {
      message.error(errorText(e, 'Could not change the status.'));
    }
  };
  // Every status change asks for a short reason (optional) or, when resolving, the resolution (required).
  return (
    <>
      <AssignButton c={c} />
      {!isCaseFinished(c.status) && <Button icon={<Pencil size={16} />} onClick={() => setEditing(true)}>Edit</Button>}
      {targets.length > 0 && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: targets.map((s) => {
              const needsOwner = !c.assignedTo && CASE_OWNER_REQUIRED.includes(s);
              return { key: s, disabled: needsOwner, label: needsOwner ? `${CASE_STATUS[s].label} (assign someone first)` : CASE_STATUS[s].label };
            }),
            onClick: ({ key }) => setTarget(key as CaseStatus),
          }}
        >
          <Button type="primary" loading={status.isPending}>Change status <ChevronDown size={14} style={{ marginLeft: 4 }} /></Button>
        </Dropdown>
      )}
      {target && <StatusModal c={c} to={target} loading={status.isPending} onCancel={() => setTarget(null)} onOk={(t) => change(target, t)} />}
      {editing && <EditCaseModal c={c} onClose={() => setEditing(false)} />}
    </>
  );
}

function StatusModal({ c, to, loading, onCancel, onOk }: { c: CaseDetail; to: CaseStatus; loading: boolean; onCancel: () => void; onOk: (text: string) => void }) {
  const [text, setText] = useState('');
  const resolving = to === 'RESOLVED';
  const customerHears = to === 'RESOLVED' || to === 'WAITING_FOR_CUSTOMER';
  return (
    <Modal
      title={`${c.caseNumber}: ${CASE_STATUS[to].label}`}
      open
      onCancel={onCancel}
      okText={CASE_STATUS[to].label}
      okButtonProps={{ disabled: resolving && text.trim().length < 3, loading }}
      onOk={() => onOk(text.trim())}
    >
      {customerHears && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={to === 'RESOLVED' ? 'The customer is told the case is resolved (case number only, not this text).' : 'The customer is told the case is waiting for their reply, including the text you write here.'}
        />
      )}
      <Input.TextArea
        rows={4}
        autoFocus
        maxLength={resolving ? 5000 : 1000}
        showCount
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={resolving ? 'How was it resolved? (required, kept on the case)' : to === 'WAITING_FOR_CUSTOMER' ? 'What do you need from the customer? (optional)' : 'Reason (optional, kept in the history)'}
      />
    </Modal>
  );
}

function AssignButton({ c }: { c: CaseDetail }) {
  const { user } = useAuth();
  const assign = useAssignCase(c.id);
  const { allowed: canPickStaff } = useStaff([]);
  const [picking, setPicking] = useState(false);
  const [to, setTo] = useState<string | undefined>(c.assignedTo ?? undefined);
  if (c.status === 'CLOSED') return null;

  const run = async (id?: string) => {
    try {
      await assign.mutateAsync(id);
      message.success(id && id !== user?.id ? 'Case assigned' : 'You now own this case');
      setPicking(false);
    } catch (e) {
      message.error(errorText(e, 'Could not assign the case.'));
    }
  };

  if (canPickStaff) {
    return (
      <>
        <Button icon={<UserPlus size={16} />} onClick={() => setPicking(true)}>{c.assignedTo ? 'Reassign' : 'Assign'}</Button>
        <Modal title="Assign case" open={picking} onCancel={() => setPicking(false)} okText="Assign" okButtonProps={{ disabled: !to, loading: assign.isPending }} onOk={() => run(to)}>
          <p style={{ color: '#64748b' }}>Support agents, managers and administrators can work cases.</p>
          <StaffPicker roles={SUPPORT_ASSIGNEE_ROLES} value={to} onChange={setTo} allowClear={false} />
        </Modal>
      </>
    );
  }
  if (c.assignedTo === user?.id) return null;
  return (
    <Button icon={<UserCheck size={16} />} loading={assign.isPending} onClick={() => run(undefined)}>
      {c.assignedTo ? 'Take over' : 'Take case'}
    </Button>
  );
}

function EditCaseModal({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const [form] = Form.useForm<{ subject: string; description: string; priority: CasePriority; categoryId?: string; saleId?: string | null }>();
  const update = useUpdateCase(c.id);
  const categories = useCategories();
  const sales = useCustomerSales(c.customerId);
  const submit = async (v: { subject: string; description: string; priority: CasePriority; categoryId?: string; saleId?: string | null }) => {
    try {
      await update.mutateAsync({ subject: v.subject.trim(), description: v.description.trim(), priority: v.priority, categoryId: v.categoryId, saleId: v.saleId ?? null });
      message.success('Case updated');
      onClose();
    } catch (e) {
      message.error(errorText(e, 'Could not save the case.'));
    }
  };
  return (
    <Modal title={`Edit ${c.caseNumber}`} open onCancel={onClose} onOk={() => form.submit()} okText="Save" confirmLoading={update.isPending} width={640} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ subject: c.subject, description: c.description, priority: c.priority, categoryId: c.categoryId ?? undefined, saleId: c.saleId }}>
        <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true }]}><Input maxLength={500} /></Form.Item>
        <Form.Item name="description" label="Description" rules={[{ required: true, whitespace: true }]}><Input.TextArea rows={4} maxLength={10000} /></Form.Item>
        <Row gutter={12}>
          <Col span={8}><Form.Item name="priority" label="Priority"><Select options={(Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label }))} /></Form.Item></Col>
          <Col span={8}><Form.Item name="categoryId" label="Category"><Select allowClear options={(categories.data?.data ?? []).map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></Col>
          <Col span={8}><Form.Item name="saleId" label="Booking"><Select allowClear options={(sales.data?.data ?? []).map((s) => ({ value: s.id, label: s.reference }))} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

// ───────────────────────── conversation ─────────────────────────

function Conversation({ c, canWork }: { c: CaseDetail; canWork: boolean }) {
  const { user } = useAuth();
  const add = useAddCaseNote(c.id);
  const [kind, setKind] = useState<'internal' | 'reply'>('internal');
  const [body, setBody] = useState('');

  const author = (m: CaseComment) =>
    m.createdBy === null ? c.customer.fullName : m.createdBy === user?.id ? 'You' : m.createdBy === c.assignedTo ? c.assignee?.name ?? 'Staff' : 'Staff';

  const send = async () => {
    const isInternal = kind === 'internal';
    const go = async () => {
      try {
        await add.mutateAsync({ body: body.trim(), isInternal });
        setBody('');
        message.success(isInternal ? 'Internal note added' : 'Reply sent to the customer');
      } catch (e) {
        message.error(errorText(e, 'Could not add the message.'));
      }
    };
    if (isInternal) return go();
    Modal.confirm({
      title: 'Send this reply to the customer?',
      content: 'The customer sees it in the portal and receives it on Telegram or by e-mail where available. It cannot be unsent.',
      okText: 'Send reply',
      onOk: go,
    });
  };

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
        <Bubble who={`${c.customer.fullName} (reported)`} when={c.createdAt} tone="customer" body={c.description} />
        {c.comments.map((m) => (
          <Bubble
            key={m.id}
            who={author(m)}
            when={m.createdAt}
            tone={m.createdBy === null ? 'customer' : m.isInternal ? 'internal' : 'reply'}
            body={m.body}
            extra={!m.isInternal && m.createdBy !== null ? (m.sentViaTelegram ? 'Sent on Telegram' : 'Visible in the portal') : undefined}
          />
        ))}
        {c.comments.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No notes or replies yet" />}
      </div>
      {canWork && c.status !== 'CLOSED' && (
        <Card size="small" style={{ background: kind === 'reply' ? '#eff6ff' : '#fffbeb', borderColor: kind === 'reply' ? '#bfdbfe' : '#fde68a' }}>
          <Segmented
            value={kind}
            onChange={(v) => setKind(v as 'internal' | 'reply')}
            options={[
              { value: 'internal', label: <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Lock size={14} /> Internal note</span> },
              { value: 'reply', label: <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><MessageSquare size={14} /> Reply to customer</span> },
            ]}
            style={{ marginBottom: 8 }}
          />
          <Input.TextArea
            rows={3}
            maxLength={5000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={kind === 'internal' ? 'Only staff see internal notes.' : 'Write to the customer. They will see exactly this text.'}
          />
          <div style={{ textAlign: 'right', marginTop: 8 }}>
            <Button type="primary" icon={kind === 'reply' ? <Send size={14} /> : undefined} disabled={!body.trim()} loading={add.isPending} onClick={send}>
              {kind === 'internal' ? 'Add note' : 'Send reply'}
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}

const TONES = {
  customer: { bg: '#f1f5f9', border: '#e2e8f0', tag: <Tag>Customer</Tag> },
  internal: { bg: '#fffbeb', border: '#fde68a', tag: <Tag color="gold" icon={<Lock size={10} style={{ marginRight: 4 }} />}>Internal</Tag> },
  reply: { bg: '#eff6ff', border: '#bfdbfe', tag: <Tag color="blue">Reply to customer</Tag> },
} as const;

function Bubble({ who, when, body, tone, extra }: { who: string; when: string; body: string; tone: keyof typeof TONES; extra?: string }) {
  const t = TONES[tone];
  return (
    <div style={{ background: t.bg, border: `1px solid ${t.border}`, borderRadius: 10, padding: '10px 12px', marginLeft: tone === 'customer' ? 0 : 32, marginRight: tone === 'customer' ? 32 : 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
        <span style={{ fontWeight: 600 }}>{who} {t.tag}</span>
        <span style={{ color: '#64748b', fontSize: 12 }}>{formatDateTime(when)}{extra ? ` · ${extra}` : ''}</span>
      </div>
      <div style={{ whiteSpace: 'pre-wrap', color: '#1e293b' }}>{body}</div>
    </div>
  );
}
