import { Badge, Button, Descriptions, List, Skeleton, Space, Tag, Typography } from 'antd';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useTelegramMessages } from '../api';
import type { CustomerDetail } from '../types';
import ModuleEmpty, { QueryError } from './ModuleEmpty';

export default function TelegramTab({ c }: { c: CustomerDetail }) {
  const messages = useTelegramMessages(c.id);
  const items = messages.data?.pages.flatMap((p) => p.items) ?? [];
  const tg = c.telegramStatus;
  const chat = c.telegramChats.find((t) => t.status === 'active');

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Descriptions size="small" column={{ xs: 1, sm: 3 }} bordered>
        <Descriptions.Item label="Status">
          {tg.isLinked ? <Badge status="success" text="Linked" /> : <Badge status="default" text="Not linked" />}
        </Descriptions.Item>
        <Descriptions.Item label="Username">{tg.isLinked && tg.username ? `@${tg.username}` : '—'}</Descriptions.Item>
        <Descriptions.Item label="Linked since">{formatDate(chat?.linkedAt)}</Descriptions.Item>
      </Descriptions>

      {messages.isPending ? (
        <Skeleton active />
      ) : messages.isError ? (
        <QueryError message={(messages.error as Error).message} onRetry={() => messages.refetch()} />
      ) : items.length === 0 ? (
        <ModuleEmpty
          title={tg.isLinked ? 'No messages yet' : 'Telegram is not linked'}
          description={
            tg.isLinked
              ? 'Messages sent to or received from this customer on Telegram will appear here.'
              : 'Once the customer links their Telegram account, their conversation with the agency will appear here.'
          }
        />
      ) : (
        <>
          <List
            itemLayout="vertical"
            dataSource={items}
            renderItem={(m) => (
              <List.Item key={m.id} style={{ paddingInline: 0 }}>
                <Space size="small" wrap>
                  <Tag color={m.direction === 'INBOUND' ? 'blue' : 'green'}>{m.direction === 'INBOUND' ? 'Customer' : 'Agency'}</Tag>
                  {m.status && <Tag>{m.status.toLowerCase()}</Tag>}
                  <Typography.Text type="secondary">{formatDateTime(m.timestamp)}</Typography.Text>
                </Space>
                <Typography.Paragraph style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{m.text}</Typography.Paragraph>
              </List.Item>
            )}
          />
          {messages.hasNextPage && (
            <Button onClick={() => messages.fetchNextPage()} loading={messages.isFetchingNextPage}>
              Load older messages
            </Button>
          )}
        </>
      )}
    </Space>
  );
}
