import { Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { TelegramFile } from '../../shared/TelegramFile';
import { useTimeline } from '../api';
import { describeTimelineItem, type TimelineView } from '../timeline';
import ModuleEmpty, { QueryError } from './ModuleEmpty';

const DOT: Record<TimelineView['color'], string> = {
  blue: 'bg-primary',
  green: 'bg-success',
  red: 'bg-destructive',
  gray: 'bg-slate-400',
  orange: 'bg-warning',
};

export default function TimelineTab({ customerId }: { customerId: string }) {
  const q = useTimeline(customerId);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isPending)
    return (
      <div aria-busy className="space-y-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  if (q.isError) return <QueryError message={(q.error as Error).message} onRetry={() => q.refetch()} />;
  if (!items.length) return <ModuleEmpty title="No activity yet" description="Everything that happens with this customer is listed here, newest first." />;
  return (
    <div className="space-y-4">
      <ol className="relative ml-1.5 border-l pl-6">
        {items.map((item, i) => {
          const v = describeTimelineItem(item);
          return (
            <li key={`${item.timestamp}-${i}`} className="relative pb-5 last:pb-0">
              <span className={cn('absolute top-1.5 -left-[31px] size-2.5 rounded-full ring-4 ring-card', DOT[v.color])} aria-hidden />
              <p className="flex items-center gap-1.5 font-medium">
                {v.title}
                {v.internal && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800">
                    <Lock className="size-3" aria-hidden /> Internal
                  </span>
                )}
              </p>
              {v.detail && <p className="text-sm text-muted-foreground">{v.detail}</p>}
              {item.type === 'TELEGRAM_INCOMING' && item.data.file && <TelegramFile file={item.data.file} />}
              <p className="text-xs text-muted-foreground">{formatDateTime(item.timestamp)}</p>
            </li>
          );
        })}
      </ol>
      {q.hasNextPage && (
        <Button variant="outline" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {q.isFetchingNextPage && <Loader2 className="size-4 animate-spin" />} Load older activity
        </Button>
      )}
    </div>
  );
}
