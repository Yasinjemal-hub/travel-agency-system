import { Empty, Typography } from 'antd';
import type { ReactNode } from 'react';

/** Consistent empty state for tabs whose backing module has no data (or is not built yet). */
export default function ModuleEmpty({ title, description, extra }: { title: string; description: string; extra?: ReactNode }) {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={
        <div>
          <Typography.Text strong>{title}</Typography.Text>
          <div>
            <Typography.Text type="secondary">{description}</Typography.Text>
          </div>
        </div>
      }
      style={{ padding: '24px 0' }}
    >
      {extra}
    </Empty>
  );
}

export function QueryError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={<Typography.Text type="danger">{message}</Typography.Text>}
      style={{ padding: '24px 0' }}
    >
      <a onClick={onRetry}>Try again</a>
    </Empty>
  );
}
