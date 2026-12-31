import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Clock, ExternalLink, Inbox, Link2, Loader2, Mail, MessageSquare, PanelRightClose, PanelRightOpen, Phone, Plane, RefreshCw, Search, Send, UserPlus, UserRound } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { CHAT_BACKDROP, ChatAvatar, Composer, DaySeparator, TopicIcon, bubbleClass, layoutMessages, relativeStamp } from '@/components/chat/ChatKit';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { toneClass } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { PORTAL_ENABLED } from '@/lib/portal';
import { apiFetch, streamStaffEvents } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatCalendarDate, formatDateTime, isoToEatParts } from '@/lib/format';
import { can, type Role } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { CASE_STATUS, type CaseStatus } from '@/lib/workflow';
import { Field, StaffCombobox, useStaff } from '../shared/records';
import { TelegramFile, type TelegramFileItem } from '../shared/TelegramFile';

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
const STATUS_DOT: Record<string, string> = { OPEN: 'bg-sky-500', PENDING: 'bg-amber-400', RESOLVED: 'bg-emerald-500', CLOSED: 'bg-slate-400' };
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
  file?: TelegramFileItem | null;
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

/** Telegram paper-plane badge on an avatar. */
function TelegramDot() {
  return (
    <span className="absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-[#229ED9] ring-2 ring-white" title="Telegram linked">
      <Send className="size-2.5 -translate-x-px text-white" aria-hidden />
    </span>
  );
}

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
  const [showDetails, setShowDetails] = useState(true);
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
  // 404 = not ours to read (any more): somebody took it, or a manager moved it. Nothing of it stays on the screen.
  const gone = (detail.error as { status?: number } | null)?.status === 404;
  const active = gone ? undefined : detail.data;
  useEffect(() => {
    if (!gone) return;
    toast.info('This conversation now belongs to another agent.');
    qc.removeQueries({ queryKey: ['conversations', 'detail', selectedId] });
    setSelectedId(null);
    navigate('/inbox', { replace: true });
  }, [gone, selectedId, qc, navigate]);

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

  const statTabs: Array<{ label: string; value: number | undefined; icon: typeof Inbox; tone: string }> = [
    { label: 'Open', value: stats.data?.openCount, icon: Inbox, tone: 'text-sky-600 bg-sky-50' },
    { label: 'Pending', value: stats.data?.pendingCount, icon: Clock, tone: 'text-amber-600 bg-amber-50' },
    { label: 'Mine', value: stats.data?.assignedToMe, icon: UserRound, tone: 'text-emerald-600 bg-emerald-50' },
    { label: 'Unread', value: stats.data?.unreadTotal, icon: MessageSquare, tone: 'text-rose-600 bg-rose-50' },
  ];

  return (
    <>
      <PageHeader
        title="Agent inbox"
        subtitle={PORTAL_ENABLED ? 'Chat with travellers across the customer portal and Telegram, in one place.' : 'Chat with travellers on Telegram.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Agent inbox' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <section aria-label="Inbox summary" className="flex flex-wrap gap-2">
              {statTabs.map((s) => (
                <div key={s.label} className="flex items-center gap-2 rounded-full border bg-card py-1 pr-3 pl-1 shadow-sm">
                  <span className={cn('grid size-7 place-items-center rounded-full', s.tone)}>
                    <s.icon className="size-3.5" aria-hidden />
                  </span>
                  <span className="text-sm font-semibold tabular-nums">{s.value ?? '–'}</span>
                  <span className="text-xs text-muted-foreground">{s.label}</span>
                </div>
              ))}
            </section>
            <Button variant="outline" size="icon" aria-label="Refresh" title="Refresh" onClick={refreshAll} className="rounded-full">
              <RefreshCw className={cn('size-4', (list.isFetching || stats.isFetching) && 'animate-spin')} />
            </Button>
          </div>
        }
      />

      <div
        className={cn(
          'grid overflow-hidden rounded-3xl border bg-card shadow-[0_10px_40px_-12px_rgb(15_40_80/0.18)] lg:h-[calc(100svh-12.5rem)] lg:min-h-[34rem]',
          'lg:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)]',
          showDetails && active && 'xl:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)_18rem]',
        )}
      >
        {/* ── Conversation list ── */}
        <section aria-label="Conversations" className={cn('flex min-h-[32rem] flex-col border-r bg-slate-50/60 lg:min-h-0', threadOnPhone && 'hidden lg:flex')}>
          <div role="search" className="space-y-3 border-b bg-white/70 p-3 backdrop-blur">
            <div className="relative">
              <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                aria-label="Search conversations"
                placeholder="Search travellers, phone, reference…"
                value={searchText}
                maxLength={100}
                onChange={(e) => setSearchText(e.target.value)}
                className="h-10 w-full rounded-full border border-slate-200 bg-slate-50 pr-4 pl-10 text-sm outline-none transition placeholder:text-slate-400 focus:border-sky-300 focus:bg-white focus:ring-4 focus:ring-sky-100"
              />
            </div>
            <div role="group" aria-label="Status" className="flex gap-1 overflow-x-auto rounded-full bg-slate-100 p-1">
              {[{ value: undefined as string | undefined, label: 'All' }, ...options(STATUSES)].map((o) => {
                const on = status === o.value;
                return (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setStatus(o.value)}
                    className={cn('flex-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition', on ? 'bg-white text-navy shadow-sm' : 'text-slate-500 hover:text-slate-800')}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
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
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex gap-3 p-2">
                    <Skeleton className="size-11 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-2/3" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : list.isError ? (
              <ErrorState title="Could not load conversations" error={list.error} onRetry={() => list.refetch()} />
            ) : conversations.length === 0 ? (
              <EmptyState icon={<Inbox className="size-6" />} title={filtered ? 'No conversations match these filters' : 'No open conversations'} />
            ) : (
              <ul aria-label="Conversation list" className="space-y-1">
                {conversations.map((c) => {
                  const selected = c.id === selectedId;
                  const unread = c.agentUnreadCount > 0;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => open(c.id)}
                        aria-current={selected || undefined}
                        className={cn(
                          'group relative flex w-full gap-3 rounded-2xl p-2.5 text-left transition-all',
                          selected ? 'bg-white shadow-md ring-1 ring-sky-200' : 'hover:bg-white hover:shadow-sm',
                        )}
                      >
                        {selected && <span className="absolute top-3 bottom-3 left-0 w-1 rounded-r-full bg-gradient-to-b from-sky-400 to-indigo-500" aria-hidden />}
                        <div className="relative shrink-0">
                          <ChatAvatar name={c.customer.fullName} size="lg" className="size-11 text-sm" />
                          {!!c.customer.telegramChats?.length && <TelegramDot />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={cn('truncate text-sm', unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800', selected && 'text-primary')}>{c.customer.fullName}</span>
                            <span className={cn('shrink-0 text-[0.7rem] tabular-nums', unread ? 'font-semibold text-primary' : 'text-slate-400')} title={formatDateTime(c.lastMessageAt)}>
                              {relativeStamp(c.lastMessageAt)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <span className={cn('truncate text-xs', unread ? 'font-medium text-slate-700' : 'text-slate-500')}>{c.lastMessagePreview || c.subject || 'No messages'}</span>
                            {unread && (
                              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-gradient-to-br from-rose-500 to-pink-500 px-1.5 text-[0.65rem] font-bold text-white tabular-nums shadow-sm" aria-label={`${c.agentUnreadCount} unread`}>
                                {c.agentUnreadCount}
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-[0.7rem] text-slate-500">
                            <span className={cn('size-1.5 rounded-full', STATUS_DOT[c.status] ?? 'bg-slate-400')} aria-hidden />
                            <span>{statusOf(c.status).label}</span>
                            <span aria-hidden>·</span>
                            <span>{topicOf(c.topic).label}</span>
                            <span aria-hidden>·</span>
                            <span className="truncate">{c.reference}</span>
                          </div>
                          {c.assignee && (
                            <div className="mt-1 flex items-center gap-1 text-[0.7rem] text-slate-400">
                              <UserRound className="size-3" aria-hidden /> Assigned: {c.assignee.name}
                            </div>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* ── Thread ── */}
        <section aria-label="Conversation" className={cn('flex min-h-[34rem] min-w-0 flex-col lg:min-h-0', !threadOnPhone && 'hidden lg:flex')}>
          {detail.isLoading ? (
            <div aria-busy className="space-y-3 p-5">
              <Skeleton className="h-10 w-1/2" />
              <Skeleton className="h-16 w-2/3 rounded-3xl" />
              <Skeleton className="ml-auto h-16 w-1/2 rounded-3xl" />
            </div>
          ) : detail.isError ? (
            <ErrorState title="Could not load this conversation" error={detail.error} onRetry={() => detail.refetch()} />
          ) : !active ? (
            <div className={cn('flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center', CHAT_BACKDROP)}>
              <span className="grid size-16 place-items-center rounded-3xl bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-lg shadow-sky-500/30">
                <Plane className="size-7 -rotate-12" aria-hidden />
              </span>
              <p className="text-base font-semibold text-navy">Select a conversation to start replying</p>
              <p className="max-w-xs text-sm text-muted-foreground">Pick a traveller on the left. New messages appear here live.</p>
            </div>
          ) : (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white/90 px-4 py-3 backdrop-blur">
                <div className="flex min-w-0 items-center gap-3">
                  <Button variant="ghost" size="icon" className="-ml-2 rounded-full lg:hidden" aria-label="Back to conversations" onClick={() => navigate('/inbox', { replace: true })}>
                    <ArrowLeft className="size-4" />
                  </Button>
                  <div className="relative">
                    <ChatAvatar name={active.customer.fullName} />
                    {linkedTelegram && <TelegramDot />}
                  </div>
                  <div className="min-w-0">
                    <Link to={`/customers/${active.customer.id}`} className="block truncate font-semibold text-navy hover:underline">
                      {active.customer.fullName}
                    </Link>
                    <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                      <span className={cn('size-1.5 rounded-full', STATUS_DOT[active.status] ?? 'bg-slate-400')} aria-hidden />
                      {statusOf(active.status).label} · {active.reference} · {topicOf(active.topic).label}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canUpdate ? (
                    <>
                      <Select value={active.status} onValueChange={(s) => changeStatus.mutate(s)} disabled={changeStatus.isPending}>
                        <SelectTrigger size="sm" aria-label="Conversation status" className="w-32 rounded-full">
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
                      <Button size="sm" variant="outline" className="rounded-full" onClick={() => setAssigning(true)}>
                        <UserPlus className="size-4" /> {active.assignee ? active.assignee.name : 'Unassigned'}
                      </Button>
                      <Button size="sm" variant="outline" className="rounded-full" onClick={() => setLinking(true)}>
                        <Link2 className="size-4" /> {active.supportCase ? active.supportCase.reference : 'Link case'}
                      </Button>
                    </>
                  ) : (
                    <Pill meta={statusOf(active.status)} />
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="hidden rounded-full xl:inline-flex"
                    aria-label={showDetails ? 'Hide traveller details' : 'Show traveller details'}
                    title={showDetails ? 'Hide details' : 'Show details'}
                    onClick={() => setShowDetails((v) => !v)}
                  >
                    {showDetails ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
                  </Button>
                </div>
              </header>

              {/* Linked records when the side panel is not shown */}
              {(active.sale || active.inquiry || active.supportCase) && (
                <div className={cn('flex flex-wrap gap-2 border-b bg-white/70 px-4 py-2 text-xs', showDetails ? 'xl:hidden' : '')}>
                  {active.sale && (
                    <Link to={`/sales/${active.sale.id}`} className="rounded-full border bg-card px-3 py-1 font-semibold text-primary hover:bg-sky-50">
                      Booking {active.sale.reference}
                    </Link>
                  )}
                  {active.inquiry && (
                    <Link to={`/inquiries/${active.inquiry.id}`} className="rounded-full border bg-card px-3 py-1 font-semibold text-primary hover:bg-sky-50">
                      Inquiry {active.inquiry.reference}
                    </Link>
                  )}
                  {active.supportCase && (
                    <Link to={`/support/${active.supportCase.id}`} className="rounded-full border bg-card px-3 py-1 font-semibold text-primary hover:bg-sky-50">
                      Support case {active.supportCase.reference} ({CASE_STATUS[active.supportCase.status as CaseStatus]?.label ?? active.supportCase.status})
                    </Link>
                  )}
                </div>
              )}

              <ol aria-label="Messages" className={cn('flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-4 sm:px-6', CHAT_BACKDROP)}>
                {active.messages.length === 0 && <li className="m-auto text-sm text-muted-foreground">No messages yet</li>}
                {layoutMessages(active.messages).map(({ m, day, first, last }) => {
                  const agent = m.senderType === 'AGENT';
                  const system = m.senderType === 'SYSTEM';
                  const name = agent ? (m.user?.name ?? 'Agent') : system ? 'System' : active.customer.fullName;
                  return [
                    day && <DaySeparator key={`d_${m.id}`} label={day} />,
                    system ? (
                      <li key={m.id} className="my-2 flex justify-center">
                        <span className="max-w-[85%] rounded-full bg-slate-200/70 px-3 py-1 text-center text-xs text-slate-600">{m.body}</span>
                      </li>
                    ) : (
                      <li key={m.id} className={cn('flex max-w-full items-end gap-2', agent ? 'flex-row-reverse' : 'flex-row', last && 'mb-3')}>
                        <span className="w-7 shrink-0">{last && <ChatAvatar name={name} size="sm" />}</span>
                        <div className={cn('flex min-w-0 flex-1 flex-col', agent ? 'items-end' : 'items-start')}>
                          {first && (
                            <span className={cn('mb-1 flex items-center gap-1.5 px-1 text-[0.7rem] font-semibold text-slate-500', agent && 'flex-row-reverse')}>
                              {name}
                              <span className={cn('rounded-full px-1.5 py-px font-medium', m.channel === 'TELEGRAM' ? 'bg-[#229ED9]/10 text-[#1b7fb0]' : 'bg-slate-100 text-slate-500')}>
                                {m.channel === 'TELEGRAM' ? 'Telegram' : agent && !PORTAL_ENABLED ? 'Staff' : 'Portal'}
                              </span>
                            </span>
                          )}
                          <div className={bubbleClass(agent, first, last)}>{m.body}</div>
                          {m.file && <TelegramFile file={m.file} />}
                          {last && (
                            <span className="mt-1 flex items-center gap-1.5 px-1 text-[0.7rem] text-slate-400">
                              <time dateTime={m.createdAt} title={formatDateTime(m.createdAt)}>
                                {isoToEatParts(m.createdAt).time}
                              </time>
                              {agent && m.telegramDeliveryStatus === 'SENT' && <span className="rounded-full bg-cyan-50 px-1.5 text-cyan-800">Delivered on Telegram</span>}
                              {agent && m.telegramDeliveryStatus === 'QUEUED' && <span className="rounded-full bg-amber-50 px-1.5 text-amber-800">Telegram queued</span>}
                              {agent && m.telegramDeliveryStatus === 'FAILED' && <span className="rounded-full bg-red-50 px-1.5 text-red-700">Telegram failed</span>}
                              {agent &&
                                (m.readAt ? <CheckCheck className="size-3.5 text-sky-500" aria-label={`Read ${formatDateTime(m.readAt)}`} /> : <Check className="size-3.5" aria-label="Not read yet" />)}
                            </span>
                          )}
                        </div>
                      </li>
                    ),
                  ];
                })}
                <li ref={endRef} aria-hidden />
              </ol>

              {canUpdate && (
                <Composer
                  value={replyText}
                  onChange={setReplyText}
                  onSend={sendReply}
                  pending={reply.isPending}
                  label="Reply to the customer"
                  sendLabel="Send reply"
                  placeholder={`Message ${active.customer.fullName.split(' ')[0]}…`}
                  footer={
                    linkedTelegram ? (
                      <span className="inline-flex items-center gap-1">
                        <Send className="size-3 text-[#229ED9]" aria-hidden /> {PORTAL_ENABLED ? 'Delivered in the portal and on Telegram' : 'Delivered on Telegram'}
                      </span>
                    ) : (
                      PORTAL_ENABLED ? 'Appears in the customer portal (no Telegram linked)' : 'No Telegram linked: the customer will not receive this. Contact them another way.'
                    )
                  }
                />
              )}
            </>
          )}
        </section>

        {/* ── Traveller details ── */}
        {showDetails && active && (
          <aside aria-label="Traveller details" className="hidden flex-col overflow-y-auto border-l bg-slate-50/60 xl:flex">
            <div className="flex flex-col items-center gap-2 border-b bg-gradient-to-b from-sky-50 to-transparent px-4 pt-6 pb-5 text-center">
              <div className="relative">
                <ChatAvatar name={active.customer.fullName} size="lg" className="size-16 text-lg" />
                {linkedTelegram && <TelegramDot />}
              </div>
              <p className="font-semibold text-navy">{active.customer.fullName}</p>
              <div className="flex flex-wrap justify-center gap-1.5">
                <Pill meta={topicOf(active.topic)} />
                <Pill meta={statusOf(active.status)} />
              </div>
            </div>
            <dl className="space-y-3 p-4 text-sm">
              <DetailRow icon={<Phone className="size-3.5" />} label="Phone">
                {active.customer.phone}
              </DetailRow>
              {active.customer.email && (
                <DetailRow icon={<Mail className="size-3.5" />} label="E-mail">
                  <span className="break-all">{active.customer.email}</span>
                </DetailRow>
              )}
              <DetailRow icon={<Send className="size-3.5" />} label="Telegram">
                {linkedTelegram ? (linkedTelegram.username ? `@${linkedTelegram.username}` : 'Linked') : 'Not linked'}
              </DetailRow>
              <DetailRow icon={<UserRound className="size-3.5" />} label="Assigned to">
                {active.assignee?.name ?? 'Nobody yet'}
              </DetailRow>
              <DetailRow icon={<Clock className="size-3.5" />} label="Started">
                {formatCalendarDate(active.createdAt)}
              </DetailRow>
            </dl>
            <div className="space-y-2 px-4 pb-4">
              <p className="text-[0.7rem] font-semibold tracking-wide text-slate-400 uppercase">Linked records</p>
              {!active.sale && !active.inquiry && !active.supportCase && <p className="text-xs text-muted-foreground">No booking, inquiry or case linked.</p>}
              {active.sale && <LinkedCard to={`/sales/${active.sale.id}`} topic="BOOKING" label="Booking" reference={active.sale.reference} />}
              {active.inquiry && <LinkedCard to={`/inquiries/${active.inquiry.id}`} topic="GENERAL_INQUIRY" label="Inquiry" reference={active.inquiry.reference} />}
              {active.supportCase && (
                <LinkedCard
                  to={`/support/${active.supportCase.id}`}
                  topic="SUPPORT"
                  label={`Support case · ${CASE_STATUS[active.supportCase.status as CaseStatus]?.label ?? active.supportCase.status}`}
                  reference={active.supportCase.reference}
                />
              )}
              <Link to={`/customers/${active.customer.id}`} className="mt-2 flex items-center justify-center gap-1.5 rounded-full border bg-white py-2 text-xs font-semibold text-primary transition hover:bg-sky-50">
                Open customer profile <ExternalLink className="size-3" aria-hidden />
              </Link>
            </div>
          </aside>
        )}
      </div>

      {assigning && active && <AssignDialog c={active} onClose={() => setAssigning(false)} onDone={refreshAll} />}
      {linking && active && <LinkCaseDialog c={active} onClose={() => setLinking(false)} onDone={refreshAll} />}
    </>
  );
}

function DetailRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-white text-slate-500 shadow-sm" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <dt className="text-[0.7rem] text-slate-400">{label}</dt>
        <dd className="font-medium text-slate-700">{children}</dd>
      </div>
    </div>
  );
}

function LinkedCard({ to, topic, label, reference }: { to: string; topic: string; label: string; reference: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-2xl border bg-white p-2.5 shadow-sm transition hover:-translate-y-px hover:shadow-md">
      <TopicIcon topic={topic} className="size-9 rounded-xl" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-navy">{reference}</p>
        <p className="truncate text-[0.7rem] text-slate-500">{label}</p>
      </div>
    </Link>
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
