import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Megaphone, RefreshCw, RotateCcw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { DatePicker } from '@/components/app/DatePickers';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { StatusBadge } from '@/components/app/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Forbidden from '@/layout/Forbidden';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { readListQuery, writeListQuery } from '@/lib/listQuery';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { TEMPLATE_TYPE_LABELS } from '../admin/api';
import BroadcastDialog from './BroadcastDialog';
import { DELIVERY_STATUS, failureText, type DeliveryStatus } from './delivery';
import SystemHealth from './SystemHealth';

interface MessageRow {
  id: string;
  type: string;
  channel: 'TELEGRAM' | 'EMAIL';
  status: DeliveryStatus;
  subject: string | null;
  body: string;
  scheduledFor: string | null;
  sentAt: string | null;
  attempts: number;
  failureKind: string | null;
  error: string | null;
  telegramMessageId: string | null;
  createdAt: string;
  customer: { id: string; fullName: string } | null;
  sentBy: { id: string; name: string } | null;
  canRetry: boolean;
}

interface BroadcastRow {
  id: string;
  title: string;
  body: string;
  recipientCount: number;
  queuedCount: number;
  noChatCount: number;
  optedOutCount: number;
  createdAt: string;
  creator: { name: string } | null;
  delivery: { waiting: number; sent: number; failed: number; skipped: number };
}

interface Params {
  q?: string;
  status?: DeliveryStatus;
  type?: string;
  channel?: string;
  from?: string;
  to?: string;
  broadcastId?: string;
  page?: number;
  pageSize?: number;
}
const KEYS = ['q', 'status', 'type', 'channel', 'from', 'to', 'broadcastId', 'page', 'pageSize'] as const;
const STATUS_OPTIONS = (Object.keys(DELIVERY_STATUS) as DeliveryStatus[]).map((s) => ({ value: s, label: DELIVERY_STATUS[s].label }));
const TYPE_OPTIONS = Object.entries(TEMPLATE_TYPE_LABELS).map(([value, label]) => ({ value, label }));

/** TG-07 broadcasts, TG-08 message history, TG-09 manual retry, LOG-01 failed jobs. Administrators and managers. */
export default function MessagesPage() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [composing, setComposing] = useState(false);
  const tab = ['broadcasts', 'system'].includes(sp.get('tab') ?? '') ? sp.get('tab')! : 'history';
  if (!can(user?.role, 'INTEGRATIONS', 'READ')) return <Forbidden />;
  return (
    <>
      <PageHeader
        title="Messages"
        subtitle="Everything sent to customers, and what could not be delivered."
        actions={
          can(user?.role, 'BROADCASTS', 'EXECUTE') && (
            <Button onClick={() => setComposing(true)}>
              <Megaphone className="size-4" /> New broadcast
            </Button>
          )
        }
      />
      <Tabs value={tab} onValueChange={(t) => setSp(t === 'history' ? {} : { tab: t })}>
        <TabsList>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="broadcasts">Broadcasts</TabsTrigger>
          <TabsTrigger value="system">System health</TabsTrigger>
        </TabsList>
        <TabsContent value="history" className="pt-4">
          <History />
        </TabsContent>
        <TabsContent value="broadcasts" className="pt-4">
          <Broadcasts />
        </TabsContent>
        <TabsContent value="system" className="pt-4">
          <SystemHealth />
        </TabsContent>
      </Tabs>
      {composing && (
        <BroadcastDialog
          onClose={(sent) => {
            setComposing(false);
            if (sent) setSp({ tab: 'broadcasts' });
          }}
        />
      )}
    </>
  );
}

function History() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readListQuery<Params>(sp, KEYS, ['page', 'pageSize']), [sp]);
  const { page = 1, pageSize = 20 } = params;
  const list = useQuery({
    queryKey: ['messages', params],
    queryFn: ({ signal }) => apiFetch<{ data: MessageRow[]; total: number }>('/messages', { query: { ...params, pageSize }, signal }),
    placeholderData: keepPreviousData,
  });
  const retry = useMutation({
    mutationFn: (id: string) => apiFetch(`/integrations/deliveries/customer/${id}/retry`, { method: 'POST' }),
    onSuccess: () => toast.success('Queued again'),
    onError: (e) => toast.error(errorText(e, 'Could not retry the message.')),
    onSettled: () => qc.invalidateQueries({ queryKey: ['messages'] }),
  });
  const update = (patch: Partial<Params>) => setSp(writeListQuery({ ...params, page: undefined, ...patch }), { replace: true });

  const status = (m: MessageRow) => (
    <div>
      <StatusBadge value={m.status} table={DELIVERY_STATUS} />
      <div className="mt-1 text-xs text-muted-foreground">
        {m.status === 'SENT' ? formatDateTime(m.sentAt) : m.status === 'QUEUED' && m.scheduledFor ? `for ${formatDateTime(m.scheduledFor)}` : failureText(m.failureKind)}
      </div>
    </div>
  );
  const retryButton = (m: MessageRow) =>
    m.canRetry && can(user?.role, 'INTEGRATIONS', 'UPDATE') ? (
      <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(m.id)}>
        <RotateCcw className="size-4" /> Retry
      </Button>
    ) : null;
  const customer = (m: MessageRow) =>
    m.customer ? (
      <Link to={`/customers/${m.customer.id}`} className="font-medium text-primary hover:underline">
        {m.customer.fullName}
      </Link>
    ) : (
      '—'
    );

  const message = (m: MessageRow) => (
    <details className="max-w-md text-sm">
      <summary className="cursor-pointer">
        {TEMPLATE_TYPE_LABELS[m.type] ?? m.type} <span className="text-xs text-muted-foreground">({m.channel === 'EMAIL' ? 'e-mail' : 'Telegram'})</span>
      </summary>
      <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{m.body}</p>
      {m.telegramMessageId && <p className="mt-2 text-xs text-muted-foreground">Telegram message ID: {m.telegramMessageId}</p>}
      {m.error && m.error !== m.failureKind && <p className="mt-2 text-xs break-words text-destructive">Error: {m.error}</p>}
    </details>
  );

  const columns: ColumnDef<MessageRow>[] = [
    { id: 'createdAt', header: 'Date', cell: ({ row: { original: m } }) => <span className="whitespace-nowrap">{formatDateTime(m.createdAt)}</span> },
    { id: 'customer', header: 'Customer', cell: ({ row: { original: m } }) => customer(m) },
    {
      id: 'message',
      header: 'Message',
      cell: ({ row: { original: m } }) => message(m),
    },
    { id: 'status', header: 'Status', cell: ({ row: { original: m } }) => status(m) },
    { id: 'attempts', header: 'Attempts', meta: { align: 'center' }, cell: ({ row: { original: m } }) => m.attempts },
    { id: 'sentBy', header: 'Sent by', cell: ({ row: { original: m } }) => m.sentBy?.name ?? 'System' },
    { id: 'retry', header: '', cell: ({ row: { original: m } }) => retryButton(m) },
  ];

  return (
    <>
      <FilterBar
        search={{ value: params.q ?? '', onChange: (q) => update({ q: q || undefined }), placeholder: 'Customer name or phone' }}
        onClear={() => setSp({}, { replace: true })}
        canClear={KEYS.some((k) => k !== 'page' && k !== 'pageSize' && params[k])}
      >
        <FilterSelect label="Status" anyLabel="Any status" value={params.status} options={STATUS_OPTIONS} onChange={(v) => update({ status: v as DeliveryStatus | undefined })} />
        <FilterSelect label="Type" anyLabel="Any type" value={params.type} options={TYPE_OPTIONS} onChange={(v) => update({ type: v })} />
        <FilterSelect
          label="Channel"
          anyLabel="Any channel"
          value={params.channel}
          options={[
            { value: 'TELEGRAM', label: 'Telegram' },
            { value: 'EMAIL', label: 'E-mail' },
          ]}
          onChange={(v) => update({ channel: v })}
        />
        <DatePicker value={params.from} onChange={(v) => update({ from: v })} placeholder="From date" />
        <DatePicker value={params.to} min={params.from} onChange={(v) => update({ to: v })} placeholder="To date" />
      </FilterBar>
      {params.broadcastId && <p className="mb-3 text-sm text-muted-foreground">Showing one broadcast. Clear the filters to see every message.</p>}
      <DataTable<MessageRow>
        label="Messages"
        columns={columns}
        data={list.data?.data}
        total={list.data?.total ?? 0}
        page={page}
        pageSize={pageSize}
        sorting={[]}
        onChange={(n) => update({ page: n.page, ...(n.pageSize ? { pageSize: n.pageSize } : {}) })}
        loading={list.isFetching}
        error={list.isError ? list.error : undefined}
        onRetry={() => list.refetch()}
        empty={<EmptyState title="No messages found" />}
        mobileCard={(m) => (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <div>
                {customer(m)}
                <div className="text-xs text-muted-foreground">
                  {formatDateTime(m.createdAt)} · Attempts: {m.attempts}
                </div>
              </div>
              {status(m)}
            </div>
            {message(m)}
            {retryButton(m)}
          </div>
        )}
      />
    </>
  );
}

function Broadcasts() {
  const [, setSp] = useSearchParams();
  const list = useQuery({
    queryKey: ['messages', 'broadcasts'],
    queryFn: ({ signal }) => apiFetch<{ data: BroadcastRow[]; total: number }>('/broadcasts', { query: { pageSize: 50 }, signal }),
    // progress is visible while copies are still going out
    refetchInterval: (q) => (q.state.data?.data.some((b) => b.delivery.waiting) ? 5000 : false),
  });
  if (list.isPending) return <Skeleton aria-busy className="h-40 w-full rounded-xl" />;
  if (list.isError) return <ErrorState title="Could not load the broadcasts" error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data.data.length) return <EmptyState icon={<Megaphone className="size-5" />} title="No broadcasts yet" />;
  return (
    <>
      <div className="mb-3 flex items-center justify-between text-sm text-muted-foreground">
        <span>{list.data.total > 50 ? `The latest 50 of ${list.data.total}` : ''}</span>
        <Button variant="outline" size="icon" aria-label="Refresh broadcasts" onClick={() => list.refetch()}>
          <RefreshCw className={cn('size-4', list.isFetching && 'animate-spin')} />
        </Button>
      </div>
      <ul className="space-y-3">
        {list.data.data.map((b) => (
          <li key={b.id} className="rounded-xl border bg-card p-4 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="font-semibold">{b.title}</div>
                <div className="text-xs text-muted-foreground">
                  {formatDateTime(b.createdAt)}
                  {b.creator ? ` by ${b.creator.name}` : ''}
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSp({ broadcastId: b.id })}>
                See messages
              </Button>
            </div>
            <p className="mt-2 line-clamp-3 text-sm whitespace-pre-wrap">{b.body}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              <b className="text-foreground">{b.delivery.sent}</b> of {b.queuedCount} sent · {b.delivery.waiting} waiting ·{' '}
              <span className={cn(b.delivery.failed > 0 && 'font-medium text-destructive')}>{b.delivery.failed} failed</span> · {b.delivery.skipped} skipped
              {b.noChatCount || b.optedOutCount ? ` · not reachable: ${b.noChatCount} without Telegram, ${b.optedOutCount} opted out` : ''}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
