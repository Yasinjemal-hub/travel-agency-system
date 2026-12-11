import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Headset, Loader2, MessageSquare, Plane, Plus, Send, Ticket } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/app/States';
import { CHAT_BACKDROP, ChatAvatar, Composer, DaySeparator, TOPIC_ICONS, TopicIcon, bubbleClass, layoutMessages, relativeStamp } from '@/components/chat/ChatKit';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatCalendarDate, formatDateTime, isoToEatParts } from '@/lib/format';
import { cn } from '@/lib/utils';
import { portalFetch, streamPortalEvents } from './portalApi';

const TOPICS: Record<string, { label: string; long: string; color: string }> = {
  GENERAL_INQUIRY: { label: 'General inquiry', long: 'General inquiry', color: 'blue' },
  BOOKING: { label: 'Booking', long: 'Booking assistance', color: 'cyan' },
  PAYMENT: { label: 'Payment', long: 'Payment & billing', color: 'green' },
  VISA: { label: 'Visa', long: 'Visa documents', color: 'purple' },
  FLIGHT: { label: 'Flight', long: 'Flight schedules / changes', color: 'geekblue' },
  HOTEL: { label: 'Hotel', long: 'Hotel accommodation', color: 'orange' },
  SUPPORT: { label: 'Support', long: 'Customer support', color: 'magenta' },
};
const STATUSES: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Open', color: 'blue' },
  PENDING: { label: 'Waiting for agent', color: 'gold' },
  RESOLVED: { label: 'Resolved', color: 'green' },
  CLOSED: { label: 'Closed', color: 'default' },
};
const STATUS_DOT: Record<string, string> = { OPEN: 'bg-sky-500', PENDING: 'bg-amber-400', RESOLVED: 'bg-emerald-500', CLOSED: 'bg-slate-400' };
const NONE = '__none';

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

const topicOf = (t: string) => TOPICS[t] ?? { label: t, long: t, color: 'blue' };
const statusOf = (s: string) => STATUSES[s] ?? { label: s, color: 'default' };
const timeOf = (iso: string) => isoToEatParts(iso).time;

export default function PortalMessagesPage() {
  const { id: paramId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? null);
  const [starting, setStarting] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (paramId) setSelectedId(paramId);
  }, [paramId]);

  const list = useQuery({ queryKey: ['portal', 'conversations'], queryFn: () => portalFetch<ConversationItem[]>('/portal/conversations') });
  const conversations = list.data;

  // On wide screens open the newest conversation; on phones the list stays until one is chosen.
  useEffect(() => {
    if (!selectedId && conversations?.length && window.matchMedia('(min-width: 768px)').matches) setSelectedId(conversations[0].id);
  }, [conversations, selectedId]);

  const detail = useQuery({
    queryKey: ['portal', 'conversations', selectedId],
    queryFn: () => portalFetch<ConversationDetail>(`/portal/conversations/${selectedId}`),
    enabled: Boolean(selectedId),
  });
  const active = detail.data;
  const trips = useQuery({ queryKey: ['portal', 'trips'], queryFn: () => portalFetch<TripOption[]>('/portal/trips') });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [active?.messages]);

  const { refetch: refetchList } = list;
  const { refetch: refetchDetail } = detail;

  // Live updates for the open conversation.
  useEffect(() => {
    if (!selectedId) return;
    return streamPortalEvents(`/portal/conversations/${selectedId}/stream`, (event) => {
      if (event.type === 'message.created') {
        qc.setQueryData(['portal', 'conversations', selectedId], (old: ConversationDetail | null | undefined) => {
          if (!old) return old;
          const exists = old.messages.some((m) => m.id === event.data?.message?.id || (m.clientTempId && m.clientTempId === event.data?.message?.clientTempId));
          return exists ? old : { ...old, messages: [...old.messages, event.data.message] };
        });
        refetchList();
      } else if (event.type === 'conversation.updated' || event.type === 'message.read') {
        refetchDetail();
        refetchList();
      }
    });
  }, [selectedId, qc, refetchDetail, refetchList]);

  // New conversations or list changes.
  useEffect(() => streamPortalEvents('/portal/conversations/stream', () => refetchList()), [refetchList]);

  const open = (id: string) => {
    setSelectedId(id);
    navigate(`/portal/messages/${id}`, { replace: true });
  };

  const send = useMutation({
    mutationFn: (text: string) =>
      portalFetch<MessageItem>(`/portal/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: { body: text, clientTempId: `m_${Date.now()}_${Math.random().toString(36).substring(2, 7)}` },
      }),
    onMutate: (text) => {
      setMessageText('');
      const temp: MessageItem = { id: `temp_${Date.now()}`, senderType: 'CUSTOMER', channel: 'PORTAL', body: text, readAt: null, createdAt: new Date().toISOString() };
      qc.setQueryData(['portal', 'conversations', selectedId], (old: ConversationDetail | null | undefined) => (old ? { ...old, messages: [...old.messages, temp] } : old));
      return { temp, text };
    },
    onError: (_e, _text, ctx) => {
      // Take the optimistic bubble back out and give the text back, so nothing is silently lost.
      qc.setQueryData(['portal', 'conversations', selectedId], (old: ConversationDetail | null | undefined) => (old && ctx ? { ...old, messages: old.messages.filter((m) => m.id !== ctx.temp.id) } : old));
      if (ctx) setMessageText((cur) => cur || ctx.text);
      toast.error('Your message was not sent. Please try again.');
    },
    onSuccess: () => {
      refetchDetail();
      refetchList();
    },
  });

  const sendNow = () => {
    const text = messageText.trim();
    if (!text || !selectedId || send.isPending) return;
    send.mutate(text);
  };

  const showThreadOnPhone = !!paramId;
  const startWith = (t?: string) => setStarting(t ?? 'GENERAL_INQUIRY');
  const agentsInThread = active ? [...new Map(active.messages.filter((m) => m.senderType === 'AGENT' && m.user).map((m) => [m.user!.id, m.user!.name])).values()] : [];
  const unreadTotal = (conversations ?? []).reduce((n, c) => n + c.customerUnreadCount, 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-navy">
            Messages
            {unreadTotal > 0 && <span className="rounded-full bg-gradient-to-br from-rose-500 to-pink-500 px-2 py-0.5 text-xs font-bold text-white tabular-nums">{unreadTotal} new</span>}
          </h1>
          <p className="text-sm text-muted-foreground">Chat with your travel team: bookings, visas, payments and anything about your trip.</p>
        </div>
        <Button onClick={() => startWith()} className="rounded-full bg-gradient-to-br from-sky-500 via-primary to-indigo-600 shadow-lg shadow-sky-500/25 hover:opacity-95">
          <Plus className="size-4" /> New conversation
        </Button>
      </div>

      <div className="grid overflow-hidden rounded-3xl border bg-card shadow-[0_10px_40px_-12px_rgb(15_40_80/0.18)] md:h-[calc(100svh-14rem)] md:min-h-[30rem] md:grid-cols-[minmax(16rem,21rem)_minmax(0,1fr)]">
        {/* Conversations */}
        <section aria-label="Conversations" className={cn('flex min-h-[28rem] flex-col border-r bg-slate-50/60 md:min-h-0', showThreadOnPhone && 'hidden md:flex')}>
          <div className="flex items-center justify-between border-b bg-white/70 px-4 py-3 text-sm font-semibold text-navy backdrop-blur">
            Your conversations
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 tabular-nums">{conversations?.length ?? 0}</span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {list.isLoading ? (
              <div aria-busy className="space-y-2 p-1">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex gap-3 p-2">
                    <Skeleton className="size-10 rounded-2xl" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-1/2" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : list.isError ? (
              <ErrorState title="Could not load your conversations" error={list.error} onRetry={() => list.refetch()} />
            ) : !conversations?.length ? (
              <EmptyState
                icon={<MessageSquare className="size-6" />}
                title="No conversations yet"
                action={
                  <Button size="sm" className="rounded-full" onClick={() => startWith()}>
                    Start your first chat
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-1">
                {conversations.map((c) => {
                  const selected = c.id === selectedId;
                  const unread = c.customerUnreadCount > 0;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => open(c.id)}
                        aria-current={selected || undefined}
                        className={cn('relative flex w-full gap-3 rounded-2xl p-2.5 text-left transition-all', selected ? 'bg-white shadow-md ring-1 ring-sky-200' : 'hover:bg-white hover:shadow-sm')}
                      >
                        {selected && <span className="absolute top-3 bottom-3 left-0 w-1 rounded-r-full bg-gradient-to-b from-sky-400 to-indigo-500" aria-hidden />}
                        <TopicIcon topic={c.topic} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={cn('truncate text-sm', unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800', selected && 'text-primary')}>{c.subject || topicOf(c.topic).long}</span>
                            <span className={cn('shrink-0 text-[0.7rem] tabular-nums', unread ? 'font-semibold text-primary' : 'text-slate-400')} title={formatDateTime(c.lastMessageAt)}>
                              {relativeStamp(c.lastMessageAt)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <span className={cn('truncate text-xs', unread ? 'font-medium text-slate-700' : 'text-slate-500')}>{c.lastMessagePreview || 'No messages'}</span>
                            {unread && (
                              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-500 px-1.5 text-[0.65rem] font-bold text-white tabular-nums" aria-label={`${c.customerUnreadCount} unread`}>
                                {c.customerUnreadCount}
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-[0.7rem] text-slate-500">
                            <span className={cn('size-1.5 rounded-full', STATUS_DOT[c.status] ?? 'bg-slate-400')} aria-hidden />
                            {statusOf(c.status).label}
                            <span aria-hidden>·</span>
                            <span className="truncate">{c.reference}</span>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Thread */}
        <section aria-label="Conversation" className={cn('flex min-h-[30rem] min-w-0 flex-col md:min-h-0', !showThreadOnPhone && 'hidden md:flex')}>
          <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white/90 px-4 py-3 backdrop-blur">
            {active ? (
              <div className="flex min-w-0 items-center gap-3">
                <Button variant="ghost" size="icon" className="-ml-2 rounded-full md:hidden" aria-label="Back to conversations" onClick={() => navigate('/portal/messages', { replace: true })}>
                  <ArrowLeft className="size-4" />
                </Button>
                <div className="flex -space-x-2">
                  {agentsInThread.length ? (
                    agentsInThread.slice(0, 3).map((n) => <ChatAvatar key={n} name={n} className="ring-2 ring-white" />)
                  ) : (
                    <ChatAvatar name="Travel team" className="ring-2 ring-white">
                      <Headset className="size-4" />
                    </ChatAvatar>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-navy">{active.subject || topicOf(active.topic).long}</p>
                  <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    <span className={cn('size-1.5 rounded-full', STATUS_DOT[active.status] ?? 'bg-slate-400')} aria-hidden />
                    {statusOf(active.status).label} · {active.reference}
                    {agentsInThread.length ? ` · with ${agentsInThread.join(', ')}` : ''}
                  </p>
                </div>
              </div>
            ) : (
              <span className="text-sm text-muted-foreground">{detail.isLoading ? 'Loading…' : 'Select a conversation'}</span>
            )}
            {active && (
              <div className="flex items-center gap-2">
                {active.sale && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-sky-100">
                    <Ticket className="size-3.5" aria-hidden /> {active.sale.reference}
                  </span>
                )}
                <span className="hidden text-xs text-muted-foreground sm:inline">Started {formatCalendarDate(active.createdAt)}</span>
              </div>
            )}
          </header>

          <ol aria-label="Messages" className={cn('flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-4 sm:px-6', CHAT_BACKDROP)}>
            {detail.isLoading && (
              <li aria-busy className="space-y-3">
                <Skeleton className="h-12 w-2/3 rounded-3xl" />
                <Skeleton className="ml-auto h-12 w-1/2 rounded-3xl" />
              </li>
            )}
            {detail.isError && (
              <li>
                <ErrorState title="Could not load this conversation" error={detail.error} onRetry={() => detail.refetch()} />
              </li>
            )}
            {!detail.isLoading && !active && !detail.isError && (
              <li className="m-auto flex flex-col items-center gap-4 p-6 text-center">
                <span className="grid size-16 place-items-center rounded-3xl bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-lg shadow-sky-500/30">
                  <Plane className="size-7 -rotate-12" aria-hidden />
                </span>
                <div>
                  <p className="text-base font-semibold text-navy">How can we help with your trip?</p>
                  <p className="text-sm text-muted-foreground">Pick a topic to start a chat with a travel agent.</p>
                </div>
                <div className="flex max-w-md flex-wrap justify-center gap-2">
                  {Object.entries(TOPICS).map(([k, t]) => {
                    const Icon = TOPIC_ICONS[k];
                    return (
                      <button key={k} type="button" onClick={() => startWith(k)} className="inline-flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:-translate-y-px hover:border-sky-200 hover:text-primary hover:shadow-md">
                        {Icon && <Icon className="size-3.5" aria-hidden />} {t.long}
                      </button>
                    );
                  })}
                </div>
              </li>
            )}
            {!detail.isLoading && active && active.messages.length === 0 && <li className="m-auto text-sm text-muted-foreground">No messages in this conversation</li>}
            {active &&
              layoutMessages(active.messages).map(({ m, day, first, last }) => {
                const mine = m.senderType === 'CUSTOMER';
                const agentName = m.user?.name ?? 'Travel agent';
                return [
                  day && <DaySeparator key={`d_${m.id}`} label={day} />,
                  m.senderType === 'SYSTEM' ? (
                    <li key={m.id} className="my-2 flex justify-center">
                      <span className="max-w-[85%] rounded-full bg-slate-200/70 px-3 py-1 text-center text-xs text-slate-600">{m.body}</span>
                    </li>
                  ) : (
                    <li key={m.id} className={cn('flex max-w-full items-end gap-2', mine ? 'flex-row-reverse' : 'flex-row', last && 'mb-3')}>
                      {!mine && <span className="w-7 shrink-0">{last && <ChatAvatar name={agentName} size="sm" />}</span>}
                      <div className={cn('flex min-w-0 flex-1 flex-col', mine ? 'items-end' : 'items-start')}>
                        {!mine && first && (
                          <span className="mb-1 flex items-center gap-1.5 px-1 text-[0.7rem] font-semibold text-slate-500">
                            {agentName}
                            <span className="rounded-full bg-sky-50 px-1.5 py-px font-medium text-sky-700">Travel agent</span>
                          </span>
                        )}
                        <div className={bubbleClass(mine, first, last)}>{m.body}</div>
                        {last && (
                          <span className="mt-1 flex items-center gap-1.5 px-1 text-[0.7rem] text-slate-400">
                            <time dateTime={m.createdAt} title={formatDateTime(m.createdAt)}>
                              {timeOf(m.createdAt)}
                            </time>
                            {m.channel === 'TELEGRAM' && <span className="rounded-full bg-[#229ED9]/10 px-1.5 text-[#1b7fb0]">via Telegram</span>}
                            {mine && (m.readAt ? <CheckCheck className="size-3.5 text-sky-500" aria-label={`Read ${formatDateTime(m.readAt)}`} /> : <Check className="size-3.5" aria-label="Delivered" />)}
                          </span>
                        )}
                      </div>
                    </li>
                  ),
                ];
              })}
            <li ref={endRef} aria-hidden />
          </ol>

          {active && (
            <Composer
              value={messageText}
              onChange={setMessageText}
              onSend={sendNow}
              pending={send.isPending}
              label="Your message"
              sendLabel="Send"
              placeholder="Write a message to your travel team…"
              footer="Times are Addis Ababa time (EAT)"
            />
          )}
        </section>
      </div>

      {starting && <NewConversationDialog initialTopic={starting} trips={trips.data ?? []} onClose={() => setStarting(null)} onCreated={(id) => open(id)} />}
    </>
  );
}

const newSchema = z.object({
  topic: z.string().min(1, 'Please select a topic'),
  saleId: z.string().optional(),
  subject: z.string().max(150),
  message: z.string().trim().min(1, 'Please enter your message').max(3000),
});
type NewValues = z.infer<typeof newSchema>;

function NewConversationDialog({ initialTopic, trips, onClose, onCreated }: { initialTopic: string; trips: TripOption[]; onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const form = useForm<NewValues>({ resolver: zodResolver(newSchema), defaultValues: { topic: initialTopic, subject: '', message: '' } });
  const create = useMutation({
    mutationFn: (v: NewValues) =>
      portalFetch<ConversationDetail>('/portal/conversations', {
        method: 'POST',
        body: {
          topic: v.topic,
          subject: v.subject.trim() || undefined,
          message: v.message.trim(),
          saleId: v.saleId || undefined,
          clientTempId: `c_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        },
      }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ['portal', 'conversations'] });
      onClose();
      onCreated(c.id);
    },
  });
  const message = form.watch('message');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start a new conversation</DialogTitle>
          <DialogDescription>A travel agent will reply here, and on Telegram if you linked it.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="new-conversation" onSubmit={form.handleSubmit((v) => !create.isPending && create.mutate(v))} noValidate className="space-y-4">
            <FormField
              control={form.control}
              name="topic"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Topic</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {Object.entries(TOPICS).map(([k, t]) => (
                        <SelectItem key={k} value={k}>
                          {t.long}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="saleId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Link to a booking (optional)</FormLabel>
                  <Select value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? undefined : v)}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NONE}>No booking</SelectItem>
                      {trips.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.reference}
                          {t.pnr ? ` (PNR ${t.pnr})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="subject"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Subject (optional)</FormLabel>
                  <FormControl>
                    <Input maxLength={150} placeholder="e.g. Question about baggage allowance" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="message"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Message</FormLabel>
                  <FormControl>
                    <Textarea rows={4} maxLength={3000} placeholder="Describe your question or request" {...field} />
                  </FormControl>
                  <p className="text-xs text-muted-foreground">{message.length} / 3,000</p>
                  <FormMessage />
                </FormItem>
              )}
            />
            {create.isError && (
              <p role="alert" className="text-sm text-destructive">
                Could not start the conversation. Please try again.
              </p>
            )}
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-conversation" disabled={create.isPending}>
            {create.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Start conversation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
