import { useState, useEffect, useRef } from 'react';
import {
  Alert,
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
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckOutlined,
  CustomerServiceOutlined,
  MessageOutlined,
  PlusOutlined,
  SendOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { portalFetch, streamPortalEvents } from './portalApi';

const TOPIC_LABELS: Record<string, { label: string; color: string }> = {
  GENERAL_INQUIRY: { label: 'General Inquiry', color: 'blue' },
  BOOKING: { label: 'Booking', color: 'cyan' },
  PAYMENT: { label: 'Payment', color: 'green' },
  VISA: { label: 'Visa', color: 'purple' },
  FLIGHT: { label: 'Flight', color: 'geekblue' },
  HOTEL: { label: 'Hotel', color: 'orange' },
  SUPPORT: { label: 'Support', color: 'magenta' },
};

const STATUS_TAGS: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Open', color: 'processing' },
  PENDING: { label: 'Waiting for Agent', color: 'warning' },
  RESOLVED: { label: 'Resolved', color: 'success' },
  CLOSED: { label: 'Closed', color: 'default' },
};

interface ConversationItem {
  id: string;
  reference: string;
  topic: string;
  status: string;
  subject: string | null;
  customerUnreadCount: number;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  createdAt: string;
  sale?: { id: string; reference: string };
  inquiry?: { id: string; reference: string };
}

interface MessageItem {
  id: string;
  senderType: 'CUSTOMER' | 'AGENT' | 'SYSTEM';
  channel: 'PORTAL' | 'TELEGRAM' | 'SYSTEM';
  body: string;
  telegramDeliveryStatus?: string;
  readAt: string | null;
  createdAt: string;
  clientTempId?: string;
  user?: { id: string; name: string; role: string };
}

interface ConversationDetail extends ConversationItem {
  messages: MessageItem[];
}

interface TripOption {
  id: string;
  reference: string;
  pnr: string | null;
}

export default function PortalMessagesPage() {
  const { id: paramId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? null);
  const [modalOpen, setModalOpen] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [newForm] = Form.useForm();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Sync param
  useEffect(() => {
    if (paramId) {
      setSelectedId(paramId);
    }
  }, [paramId]);

  // List conversations
  const {
    data: conversations,
    isLoading: listLoading,
    refetch: refetchList,
  } = useQuery({
    queryKey: ['portal', 'conversations'],
    queryFn: () => portalFetch<ConversationItem[]>('/portal/conversations'),
  });

  // Select first conversation if none selected and data available
  useEffect(() => {
    if (!selectedId && conversations && conversations.length > 0) {
      setSelectedId(conversations[0].id);
    }
  }, [conversations, selectedId]);

  // Active conversation details
  const {
    data: activeConv,
    isLoading: detailLoading,
    refetch: refetchDetail,
  } = useQuery({
    queryKey: ['portal', 'conversations', selectedId],
    queryFn: () =>
      selectedId
        ? portalFetch<ConversationDetail>(`/portal/conversations/${selectedId}`)
        : null,
    enabled: Boolean(selectedId),
  });

  // Triplist for linking to bookings
  const { data: trips } = useQuery({
    queryKey: ['portal', 'trips'],
    queryFn: () => portalFetch<TripOption[]>('/portal/trips'),
  });

  // Scroll to bottom when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages]);

  // Real-time streamed updates for customer
  useEffect(() => {
    if (!selectedId) return;

    const unsubscribe = streamPortalEvents(
      `/portal/conversations/${selectedId}/stream`,
      (event) => {
        if (event.type === 'message.created') {
          qc.setQueryData(
            ['portal', 'conversations', selectedId],
            (old: ConversationDetail | null | undefined) => {
              if (!old) return old;
              // Avoid duplicate if already present
              const exists = old.messages.some(
                (m) =>
                  m.id === event.data?.message?.id ||
                  (m.clientTempId &&
                    m.clientTempId === event.data?.message?.clientTempId),
              );
              if (exists) return old;
              return {
                ...old,
                messages: [...old.messages, event.data.message],
              };
            },
          );
          refetchList();
        } else if (event.type === 'conversation.updated' || event.type === 'message.read') {
          refetchDetail();
          refetchList();
        }
      },
    );

    return () => unsubscribe();
  }, [selectedId, qc, refetchDetail, refetchList]);

  // Global stream for new conversations or inbox updates
  useEffect(() => {
    const unsubscribe = streamPortalEvents(
      '/portal/conversations/stream',
      () => {
        refetchList();
      },
    );
    return () => unsubscribe();
  }, [refetchList]);

  // Mutation: Start New Conversation
  const createMutation = useMutation({
    mutationFn: (values: any) =>
      portalFetch<ConversationDetail>('/portal/conversations', {
        method: 'POST',
        body: {
          topic: values.topic,
          subject: values.subject || undefined,
          message: values.message,
          saleId: values.saleId || undefined,
          clientTempId: `c_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        },
      }),
    onSuccess: (newConv) => {
      setModalOpen(false);
      newForm.resetFields();
      qc.invalidateQueries({ queryKey: ['portal', 'conversations'] });
      setSelectedId(newConv.id);
      navigate(`/portal/messages/${newConv.id}`);
    },
  });

  // Mutation: Send Message
  const sendMutation = useMutation({
    mutationFn: (text: string) =>
      portalFetch<MessageItem>(`/portal/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: {
          body: text,
          clientTempId: `m_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        },
      }),
    onMutate: async (newText) => {
      setMessageText('');
      // Optimistic update
      const tempMsg: MessageItem = {
        id: `temp_${Date.now()}`,
        senderType: 'CUSTOMER',
        channel: 'PORTAL',
        body: newText,
        readAt: null,
        createdAt: new Date().toISOString(),
      };
      qc.setQueryData(
        ['portal', 'conversations', selectedId],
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

  const handleSendMessage = () => {
    const text = messageText.trim();
    if (!text || !selectedId || sendMutation.isPending) return;
    sendMutation.mutate(text);
  };

  const activeTopic = activeConv
    ? TOPIC_LABELS[activeConv.topic] ?? { label: activeConv.topic, color: 'blue' }
    : null;
  const activeStatus = activeConv
    ? STATUS_TAGS[activeConv.status] ?? { label: activeConv.status, color: 'default' }
    : null;

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', width: '100%' }}>
      {/* Header bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Customer Messages
          </Typography.Title>
          <Typography.Text type="secondary">
            Chat directly with your Sky Link travel agents and receive trip assistance
          </Typography.Text>
        </div>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          size="large"
          onClick={() => setModalOpen(true)}
          style={{ borderRadius: 8, fontWeight: 500 }}
        >
          New Conversation
        </Button>
      </div>

      <Row gutter={[16, 16]}>
        {/* Left Column: Conversations List */}
        <Col xs={24} md={8}>
          <Card
            bodyStyle={{ padding: 0 }}
            style={{
              borderRadius: 12,
              height: 'calc(100vh - 220px)',
              minHeight: 520,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            <div
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid #f1f5f9',
                backgroundColor: '#fafafa',
                fontWeight: 600,
                color: '#334155',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>Recent Conversations</span>
              <Badge count={conversations?.length ?? 0} style={{ backgroundColor: '#e2e8f0', color: '#475569' }} />
            </div>

            <div style={{ overflowY: 'auto', flex: 1, padding: 8 }}>
              {listLoading && <Skeleton active paragraph={{ rows: 6 }} style={{ padding: 12 }} />}

              {!listLoading && (!conversations || conversations.length === 0) && (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="No conversations yet"
                  style={{ marginTop: 60 }}
                >
                  <Button type="primary" size="small" onClick={() => setModalOpen(true)}>
                    Start your first chat
                  </Button>
                </Empty>
              )}

              {conversations?.map((item) => {
                const isSelected = item.id === selectedId;
                const topicInfo = TOPIC_LABELS[item.topic] ?? { label: item.topic, color: 'blue' };
                const statusInfo = STATUS_TAGS[item.status] ?? { label: item.status, color: 'default' };

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setSelectedId(item.id);
                      navigate(`/portal/messages/${item.id}`, { replace: true });
                    }}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      marginBottom: 6,
                      cursor: 'pointer',
                      backgroundColor: isSelected ? '#eff6ff' : '#ffffff',
                      border: isSelected ? '1px solid #bfdbfe' : '1px solid #f1f5f9',
                      transition: 'all 0.2s',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, fontSize: 13, color: isSelected ? '#1d4ed8' : '#1e293b' }}>
                        {item.reference}
                      </span>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>
                        {new Date(item.lastMessageAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                      <Tag color={topicInfo.color} style={{ fontSize: 11, lineHeight: '18px', margin: 0, borderRadius: 4 }}>
                        {topicInfo.label}
                      </Tag>
                      <Tag color={statusInfo.color} style={{ fontSize: 11, lineHeight: '18px', margin: 0, borderRadius: 4 }}>
                        {statusInfo.label}
                      </Tag>
                    </div>

                    <div
                      style={{
                        fontSize: 12,
                        color: '#64748b',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.lastMessagePreview || item.subject || 'No messages'}
                      </span>
                      {item.customerUnreadCount > 0 && (
                        <Badge count={item.customerUnreadCount} style={{ backgroundColor: '#2563eb', marginLeft: 6 }} />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </Col>

        {/* Right Column: Active Conversation Messages */}
        <Col xs={24} md={16}>
          <Card
            bodyStyle={{ padding: 0 }}
            style={{
              borderRadius: 12,
              height: 'calc(100vh - 220px)',
              minHeight: 520,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            {/* Conversation Header */}
            {activeConv ? (
              <div
                style={{
                  padding: '14px 20px',
                  borderBottom: '1px solid #e2e8f0',
                  backgroundColor: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Typography.Text strong style={{ fontSize: 16 }}>
                      {activeConv.reference}
                    </Typography.Text>
                    {activeTopic && <Tag color={activeTopic.color}>{activeTopic.label}</Tag>}
                    {activeStatus && <Tag color={activeStatus.color}>{activeStatus.label}</Tag>}
                  </div>
                  {activeConv.subject && (
                    <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>{activeConv.subject}</div>
                  )}
                  {activeConv.sale && (
                    <div style={{ fontSize: 12, color: '#0369a1', marginTop: 2 }}>
                      Linked Booking: <strong>{activeConv.sale.reference}</strong>
                    </div>
                  )}
                </div>

                <div style={{ fontSize: 12, color: '#94a3b8', textAlign: 'right' }}>
                  Started {new Date(activeConv.createdAt).toLocaleDateString()}
                </div>
              </div>
            ) : (
              <div style={{ padding: 16, borderBottom: '1px solid #f1f5f9' }}>
                <Typography.Text type="secondary">Select a conversation</Typography.Text>
              </div>
            )}

            {/* Messages Thread Container */}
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

              {!detailLoading && (!activeConv || activeConv.messages.length === 0) && (
                <Empty description="No messages in this conversation" style={{ margin: 'auto' }} />
              )}

              {activeConv?.messages.map((msg) => {
                const isCustomer = msg.senderType === 'CUSTOMER';
                const isAgent = msg.senderType === 'AGENT';

                return (
                  <div
                    key={msg.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: isCustomer ? 'flex-end' : 'flex-start',
                      maxWidth: '100%',
                    }}
                  >
                    {/* Sender label for agents */}
                    {isAgent && (
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#475569',
                          marginBottom: 4,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <Avatar size={18} icon={<CustomerServiceOutlined />} style={{ backgroundColor: '#2563eb' }} />
                        <span>{msg.user?.name ?? 'Travel Agent'}</span>
                        <Tag style={{ fontSize: 10, lineHeight: '14px', padding: '0 4px', margin: 0 }}>
                          Agent
                        </Tag>
                      </div>
                    )}

                    {/* Bubble */}
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: isCustomer ? '14px 14px 2px 14px' : '14px 14px 14px 2px',
                        backgroundColor: isCustomer ? '#2563eb' : '#ffffff',
                        color: isCustomer ? '#ffffff' : '#1e293b',
                        maxWidth: '78%',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                        border: isCustomer ? 'none' : '1px solid #e2e8f0',
                        wordBreak: 'break-word',
                        whiteSpace: 'pre-wrap',
                        fontSize: 13,
                        lineHeight: '1.5',
                      }}
                    >
                      {msg.body}
                    </div>

                    {/* Timestamp & channel indicator */}
                    <div
                      style={{
                        fontSize: 11,
                        color: '#94a3b8',
                        marginTop: 4,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {msg.channel === 'TELEGRAM' && (
                        <Tooltip title="Sent via Telegram">
                          <Tag color="cyan" style={{ fontSize: 9, lineHeight: '12px', padding: '0 2px', margin: 0 }}>
                            TG
                          </Tag>
                        </Tooltip>
                      )}
                      {isCustomer && (
                        <Tooltip title={msg.readAt ? `Read ${new Date(msg.readAt).toLocaleTimeString()}` : 'Delivered'}>
                          <CheckOutlined style={{ color: msg.readAt ? '#2563eb' : '#94a3b8', fontSize: 10 }} />
                        </Tooltip>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Input area */}
            {activeConv && (
              <div
                style={{
                  padding: '12px 16px',
                  backgroundColor: '#ffffff',
                  borderTop: '1px solid #e2e8f0',
                }}
              >
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
                  <Input.TextArea
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Type your message here… (Press Ctrl+Enter to send)"
                    autoSize={{ minRows: 1, maxRows: 4 }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    style={{ borderRadius: 8 }}
                  />
                  <Button
                    type="primary"
                    icon={<SendOutlined />}
                    onClick={handleSendMessage}
                    loading={sendMutation.isPending}
                    disabled={!messageText.trim()}
                    style={{ borderRadius: 8, height: 38 }}
                  >
                    Send
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </Col>
      </Row>

      {/* New Conversation Modal */}
      <Modal
        title={
          <Space>
            <MessageOutlined style={{ color: '#2563eb' }} />
            <span>Start a New Conversation</span>
          </Space>
        }
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Form
          form={newForm}
          layout="vertical"
          onFinish={(values) => createMutation.mutate(values)}
          initialValues={{ topic: 'GENERAL_INQUIRY' }}
          style={{ marginTop: 16 }}
        >
          <Form.Item
            name="topic"
            label="Topic"
            rules={[{ required: true, message: 'Please select a topic' }]}
          >
            <Select>
              <Select.Option value="GENERAL_INQUIRY">General Inquiry</Select.Option>
              <Select.Option value="BOOKING">Booking Assistance</Select.Option>
              <Select.Option value="PAYMENT">Payment & Billing</Select.Option>
              <Select.Option value="VISA">Visa Documents</Select.Option>
              <Select.Option value="FLIGHT">Flight Schedules / Changes</Select.Option>
              <Select.Option value="HOTEL">Hotel Accommodation</Select.Option>
              <Select.Option value="SUPPORT">Customer Support</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item name="saleId" label="Link to Booking (Optional)">
            <Select placeholder="Select a booking" allowClear>
              {trips?.map((t) => (
                <Select.Option key={t.id} value={t.id}>
                  {t.reference} {t.pnr ? `(PNR ${t.pnr})` : ''}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          <Form.Item name="subject" label="Subject (Optional)">
            <Input placeholder="e.g. Question about flight baggage allowance" maxLength={150} />
          </Form.Item>

          <Form.Item
            name="message"
            label="Message"
            rules={[{ required: true, message: 'Please enter your message' }]}
          >
            <Input.TextArea
              rows={4}
              placeholder="Describe your inquiry or request in detail…"
              maxLength={3000}
              showCount
            />
          </Form.Item>

          {createMutation.isError && (
            <Alert
              type="error"
              showIcon
              message="Failed to start conversation. Please try again."
              style={{ marginBottom: 16 }}
            />
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={createMutation.isPending} icon={<SendOutlined />}>
              Start Conversation
            </Button>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
