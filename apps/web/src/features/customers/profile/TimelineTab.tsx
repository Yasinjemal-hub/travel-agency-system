import { Button, Skeleton, Tag, Timeline, Typography } from 'antd';
import { formatDateTime } from '../../../lib/format';
import { useTimeline } from '../api';
import { describeTimelineItem } from '../timeline';
import ModuleEmpty, { QueryError } from './ModuleEmpty';

/** Chronological activity feed, newest first. Internal change history is only present for roles the API allows. */
export default function TimelineTab({ customerId }: { customerId: string }) {
  const q = useTimeline(customerId);
  if (q.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (q.isError) return <QueryError message={(q.error as Error).message} onRetry={() => q.refetch()} />;

  const items = q.data.pages.flatMap((p) => p.items);
  if (!items.length) return <ModuleEmpty title="No activity yet" description="Activity for this customer will appear here." />;

  return (
    <>
      <Timeline
        style={{ marginTop: 8 }}
        items={items.map((item, i) => {
          const v = describeTimelineItem(item);
          return {
            key: `${item.type}-${item.data.id ?? i}`,
            color: v.color,
            children: (
              <div>
                <Typography.Text strong>{v.title}</Typography.Text>
                {v.internal && (
                  <Tag style={{ marginLeft: 8 }} bordered={false}>
                    internal
                  </Tag>
                )}
                {v.detail && (
                  <div>
                    <Typography.Text type="secondary">{v.detail}</Typography.Text>
                  </div>
                )}
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {formatDateTime(item.timestamp)}
                </Typography.Text>
              </div>
            ),
          };
        })}
      />
      {q.hasNextPage && (
        <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Load older activity
        </Button>
      )}
    </>
  );
}
