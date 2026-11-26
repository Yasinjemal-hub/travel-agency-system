import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Clock, Headset, Inbox, Info, Link2, Loader2, MessageSquare, RefreshCw, Search, Send, UserPlus, UserRound } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { toneClass } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, streamStaffEvents } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatCalendarDate, formatDateTime, isoToEatParts } from '@/lib/format';
import { can, type Role } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { CASE_STATUS, type CaseStatus } from '@/lib/workflow';
import { Field, StaffCombobox, useStaff } from '../shared/records';

const TOPICS: Record<string, { label: string; color: string }> = {
  GENERAL_INQUIRY: { label: 'General inquiry', color: 'blue' },
  BOOKING: { label: 'Booking', color: 'cyan' },
  PAYMENT: { label: 'Payment', color: 'green' },
  VISA: { label: 'Visa', color: 'purple' },
  FLIGHT: { label: 'Flight', color: 'geekblue' },
  HOTEL: { label: 'Hotel', color: 'orange' },
  SUPPORT: { label: 'Support', color: 'magenta' },
};
const STATUSES: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Open', color: 'blue' },
  PENDING: { label: 'Pending', color: 'gold' },
  RESOLVED: { label: 'Resolved', color: 'green' },
  CLOSED: { label: 'Closed', color: 'default' },
};
/** Staff who can work customer conversations (finance can read them only). */
const CONVERSATION_ROLES: readonly Role[] = ['SALES_AGENT', 'SUPPORT_AGENT', 'MANAGER', 'ADMIN'];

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
  customer: { id: string; fullName: string; phone: string; email: string | null; telegramChats?: Array<{ id: string; username: string | null; firstName: string | null }> };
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
  telegramDeliveryStatus?: 'NOT_APPLICABLE' | 'QUEUED' | 'SENT' | 'FAILED';
  readAt: string | null;
  createdAt: string;
  clientTempId?: string;
  user?: { id: string; name: string; role: string };
}

interface ConversationDetail extends ConversationItem {
  messages: MessageItem[];
}

interface Stats {
  openCount: number;
  pendingCount: number;
  assignedToMe: number;
  unreadTotal: number;
}

function Pill({ meta, className }: { meta: { label: string; color: string }; className?: string }) {
  return <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass(meta.color), className)}>{meta.label}</span>;
}
const topicOf = (t: string) => TOPICS[t] ?? { label: t, color: 'blue' };
const statusOf = (s: string) => STATUSES[s] ?? { label: s, color: 'default' };
const options = (r: Record<string, { label: string }>) => Object.entries(r).map(([value, m]) => ({ value, label: m.label }));

export default function ConversationsInboxPage() {
  const { id: paramId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canUpdate = can(user?.role, 'CONVERSATIONS', 'UPDATE');

  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? null);
  const [replyText, setReplyText] = useState('');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | undefined>('OPEN');
  const [assigned, setAssigned] = useState<string | undefined>();
  const [topic, setTopic] = useState<string | undefined>();
  const [assigning, setAssigning] = useState(false);
  const [linking, setLinking] = useState(false);
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (paramId) setSelectedId(paramId);
  }, [paramId]);
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  const stats = useQuery({ queryKey: ['conversations', 'stats'], queryFn: () => apiFetch<Stats>('/conversations/stats') });
  const list = useQuery({
    queryKey: ['conversations', 'list', status, assigned, topic, search],
    queryFn: ({ signal }) => apiFetch<{ items: ConversationItem[]; total: number }>('/conversations', { query: { status, assignedTo: assigned, topic, search: search || undefined, limit: 50 }, signal }),
  });
  const conversations = list.data?.items ?? [];

  useEffect(() => {
    if (!selectedId && conversations.length > 0 && window.matchMedia('(min-width: 1024px)').matches) setSelectedId(conversations[0].id);
  }, [conversations, selectedId]);

  const detail = useQuery({
    queryKey: ['conversations', 'detail', selectedId],
    queryFn: () => apiFetch<ConversationDetail>(`/conversations/${selectedId}`),
    enabled: Boolean(selectedId),
  });
  const active = detail.data;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [active?.messages]);

  const { refetch: refetchList } = list;
  const { refetch: refetchStats } = stats;
  const { refetch: refetchDetail } = detail;

  // Live updates for the open conversation.
  useEffect(() => {
    if (!selectedId) return;
    return streamStaffEvents(`/conversations/${selectedId}/stream`, (event) => {
      if (event.type === 'message.created') {
        qc.setQueryData(['conversations', 'detail', selectedId], (old: ConversationDetail | null | undefined) => {
          if (!old) return old;
          const exists = old.messages.some((m) => m.id === event.data?.message?.id || (m.clientTempId && m.clientTempId === event.data?.message?.clientTempId));
          return exists ? old : { ...old, messages: [...old.messages, event.data.message] };
        });
        refetchList();
        refetchStats();
      } else if (event.type === 'conversation.updated' || event.type === 'message.read') {
        refetchDetail();
        refetchList();
        refetchStats();
      }
    });
  }, [selectedId, qc, refetchDetail, refetchList, refetchStats]);

  // Inbox-wide notifications (new conversations, messages elsewhere).
  useEffect(
    () =>
      streamStaffEvents('/conversations/inbox/stream', () => {
        refetchList();
        refetchStats();
      }),
    [refetchList, refetchStats],
  );

  const refreshAll = () => {
    refetchDetail();
    refetchList();
    refetchStats();
  };

  const reply = useMutation({
    mutationFn: (text: string) =>
      apiFetch<MessageItem>(`/conversations/${selectedId}/messages`, { method: 'POST', body: { body: text, clientTempId: `agent_${Date.now()}_${Math.random().toString(36).substring(2, 7)}` } }),
    onMutate: (text) => {
      setReplyText('');
      const temp: MessageItem = {
        id: `temp_${Date.now()}`,
        senderType: 'AGENT',
        channel: 'PORTAL',
        body: text,
        telegramDeliveryStatus: active?.customer?.telegramChats?.[0] ? 'QUEUED' : 'NOT_APPLICABLE',
        readAt: null,
        createdAt: new Date().toISOString(),
        user: { id: user?.id ?? '', name: user?.name ?? 'Agent', role: user?.role ?? '' },
      };
      qc.setQueryData(['conversations', 'detail', selectedId], (old: ConversationDetail | null | undefined) => (old ? { ...old, messages: [...old.messages, temp] } : old));
      return { temp, text };
    },
    onError: (e, _t, ctx) => {
      qc.setQueryData(['conversations', 'detail', selectedId], (old: ConversationDetail | null | undefined) => (old && ctx ? { ...old, messages: old.messages.filter((m) => m.id !== ctx.temp.id) } : old));
      if (ctx) setReplyText((cur) => cur || ctx.text);
      toast.error(errorText(e, 'The reply was not sent. Please try again.'));
    },
    onSuccess: () => {
      refetchDetail();
      refetchList();
    },
  });

  const changeStatus = useMutation({
    mutationFn: (s: string) => apiFetch(`/conversations/${selectedId}/status`, { method: 'PATCH', body: { status: s } }),
    onSuccess: (_r, s) => {
      toast.success(`Conversation marked ${statusOf(s).label.toLowerCase()}`);
      refreshAll();
    },
    onError: (e) => toast.error(errorText(e, 'Could not change the status.')),
  });

  const sendReply = () => {
    const text = replyText.trim();
    if (!text || !selectedId || reply.isPending) return;
    reply.mutate(text);
  };
  const open = (id: string) => {
    setSelectedId(id);
    navigate(`/inbox/${id}`, { replace: true });
  };
  const linkedTelegram = active?.customer?.telegramChats?.[0];
  const threadOnPhone = !!paramId;
  const filtered = !!(search || status !== 'OPEN' || assigned || topic);

  return (
    <>
      <PageHeader
        title="Agent inbox"
        subtitle="Two-way messages with customers, across the customer portal and linked Telegram accounts."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Agent inbox' }]}
        actions={
          <Button variant="outline" onClick={refreshAll}>
            <RefreshCw className={cn('size-4', (list.isFetching || stats.isFetching) && 'animate-spin')} /> Refresh
          </Button>
        }
      />

      <section aria-label="Inbox summary" className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Open conversations" value={stats.data?.openCount} icon={<Inbox className="size-5" />} />
        <StatCard label="Pending responses" value={stats.data?.pendingCount} tone="warning" icon={<Clock className="size-5" />} />
        <StatCard label="Assigned to me" value={stats.data?.assignedToMe} tone="success" icon={<UserRound className="size-5" />} />
        <StatCard label="Unread messages" value={stats.data?.unreadTotal} tone="accent" icon={<MessageSquare className="size-5" />} />
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Conversation list */}
        <section aria-label="Conversations" className={cn('flex min-h-[32rem] flex-col overflow-hidden rounded-xl border bg-card shadow-card lg:h-[calc(100svh-19rem)]', threadOnPhone && 'hidden lg:flex')}>
          <div role="search" className="space-y-2 border-b bg-surface-muted p-3">
            <div className="relative">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input aria-label="Search conversations" placeholder="Search name, phone, reference or message" value={searchText} maxLength={100} onChange={(e) => setSearchText(e.target.value)} className="bg-card pl-9" />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <FilterSelect label="Status" anyLabel="Any status" value={status} options={options(STATUSES)} onChange={setStatus} />
              <FilterSelect
                label="Assigned to"
                anyLabel="Anyone"
                value={assigned}
                options={[
                  { value: 'me', label: 'Assigned to me' },
                  { value: 'unassigned', label: 'Unassigned' },
                ]}
                onChange={setAssigned}
              />
              <FilterSelect label="Topic" anyLabel="Any topic" value={topic} options={options(TOPICS)} onChange={setTopic} />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2" aria-busy={list.isFetching || undefined}>
            {list.isLoading ? (
              <div className="space-y-2 p-1">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-20 w-full" />
                ))}
              </div>
            ) : list.isError ? (
              <ErrorState title="Could not load conversations" error={list.error} onRetry={() => list.refetch()} />
            ) : conversations.length === 0 ? (
              <EmptyState icon={<Inbox className="size-6" />} title={filtered ? 'No conversations match these filters' : 'No open conversations'} />
            ) : (
              <ul aria-label="Conversation list" className="space-y-1.5">
                {conversations.map((c) => {
                  const selected = c.id === selectedId;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => open(c.id)}
                        aria-current={selected || undefined}
                        className={cn('w-full rounded-lg border p-3 text-left transition-colors hover:bg-accent', selected ? 'border-blue-200 bg-blue-50' : 'border-transparent')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={cn('truncate text-sm font-semibold', selected && 'text-primary')}>{c.customer.fullName}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{formatCalendarDate(c.lastMessageAt)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-muted-foreground">{c.reference}</span>
                          <Pill meta={topicOf(c.topic)} />
                          <Pill meta={statusOf(c.status)} />
                          {!!c.customer.telegramChats?.length && <Pill meta={{ label: 'Telegram', color: 'cyan' }} />}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{c.lastMessagePreview || c.subject || 'No messages'}</span>
                          {c.agentUnreadCount > 0 && (
                            <span className="shrink-0 rounded-full bg-destructive px-1.5 text-xs font-semibold text-white tabular-nums" aria-label={`${c.agentUnreadCount} unread`}>
                              {c.agentUnreadCount}
                            </span>
                          )}
                        </div>
                        {c.assignee && <div className="mt-1 text-xs text-muted-foreground">Assigned: {c.assignee.name}</div>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Thread */}
        <section aria-label="Conversation" className={cn('flex min-h-[32rem] flex-col overflow-hidden rounded-xl border bg-card shadow-card lg:h-[calc(100svh-19rem)]', !threadOnPhone && 'hidden lg:flex')}>
          {detail.isLoading ? (
            <div aria-busy className="space-y-3 p-4">
              <Skeleton className="h-10 w-1/2" />
              <Skeleton className="h-16 w-2/3" />
              <Skeleton className="ml-auto h-16 w-1/2" />
            </div>
          ) : detail.isError ? (
            <ErrorState title="Could not load this conversation" error={detail.error} onRetry={() => detail.refetch()} />
          ) : !active ? (
            <EmptyState icon={<MessageSquare className="size-6" />} title="Select a conversation to start replying" />
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" aria-label="Back to conversations" onClick={() => navigate('/inbox', { replace: true })}>
                      <ArrowLeft className="size-4" />
                    </Button>
                    <Link to={`/customers/${active.customer.id}`} className="font-semibold text-navy hover:underline">
                      {active.customer.fullName}
                    </Link>
                    <span className="text-sm text-muted-foreground">· {active.reference}</span>
                    <Pill meta={topicOf(active.topic)} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {active.customer.phone}
                    {active.customer.email ? ` · ${active.customer.email}` : ''}
                    {linkedTelegram?.username ? ` · Telegram @${linkedTelegram.username}` : ''}
                  </p>
                </div>
                {canUpdate ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={active.status} onValueChange={(s) => changeStatus.mutate(s)} disabled={changeStatus.isPending}>
                      <SelectTrigger size="sm" aria-label="Conversation status" className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {options(STATUSES).map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" onClick={() => setAssigning(true)}>
                      <UserPlus className="size-4" /> {active.assignee ? active.assignee.name : 'Unassigned'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setLinking(true)}>
                      <Link2 className="size-4" /> {active.supportCase ? active.supportCase.reference : 'Link case'}
                    </Button>
                  </div>
                ) : (
                  <Pill meta={statusOf(active.status)} />
                )}
              </div>

              {(active.sale || active.inquiry || active.supportCase) && (
                <div className="flex flex-wrap gap-x-5 gap-y-1 border-b bg-surface-muted px-4 py-2 text-xs">
                  {active.sale && (
                    <span>
                      Booking{' '}
                      <Link to={`/sales/${active.sale.id}`} className="font-semibold text-primary hover:underline">
                        {active.sale.reference}
                      </Link>
                    </span>
                  )}
                  {active.inquiry && (
                    <span>
                      Inquiry{' '}
                      <Link to={`/inquiries/${active.inquiry.id}`} className="font-semibold text-primary hover:underline">
                        {active.inquiry.reference}
                      </Link>
                    </span>
                  )}
                  {active.supportCase && (
                    <span>
                      Support case{' '}
                      <Link to={`/support/${active.supportCase.id}`} className="font-semibold text-primary hover:underline">
                        {active.supportCase.reference}
                      </Link>{' '}
                      ({CASE_STATUS[active.supportCase.status as CaseStatus]?.label ?? active.supportCase.status})
                    </span>
                  )}
                </div>
              )}

              <ol aria-label="Messages" className="flex flex-1 flex-col gap-3 overflow-y-auto bg-surface-muted p-4">
                {active.messages.length === 0 && <li className="m-auto text-sm text-muted-foreground">No messages yet</li>}
                {active.messages.map((m) => {
                  const agent = m.senderType === 'AGENT';
                  return (
                    <li key={m.id} className={cn('flex max-w-full flex-col', agent ? 'items-end' : 'items-start')}>
                      <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                        <span className={cn('grid size-5 place-items-center rounded-full text-white', agent ? 'bg-primary' : 'bg-emerald-600')}>
                          {agent ? <Headset className="size-3" aria-hidden /> : <UserRound className="size-3" aria-hidden />}
                        </span>
                        {agent ? (m.user?.name ?? 'Agent') : m.senderType === 'SYSTEM' ? 'System' : active.customer.fullName}
                        <span className="rounded bg-slate-100 px-1 font-normal text-slate-600">{m.channel === 'TELEGRAM' ? 'Telegram' : 'Portal'}</span>
                      </span>
                      <div className={cn('max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm break-words whitespace-pre-wrap shadow-sm sm:max-w-[78%]', agent ? 'rounded-br-sm bg-navy text-white' : 'rounded-bl-sm border bg-card')}>{m.body}</div>
                      <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <time dateTime={m.createdAt} title={formatDateTime(m.createdAt)}>
                          {isoToEatParts(m.createdAt).time}
                        </time>
                        {agent && m.telegramDeliveryStatus === 'SENT' && <span className="rounded bg-cyan-50 px-1 text-cyan-800">Delivered on Telegram</span>}
                        {agent && m.telegramDeliveryStatus === 'QUEUED' && <span className="rounded bg-amber-50 px-1 text-amber-800">Telegram queued</span>}
                        {agent && m.telegramDeliveryStatus === 'FAILED' && <span className="rounded bg-red-50 px-1 text-red-700">Telegram failed</span>}
                        {agent &&
                          (m.readAt ? <CheckCheck className="size-3.5 text-primary" aria-label={`Read ${formatDateTime(m.readAt)}`} /> : <Check className="size-3.5" aria-label="Not read yet" />)}
                      </span>
                    </li>
                  );
                })}
                <li ref={endRef} aria-hidden />
              </ol>

              {canUpdate && (
                <div className="border-t bg-card p-3">
                  <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Info className="size-3.5 shrink-0" aria-hidden />
                    {linkedTelegram ? 'The customer has a linked Telegram account: your reply appears in the portal and is delivered on Telegram.' : 'The customer has no linked Telegram account: your reply appears in the customer portal.'}
                  </p>
                  <div className="flex items-end gap-2">
                    <Textarea
                      aria-label="Reply to the customer"
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Type your reply (Ctrl+Enter to send)"
                      className="max-h-40 resize-none"
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          sendReply();
                        }
                      }}
                    />
                    <Button onClick={sendReply} disabled={!replyText.trim() || reply.isPending}>
                      {reply.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send reply
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {assigning && active && <AssignDialog c={active} onClose={() => setAssigning(false)} onDone={refreshAll} />}
      {linking && active && <LinkCaseDialog c={active} onClose={() => setLinking(false)} onDone={refreshAll} />}
    </>
  );
}

function AssignDialog({ c, onClose, onDone }: { c: ConversationDetail; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const { allowed: canPickStaff } = useStaff([]);
  const [to, setTo] = useState<string | undefined>(c.assignedTo ?? undefined);
  const [note, setNote] = useState('');
  const assign = useMutation({
    mutationFn: (assignedTo: string | null) => apiFetch(`/conversations/${c.id}/assign`, { method: 'PATCH', body: { assignedTo, ...(note.trim() ? { note: note.trim() } : {}) } }),
    onSuccess: (_r, assignedTo) => {
      toast.success(assignedTo ? (assignedTo === user?.id ? 'You now own this conversation' : 'Conversation assigned') : 'Conversation unassigned');
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorText(e, 'Could not assign the conversation.')),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Assign conversation</DialogTitle>
          <DialogDescription>{c.assignee ? `Currently assigned to ${c.assignee.name}.` : 'Nobody owns this conversation yet.'}</DialogDescription>
        </DialogHeader>
        {canPickStaff ? (
          <Field label="Assign to">{(fid) => <StaffCombobox id={fid} roles={CONVERSATION_ROLES} value={to} onChange={setTo} placeholder="Unassigned" />}</Field>
        ) : (
          <p className="text-sm text-muted-foreground">You can take this conversation yourself{c.assignedTo === user?.id ? ' (it is already yours)' : ''}.</p>
        )}
        <Field label="Note (optional)">{(fid) => <Textarea id={fid} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Instructions for the assignee" />}</Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {canPickStaff ? (
            <Button disabled={assign.isPending || (to ?? null) === (c.assignedTo ?? null)} onClick={() => assign.mutate(to ?? null)}>
              {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} {to ? 'Assign' : 'Unassign'}
            </Button>
          ) : c.assignedTo === user?.id ? (
            <Button variant="outline" disabled={assign.isPending} onClick={() => assign.mutate(null)}>
              Unassign me
            </Button>
          ) : (
            <Button disabled={assign.isPending} onClick={() => assign.mutate(user?.id ?? null)}>
              {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Assign to me
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface CaseOption {
  id: string;
  caseNumber: string;
  subject: string;
  status: CaseStatus;
}

function LinkCaseDialog({ c, onClose, onDone }: { c: ConversationDetail; onClose: () => void; onDone: () => void }) {
  const [caseId, setCaseId] = useState<string>();
  const cases = useQuery({
    queryKey: ['support', 'list', { customerId: c.customer.id, pageSize: 50 }],
    queryFn: ({ signal }) => apiFetch<{ data: CaseOption[] }>('/support-cases', { query: { customerId: c.customer.id, pageSize: 50 }, signal }),
  });
  const link = useMutation({
    mutationFn: (supportCaseId: string) => apiFetch(`/conversations/${c.id}/link-support`, { method: 'POST', body: { supportCaseId } }),
    onSuccess: () => {
      toast.success('Support case linked');
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorText(e, 'Could not link the case.')),
  });
  const list = cases.data?.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link to a support case</DialogTitle>
          <DialogDescription>Cases of {c.customer.fullName}.</DialogDescription>
        </DialogHeader>
        {cases.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : cases.isError ? (
          <ErrorState title="Could not load the cases" error={cases.error} onRetry={() => cases.refetch()} />
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This customer has no support cases.{' '}
            <Link to={`/support/new?customerId=${c.customer.id}`} className="text-primary hover:underline">
              Open one
            </Link>
            .
          </p>
        ) : (
          <Field label="Support case">
            {(fid) => (
              <Select value={caseId} onValueChange={setCaseId}>
                <SelectTrigger id={fid} className="w-full">
                  <SelectValue placeholder="Choose a case" />
                </SelectTrigger>
                <SelectContent>
                  {list.map((sc) => (
                    <SelectItem key={sc.id} value={sc.id}>
                      {sc.caseNumber} · {sc.subject} ({CASE_STATUS[sc.status]?.label ?? sc.status})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!caseId || link.isPending} onClick={() => caseId && link.mutate(caseId)}>
            {link.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Link case
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
