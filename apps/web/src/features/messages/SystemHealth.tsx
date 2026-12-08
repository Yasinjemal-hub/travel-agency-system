import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/app/States';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Status {
  providers: { channel: string; name: string; enabled: boolean; ok: boolean; detail?: string }[];
  events: { failed: number; pending: number };
  customerMessages: { failed: number; queued: number; oldestQueuedAt: string | null };
  staffExternal: { failed: number; pending: number };
}
interface Queues {
  queue: { running: boolean };
  recentFailures: { id: string; name: string; retryCount: number; failedAt: string | null }[];
}

/** LOG-01: providers, backlogs and failed background jobs, for the administrator. */
export default function SystemHealth() {
  const status = useQuery({ queryKey: ['integrations', 'status'], queryFn: ({ signal }) => apiFetch<Status>('/integrations/status', { signal }), refetchInterval: 30_000 });
  const queues = useQuery({ queryKey: ['integrations', 'queues'], queryFn: ({ signal }) => apiFetch<Queues>('/integrations/queues', { signal }), refetchInterval: 30_000 });
  if (status.isError || queues.isError) {
    return (
      <ErrorState
        title="Could not load the system status"
        error={status.error ?? queues.error}
        onRetry={() => {
          void status.refetch();
          void queues.refetch();
        }}
      />
    );
  }
  if (!status.data || !queues.data) return <Skeleton aria-busy className="h-60 w-full rounded-xl" />;
  const s = status.data;
  const line = (label: string, ok: boolean, detail: string) => (
    <li key={label} className="flex items-center justify-between gap-4 py-2.5 text-sm">
      <span className="flex items-center gap-2">
        <span aria-hidden className={cn('size-2 rounded-full', ok ? 'bg-success' : 'bg-destructive')} /> {label}
      </span>
      <span className={cn(ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>{detail}</span>
    </li>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <section aria-labelledby="h-services" className="rounded-xl border bg-card p-5 shadow-card">
        <h2 id="h-services" className="mb-2 text-base font-semibold text-navy">
          Services and queues
        </h2>
        <ul className="divide-y">
          {s.providers.map((p) => line(`${p.channel === 'TELEGRAM' ? 'Telegram' : 'E-mail'} (${p.name})`, p.ok, p.ok ? 'Working' : (p.detail ?? 'Not working')))}
          {line('Background jobs', queues.data.queue.running, queues.data.queue.running ? 'Running' : 'Not running')}
          {line('Customer messages', s.customerMessages.failed === 0, `${s.customerMessages.queued} waiting, ${s.customerMessages.failed} failed`)}
          {line('Staff notifications', s.staffExternal.failed === 0, `${s.staffExternal.pending} waiting, ${s.staffExternal.failed} failed`)}
          {line('System events', s.events.failed === 0, `${s.events.pending} waiting, ${s.events.failed} failed`)}
        </ul>
      </section>
      <section aria-labelledby="h-jobs" className="rounded-xl border bg-card p-5 shadow-card">
        <h2 id="h-jobs" className="mb-2 text-base font-semibold text-navy">
          Failed background jobs
        </h2>
        {queues.data.recentFailures.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No failed jobs.</p>
        ) : (
          <ul className="divide-y text-sm">
            {queues.data.recentFailures.map((f) => (
              <li key={f.id} className="flex justify-between gap-4 py-2.5">
                <span className="font-mono">{f.name}</span>
                <span className="text-muted-foreground">
                  {formatDateTime(f.failedAt)} · {f.retryCount} retries
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
