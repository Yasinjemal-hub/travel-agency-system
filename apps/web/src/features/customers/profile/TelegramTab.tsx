import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useTelegramMessages } from '../api';
import type { CustomerDetail } from '../types';
import TelegramLink from './TelegramLink';
import ModuleEmpty, { QueryError } from './ModuleEmpty';

export default function TelegramTab({ c }: { c: CustomerDetail }) {
  const messages = useTelegramMessages(c.id);
  const items = messages.data?.pages.flatMap((p) => p.items) ?? [];
  const tg = c.telegramStatus;
  const chat = c.telegramChats.find((t) => t.status === 'active');

  return (
    <div className="space-y-4">
      <dl className="grid gap-3 rounded-lg border bg-muted/30 p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Status</dt>
          <dd className="mt-0.5 inline-flex items-center gap-1.5 font-medium">
            <span className={cn('size-2 rounded-full', tg.isLinked ? 'bg-success' : 'bg-slate-400')} aria-hidden />
            {tg.isLinked ? 'Linked' : 'Not linked'}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Username</dt>
          <dd className="mt-0.5 font-medium">{tg.isLinked && tg.username ? `@${tg.username}` : '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Linked since</dt>
          <dd className="mt-0.5 font-medium">{formatDate(chat?.linkedAt)}</dd>
        </div>
      </dl>
      <TelegramLink c={c} />

      {messages.isPending ? (
        <div aria-busy className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : messages.isError ? (
        <QueryError message={(messages.error as Error).message} onRetry={() => messages.refetch()} />
      ) : items.length === 0 ? (
        <ModuleEmpty
          title={tg.isLinked ? 'No messages yet' : 'Telegram is not linked'}
          description={tg.isLinked ? 'Messages sent to or received from this customer on Telegram appear here.' : 'Once the customer links their Telegram account, their conversation with the agency appears here.'}
        />
      ) : (
        <>
          <ul className="space-y-3">
            {items.map((m) => {
              const inbound = m.direction === 'INBOUND';
              return (
                <li key={m.id} className={cn('max-w-[85%] rounded-xl border p-3', inbound ? 'bg-card' : 'ml-auto border-blue-200 bg-blue-50')}>
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{inbound ? 'Customer' : 'Agency'}</span>
                    {m.status && <span className="rounded bg-muted px-1.5 py-0.5">{m.status.toLowerCase()}</span>}
                    <span>{formatDateTime(m.timestamp)}</span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{m.text}</p>
                </li>
              );
            })}
          </ul>
          {messages.hasNextPage && (
            <Button variant="outline" onClick={() => messages.fetchNextPage()} disabled={messages.isFetchingNextPage}>
              {messages.isFetchingNextPage && <Loader2 className="size-4 animate-spin" />} Load older messages
            </Button>
          )}
        </>
      )}
    </div>
  );
}
