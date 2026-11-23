import { useState, useEffect, useRef } from 'react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckOutlined,
  ClockCircleOutlined,
  CustomerServiceOutlined,
  InboxOutlined,
  LinkOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
  UserAddOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch, streamStaffEvents } from '../../lib/api';
import { useAuth } from '../../auth/AuthProvider';

const TOPIC_CONFIG: Record<string, { label: string; color: string }> = {
  GENERAL_INQUIRY: { label: 'General Inquiry', color: 'blue' },
  BOOKING: { label: 'Booking', color: 'cyan' },
  PAYMENT: { label: 'Payment', color: 'green' },
  VISA: { label: 'Visa', color: 'purple' },
  FLIGHT: { label: 'Flight', color: 'geekblue' },
  HOTEL: { label: 'Hotel', color: 'orange' },
  SUPPORT: { label: 'Support', color: 'magenta' },
};

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Open', color: 'processing' },
  PENDING: { label: 'Pending', color: 'warning' },
  RESOLVED: { label: 'Resolved', color: 'success' },
  CLOSED: { label: 'Closed', color: 'default' },
};

interface ConversationItem {
  id: string;
  reference: string;
  topic: string;
  status: string;
  subject: string | null;
  assignedTo: string | null;
  agentUnreadCount: number;
  customerUnreadCount: number;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  createdAt: string;
  customer: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
    telegramChats?: Array<{ id: string; username: string | null; firstName: string | null }>;
  };
  assignee?: { id: string; name: string; role: string } | null;
  sale?: { id: string; reference: string; ticketStatus: string } | null;
  inquiry?: { id: string; reference: string; status: string } | null;
  supportCase?: { id: string; reference: string; status: string } | null;
}

interface MessageItem {
  id: string;
  senderType: 'CUSTOMER' | 'AGENT' | 'SYSTEM';
  channel: 'PORTAL' | 'TELEGRAM' | 'SYSTEM';
  body: string;
  telegramMessageId?: string | null;
  telegramDeliveryStatus?: 'NOT_APPLICABLE' | 'QUEUED' | 'SENT' | 'FAILED';
  readAt: string | null;
  createdAt: string;
  clientTempId?: string;
  user?: { id: string; name: string; role: string };
  customer?: { id: string; fullName: string };
}

interface ConversationDetail extends ConversationItem {
  customer: ConversationItem['customer'] & {
    nationality: string | null;
    registeredAt: string | null;
    telegramChats?: Array<{
      id: string;
      username: string | null;
      firstName: string | null;
      lastName: string | null;
      linkedAt: string | null;
    }>;
  };
  messages: MessageItem[];
  assignments: Array<{
    id: string;
    assignedTo: string | null;
    assignedBy: string | null;
    note: string | null;
    createdAt: string;
  }>;
}

interface StatsData {
  openCount: number;
  pendingCount: number;
  assignedToMe: number;
  unreadTotal: number;
}

export default function ConversationsInboxPage() {
  const { id: paramId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();

  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? null);
  const [replyText, setReplyText] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string | undefined>('OPEN');
  const [assignedFilter, setAssignedFilter] = useState<string | undefined>(undefined);
  const [topicFilter, setTopicFilter] = useState<string | undefined>(undefined);
  const [linkCaseModalOpen, setLinkCaseModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);

  const [linkForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Sync param
  useEffect(() => {
    if (paramId) {
      setSelectedId(paramId);
    }
  }, [paramId]);

  // Query Inbox Stats
  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ['conversations', 'stats'],
    queryFn: () => apiFetch<StatsData>('/conversations/stats'),
  });

  // Query Active Staff Users for Assignment
  const { data: staffUsers } = useQuery({
    queryKey: ['users', 'active'],
    queryFn: () => apiFetch<Array<{ id: string; name: string; role: string }>>('/users?isActive=true&limit=100').then((r: any) => r.items ?? r),
  });

  // Query Conversations List
  const {
    data: listData,
    isLoading: listLoading,
    refetch: refetchList,
  } = useQuery({
    queryKey: ['conversations', 'list', statusFilter, assignedFilter, topicFilter, search],
    queryFn: () =>
      apiFetch<{ items: ConversationItem[]; total: number }>('/conversations', {
        query: {
          status: statusFilter || undefined,
          assignedTo: assignedFilter || undefined,
          topic: topicFilter || undefined,
          search: search.trim() || undefined,
          limit: 50,
        },
      }),
  });

  const conversations = listData?.items ?? [];

  // Auto-select first if none selected
  useEffect(() => {
    if (!selectedId && conversations.length > 0) {
      setSelectedId(conversations[0].id);
    }
  }, [conversations, selectedId]);

  // Query Active Conversation Detail
  const {
    data: activeConv,
    isLoading: detailLoading,
    refetch: refetchDetail,
  } = useQuery({
    queryKey: ['conversations', 'detail', selectedId],
    queryFn: () => (selectedId ? apiFetch<ConversationDetail>(`/conversations/${selectedId}`) : null),
    enabled: Boolean(selectedId),
  });

  // Query Support Cases for linking
  const { data: supportCasesData } = useQuery({
    queryKey: ['support-cases', 'available', activeConv?.customer?.id],
    queryFn: () =>
      activeConv?.customer?.id
        ? apiFetch<any>(`/support-cases?customerId=${activeConv.customer.id}&limit=20`)
        : null,
    enabled: linkCaseModalOpen && Boolean(activeConv?.customer?.id),
  });

  // Scroll to bottom when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages]);

  // Stream active conversation messages
  useEffect(() => {
    if (!selectedId) return;

    const unsubscribe = streamStaffEvents(
      `/conversations/${selectedId}/stream`,
      (event) => {
        if (event.type === 'message.created') {
          qc.setQueryData(
            ['conversations', 'detail', selectedId],
            (old: ConversationDetail | null | undefined) => {
              if (!old) return old;
              const exists = old.messages.some(
                (m) =>
                  m.id === event.data?.message?.id ||
                  (m.clientTempId && m.clientTempId === event.data?.message?.clientTempId),
              );
              if (exists) return old;
              return {
                ...old,
                messages: [...old.messages, event.data.message],
              };
            },
          );
          refetchList();
          refetchStats();
        } else if (event.type === 'conversation.updated' || event.type === 'message.read') {
          refetchDetail();
          refetchList();
          refetchStats();
        }
      },
    );

    return () => unsubscribe();
  }, [selectedId, qc, refetchDetail, refetchList, refetchStats]);

  // Global stream for staff inbox notifications
  useEffect(() => {
    const unsubscribe = streamStaffEvents('/conversations/inbox/stream', () => {
      refetchList();
      refetchStats();
    });
    return () => unsubscribe();
  }, [refetchList, refetchStats]);

  // Mutation: Send Agent Reply
  const replyMutation = useMutation({
    mutationFn: (text: string) =>
      apiFetch<MessageItem>(`/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: {
          body: text,
          clientTempId: `agent_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        },
      }),
    onMutate: async (newText) => {
      setReplyText('');
      const tempMsg: MessageItem = {
        id: `temp_${Date.now()}`,
        senderType: 'AGENT',
        channel: 'PORTAL',
        body: newText,
        telegramDeliveryStatus: activeConv?.customer?.telegramChats?.[0] ? 'QUEUED' : 'NOT_APPLICABLE',
        readAt: null,
        createdAt: new Date().toISOString(),
        user: { id: user?.id ?? '', name: user?.name ?? 'Agent', role: user?.role ?? '' },
      };
      qc.setQueryData(
        ['conversations', 'detail', selectedId],
        (old: ConversationDetail | null | undefined) => {
          if (!old) return old;
          return {
            ...old,
            messages: [...old.messages, tempMsg],
          };
        },
      );
    },
    onSuccess: () => {
      refetchDetail();
      refetchList();
    },
  });

  // Mutation: Change Status
  const statusMutation = useMutation({
    mutationFn: (status: string) =>
      apiFetch(`/conversations/${selectedId}/status`, {
        method: 'PATCH',
        body: { status },
      }),
    onSuccess: () => {
      refetchDetail();
      refetchList();
      refetchStats();
    },
  });

  // Mutation: Assign
  const assignMutation = useMutation({
    mutationFn: (values: { assignedTo: string | null; note?: string }) =>
      apiFetch(`/conversations/${selectedId}/assign`, {
        method: 'PATCH',
        body: values,
      }),
    onSuccess: () => {
      setAssignModalOpen(false);
      assignForm.resetFields();
      refetchDetail();
      refetchList();
      refetchStats();
    },
  });

  // Mutation: Link Support Case
  const linkCaseMutation = useMutation({
    mutationFn: (supportCaseId: string) =>
      apiFetch(`/conversations/${selectedId}/link-support`, {
        method: 'POST',
        body: { supportCaseId },
      }),
    onSuccess: () => {
      setLinkCaseModalOpen(false);
      linkForm.resetFields();
      refetchDetail();
      refetchList();
    },
  });

  const handleSendReply = () => {
    const text = replyText.trim();
    if (!text || !selectedId || replyMutation.isPending) return;
    replyMutation.mutate(text);
  };

  const activeTopic = activeConv ? TOPIC_CONFIG[activeConv.topic] : null;
  const activeStatus = activeConv ? STATUS_CONFIG[activeConv.status] : null;
  const linkedTelegram = activeConv?.customer?.telegramChats?.[0];

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto', width: '100%' }}>
      {/* Page Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Agent Inbox
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
            Unified two-way messaging across Customer Portal and linked Telegram accounts
          </Typography.Paragraph>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => { refetchList(); refetchStats(); }}>
          Refresh
        </Button>
      </div>

      {/* KPI Stats Cards */}
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        <Col xs={12} sm={6}>
          <Card bodyStyle={{ padding: '16px 20px' }} style={{ borderRadius: 10 }}>
            <Statistic
              title="Open Conversations"
              value={stats?.openCount ?? 0}
              valueStyle={{ color: '#2563eb', fontWeight: 700 }}
              prefix={<InboxOutlined />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card bodyStyle={{ padding: '16px 20px' }} style={{ borderRadius: 10 }}>
            <Statistic
              title="Pending Responses"
              value={stats?.pendingCount ?? 0}
              valueStyle={{ color: '#d97706', fontWeight: 700 }}
              prefix={<ClockCircleOutlined />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card bodyStyle={{ padding: '16px 20px' }} style={{ borderRadius: 10 }}>
            <Statistic
              title="Assigned to Me"
              value={stats?.assignedToMe ?? 0}
              valueStyle={{ color: '#059669', fontWeight: 700 }}
              prefix={<UserOutlined />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card bodyStyle={{ padding: '16px 20px' }} style={{ borderRadius: 10 }}>
            <Statistic
              title="Total Unread Messages"
              value={stats?.unreadTotal ?? 0}
              valueStyle={{ color: '#dc2626', fontWeight: 700 }}
              prefix={<MessageOutlined />}
            />
          </Card>
        </Col>
      </Row>

      {/* Master Detail Split */}
      <Row gutter={[16, 16]}>
        {/* Left Column: List & Filters */}
        <Col xs={24} lg={9}>
          <Card
            bodyStyle={{ padding: 0 }}
            style={{
              borderRadius: 12,
              height: 'calc(100vh - 270px)',
              minHeight: 600,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            {/* Filter Toolbar */}
            <div style={{ padding: '12px 14px', borderBottom: '1px solid #f1f5f9', backgroundColor: '#fafafa' }}>
              <Input
                placeholder="Search name, phone, ref, preview…"
                prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                allowClear
                style={{ marginBottom: 10, borderRadius: 6 }}
              />
              <Row gutter={8}>
                <Col span={8}>
                  <Select
                    value={statusFilter}
                    onChange={setStatusFilter}
                    style={{ width: '100%' }}
                    placeholder="Status"
                    allowClear
                    size="small"
                  >
                    <Select.Option value="OPEN">Open</Select.Option>
                    <Select.Option value="PENDING">Pending</Select.Option>
                    <Select.Option value="RESOLVED">Resolved</Select.Option>
                    <Select.Option value="CLOSED">Closed</Select.Option>
                  </Select>
                </Col>
                <Col span={8}>
                  <Select
                    value={assignedFilter}
                    onChange={setAssignedFilter}
                    style={{ width: '100%' }}
                    placeholder="Assignee"
                    allowClear
                    size="small"
                  >
                    <Select.Option value="me">Assigned to Me</Select.Option>
                    <Select.Option value="unassigned">Unassigned</Select.Option>
                  </Select>
                </Col>
                <Col span={8}>
                  <Select
                    value={topicFilter}
                    onChange={setTopicFilter}
                    style={{ width: '100%' }}
                    placeholder="Topic"
                    allowClear
                    size="small"
                  >
                    <Select.Option value="GENERAL_INQUIRY">General</Select.Option>
                    <Select.Option value="BOOKING">Booking</Select.Option>
                    <Select.Option value="PAYMENT">Payment</Select.Option>
                    <Select.Option value="VISA">Visa</Select.Option>
                    <Select.Option value="FLIGHT">Flight</Select.Option>
                    <Select.Option value="HOTEL">Hotel</Select.Option>
                    <Select.Option value="SUPPORT">Support</Select.Option>
                  </Select>
                </Col>
              </Row>
            </div>

            {/* Conversation Items List */}
            <div style={{ overflowY: 'auto', flex: 1, padding: 8 }}>
              {listLoading && <Skeleton active paragraph={{ rows: 8 }} style={{ padding: 12 }} />}

              {!listLoading && conversations.length === 0 && (
                <Empty description="No conversations matching filters" style={{ marginTop: 80 }} />
              )}

              {conversations.map((item) => {
                const isSelected = item.id === selectedId;
                const topicInfo = TOPIC_CONFIG[item.topic] ?? { label: item.topic, color: 'blue' };
                const statusInfo = STATUS_CONFIG[item.status] ?? { label: item.status, color: 'default' };
                const hasTg = item.customer?.telegramChats && item.customer.telegramChats.length > 0;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setSelectedId(item.id);
                      navigate(`/inbox/${item.id}`, { replace: true });
                    }}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      marginBottom: 6,
                      cursor: 'pointer',
                      backgroundColor: isSelected ? '#eff6ff' : '#ffffff',
                      border: isSelected ? '1px solid #bfdbfe' : '1px solid #f1f5f9',
                      transition: 'all 0.15s ease-in-out',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, fontSize: 13, color: '#1e293b' }}>
                        {item.customer.fullName}
                      </span>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>
                        {new Date(item.lastMessageAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>{item.reference}</span>
                      <Tag color={topicInfo.color} style={{ fontSize: 10, lineHeight: '16px', margin: 0, borderRadius: 4 }}>
                        {topicInfo.label}
                      </Tag>
                      <Tag color={statusInfo.color} style={{ fontSize: 10, lineHeight: '16px', margin: 0, borderRadius: 4 }}>
                        {statusInfo.label}
                      </Tag>
                      {hasTg && (
                        <Tag color="cyan" style={{ fontSize: 10, lineHeight: '16px', margin: 0, borderRadius: 4 }}>
                          TG Linked
                        </Tag>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 12,
                        color: '#64748b',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.lastMessagePreview || item.subject || 'No messages'}
                      </span>
                      {item.agentUnreadCount > 0 && (
                        <Badge count={item.agentUnreadCount} style={{ backgroundColor: '#dc2626', marginLeft: 8 }} />
                      )}
                    </div>

                    {item.assignee && (
                      <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                        Assigned: <span style={{ color: '#475569' }}>{item.assignee.name}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </Col>

        {/* Right Column: Selected Conversation Detail & Reply */}
        <Col xs={24} lg={15}>
          <Card
            bodyStyle={{ padding: 0 }}
            style={{
              borderRadius: 12,
              height: 'calc(100vh - 270px)',
              minHeight: 600,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            {activeConv ? (
              <>
                {/* Header Action Bar */}
                <div
                  style={{
                    padding: '12px 20px',
                    borderBottom: '1px solid #e2e8f0',
                    backgroundColor: '#ffffff',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Typography.Text strong style={{ fontSize: 16 }}>
                        {activeConv.customer.fullName}
                      </Typography.Text>
                      <span style={{ color: '#94a3b8' }}>· {activeConv.reference}</span>
                      {activeTopic && <Tag color={activeTopic.color}>{activeTopic.label}</Tag>}
                      {activeStatus && <Tag color={activeStatus.color}>{activeStatus.label}</Tag>}
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                      {activeConv.customer.phone} {activeConv.customer.email ? `· ${activeConv.customer.email}` : ''}
                      {linkedTelegram?.username && (
                        <Tag color="cyan" style={{ marginLeft: 8, fontSize: 10 }}>
                          @{linkedTelegram.username}
                        </Tag>
                      )}
                    </div>
                  </div>

                  <Space wrap>
                    {/* Status Switcher */}
                    <Select
                      value={activeConv.status}
                      onChange={(st) => statusMutation.mutate(st)}
                      loading={statusMutation.isPending}
                      style={{ width: 120 }}
                      size="small"
                    >
                      <Select.Option value="OPEN">Open</Select.Option>
                      <Select.Option value="PENDING">Pending</Select.Option>
                      <Select.Option value="RESOLVED">Resolved</Select.Option>
                      <Select.Option value="CLOSED">Closed</Select.Option>
                    </Select>

                    {/* Assign Button */}
                    <Button
                      size="small"
                      icon={<UserAddOutlined />}
                      onClick={() => setAssignModalOpen(true)}
                    >
                      {activeConv.assignee ? activeConv.assignee.name : 'Unassigned'}
                    </Button>

                    {/* Link Support Case */}
                    <Button
                      size="small"
                      icon={<LinkOutlined />}
                      onClick={() => setLinkCaseModalOpen(true)}
                    >
                      {activeConv.supportCase ? activeConv.supportCase.reference : 'Link Case'}
                    </Button>
                  </Space>
                </div>

                {/* Linked Entities Quick Info Strip */}
                {(activeConv.sale || activeConv.inquiry || activeConv.supportCase) && (
                  <div
                    style={{
                      padding: '8px 20px',
                      backgroundColor: '#f8fafc',
                      borderBottom: '1px solid #f1f5f9',
                      fontSize: 12,
                      display: 'flex',
                      gap: 16,
                      flexWrap: 'wrap',
                    }}
                  >
                    {activeConv.sale && (
                      <span>
                        Booking:{' '}
                        <strong style={{ color: '#0369a1' }}>
                          {activeConv.sale.reference} ({activeConv.sale.ticketStatus})
                        </strong>
                      </span>
                    )}
                    {activeConv.inquiry && (
                      <span>
                        Inquiry:{' '}
                        <strong style={{ color: '#0891b2' }}>
                          {activeConv.inquiry.reference} ({activeConv.inquiry.status})
                        </strong>
                      </span>
                    )}
                    {activeConv.supportCase && (
                      <span>
                        Support Case:{' '}
                        <strong style={{ color: '#7c3aed' }}>
                          {activeConv.supportCase.reference} ({activeConv.supportCase.status})
                        </strong>
                      </span>
                    )}
                  </div>
                )}

                {/* Message Thread Feed */}
                <div
                  style={{
                    flex: 1,
                    overflowY: 'auto',
                    padding: '20px',
                    backgroundColor: '#f8fafc',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  {detailLoading && <Skeleton active paragraph={{ rows: 8 }} />}

                  {activeConv.messages.map((msg) => {
                    const isAgent = msg.senderType === 'AGENT';
                    const isTg = msg.channel === 'TELEGRAM';

                    return (
                      <div
                        key={msg.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: isAgent ? 'flex-end' : 'flex-start',
                          maxWidth: '100%',
                        }}
                      >
                        {/* Sender info */}
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: '#64748b',
                            marginBottom: 4,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Avatar
                            size={18}
                            icon={isAgent ? <CustomerServiceOutlined /> : <UserOutlined />}
                            style={{ backgroundColor: isAgent ? '#2563eb' : '#059669' }}
                          />
                          <span>
                            {isAgent ? (msg.user?.name ?? 'Agent') : activeConv.customer.fullName}
                          </span>
                          {isTg && (
                            <Tag color="cyan" style={{ fontSize: 9, lineHeight: '14px', margin: 0, padding: '0 4px' }}>
                              Telegram
                            </Tag>
                          )}
                          {!isTg && (
                            <Tag style={{ fontSize: 9, lineHeight: '14px', margin: 0, padding: '0 4px' }}>
                              Portal
                            </Tag>
                          )}
                        </div>

                        {/* Message Bubble */}
                        <div
                          style={{
                            padding: '10px 14px',
                            borderRadius: isAgent ? '14px 14px 2px 14px' : '14px 14px 14px 2px',
                            backgroundColor: isAgent ? '#1e3a8a' : '#ffffff',
                            color: isAgent ? '#ffffff' : '#1e293b',
                            maxWidth: '78%',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                            border: isAgent ? 'none' : '1px solid #e2e8f0',
                            wordBreak: 'break-word',
                            whiteSpace: 'pre-wrap',
                            fontSize: 13,
                            lineHeight: '1.5',
                          }}
                        >
                          {msg.body}
                        </div>

                        {/* Metadata line */}
                        <div
                          style={{
                            fontSize: 11,
                            color: '#94a3b8',
                            marginTop: 4,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {isAgent && msg.telegramDeliveryStatus === 'SENT' && (
                            <Tooltip title="Sent to customer Telegram">
                              <Tag color="cyan" style={{ fontSize: 9, lineHeight: '12px', padding: '0 3px', margin: 0 }}>
                                Sent to TG ✓
                              </Tag>
                            </Tooltip>
                          )}
                          {isAgent && msg.telegramDeliveryStatus === 'QUEUED' && (
                            <Tag color="gold" style={{ fontSize: 9, lineHeight: '12px', padding: '0 3px', margin: 0 }}>
                              TG Queued
                            </Tag>
                          )}
                          {isAgent && (
                            <Tooltip title={msg.readAt ? `Read ${new Date(msg.readAt).toLocaleTimeString()}` : 'Unread by customer'}>
                              <CheckOutlined style={{ color: msg.readAt ? '#2563eb' : '#cbd5e1', fontSize: 11 }} />
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Reply Composer */}
                <div style={{ padding: '12px 18px', backgroundColor: '#ffffff', borderTop: '1px solid #e2e8f0' }}>
                  {linkedTelegram ? (
                    <div style={{ fontSize: 11, color: '#0284c7', marginBottom: 6 }}>
                      ℹ️ Customer has a linked Telegram account. Your reply will appear in Customer Portal and be delivered to their Telegram app.
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: '#64748b', marginBottom: 6 }}>
                      Customer is not currently linked on Telegram. Reply will appear in Customer Portal.
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
                    <Input.TextArea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Type your response to the customer… (Press Ctrl+Enter to send)"
                      autoSize={{ minRows: 2, maxRows: 5 }}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          handleSendReply();
                        }
                      }}
                      style={{ borderRadius: 8 }}
                    />
                    <Button
                      type="primary"
                      icon={<SendOutlined />}
                      onClick={handleSendReply}
                      loading={replyMutation.isPending}
                      disabled={!replyText.trim()}
                      style={{ borderRadius: 8, height: 42 }}
                    >
                      Send Reply
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div style={{ margin: 'auto', textAlign: 'center', padding: 40 }}>
                <Empty description="Select a conversation from the left to start replying" />
              </div>
            )}
          </Card>
        </Col>
      </Row>

      {/* Modal: Assign Conversation */}
      <Modal
        title="Assign Conversation"
        open={assignModalOpen}
        onCancel={() => setAssignModalOpen(false)}
        footer={null}
      >
        <Form
          form={assignForm}
          layout="vertical"
          onFinish={(values) => assignMutation.mutate(values)}
          initialValues={{ assignedTo: activeConv?.assignedTo }}
          style={{ marginTop: 16 }}
        >
          <Form.Item name="assignedTo" label="Assign To Agent">
            <Select placeholder="Select agent or leave unassigned" allowClear>
              {staffUsers?.map((u: any) => (
                <Select.Option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          <Form.Item name="note" label="Assignment Note (Optional)">
            <Input.TextArea rows={2} placeholder="Optional instructions for the assignee…" />
          </Form.Item>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setAssignModalOpen(false)}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={assignMutation.isPending}>
              Confirm Assignment
            </Button>
          </div>
        </Form>
      </Modal>

      {/* Modal: Link to Support Case */}
      <Modal
        title="Link to Support Case"
        open={linkCaseModalOpen}
        onCancel={() => setLinkCaseModalOpen(false)}
        footer={null}
      >
        <Form
          form={linkForm}
          layout="vertical"
          onFinish={(values) => linkCaseMutation.mutate(values.supportCaseId)}
          style={{ marginTop: 16 }}
        >
          <Form.Item
            name="supportCaseId"
            label="Support Case"
            rules={[{ required: true, message: 'Please select a support case' }]}
          >
            <Select placeholder="Select an existing case for this customer">
              {supportCasesData?.items?.map((sc: any) => (
                <Select.Option key={sc.id} value={sc.id}>
                  {sc.reference} - {sc.subject} ({sc.status})
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setLinkCaseModalOpen(false)}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={linkCaseMutation.isPending}>
              Link Case
            </Button>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
