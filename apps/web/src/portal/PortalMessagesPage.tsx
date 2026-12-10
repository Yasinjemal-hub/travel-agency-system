import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Headset, Loader2, MessageSquare, Plus, Send } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/app/States';
import { toneClass } from '@/components/app/StatusBadge';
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

function Pill({ meta }: { meta: { label: string; color: string } }) {
  return <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass(meta.color))}>{meta.label}</span>;
}
const topicOf = (t: string) => TOPICS[t] ?? { label: t, long: t, color: 'blue' };
const statusOf = (s: string) => STATUSES[s] ?? { label: s, color: 'default' };
const timeOf = (iso: string) => isoToEatParts(iso).time;

export default function PortalMessagesPage() {
  const { id: paramId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? null);
  const [starting, setStarting] = useState(false);
  const [messageText, setMessageText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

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

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy">Messages</h1>
          <p className="text-sm text-muted-foreground">Chat with your travel agents and get help with your trips.</p>
        </div>
        <Button onClick={() => setStarting(true)}>
          <Plus className="size-4" /> New conversation
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {/* Conversations */}
        <section aria-label="Conversations" className={cn('flex min-h-[28rem] flex-col overflow-hidden rounded-xl border bg-card shadow-card md:h-[calc(100svh-15rem)]', showThreadOnPhone && 'hidden md:flex')}>
          <div className="flex items-center justify-between border-b bg-surface-muted px-4 py-3 text-sm font-semibold">
            Recent conversations
            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-700 tabular-nums">{conversations?.length ?? 0}</span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {list.isLoading ? (
              <div aria-busy className="space-y-2 p-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : list.isError ? (
              <ErrorState title="Could not load your conversations" error={list.error} onRetry={() => list.refetch()} />
            ) : !conversations?.length ? (
              <EmptyState
                icon={<MessageSquare className="size-6" />}
                title="No conversations yet"
                action={
                  <Button size="sm" onClick={() => setStarting(true)}>
                    Start your first chat
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-1.5">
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
                          <span className={cn('text-sm font-semibold', selected && 'text-primary')}>{c.reference}</span>
                          <span className="text-xs text-muted-foreground">{formatCalendarDate(c.lastMessageAt)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <Pill meta={topicOf(c.topic)} />
                          <Pill meta={statusOf(c.status)} />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{c.lastMessagePreview || c.subject || 'No messages'}</span>
                          {c.customerUnreadCount > 0 && (
                            <span className="shrink-0 rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums" aria-label={`${c.customerUnreadCount} unread`}>
                              {c.customerUnreadCount}
                            </span>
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

        {/* Thread */}
        <section aria-label="Conversation" className={cn('flex min-h-[28rem] flex-col overflow-hidden rounded-xl border bg-card shadow-card md:h-[calc(100svh-15rem)]', !showThreadOnPhone && 'hidden md:flex')}>
          <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
            {active ? (
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="icon" className="-ml-2 md:hidden" aria-label="Back to conversations" onClick={() => navigate('/portal/messages', { replace: true })}>
                    <ArrowLeft className="size-4" />
                  </Button>
                  <span className="font-semibold">{active.reference}</span>
                  <Pill meta={topicOf(active.topic)} />
                  <Pill meta={statusOf(active.status)} />
                </div>
                {active.subject && <p className="mt-0.5 text-sm text-muted-foreground">{active.subject}</p>}
                {active.sale && <p className="mt-0.5 text-xs text-primary">Linked booking: {active.sale.reference}</p>}
              </div>
            ) : (
              <span className="text-sm text-muted-foreground">{detail.isLoading ? 'Loading…' : 'Select a conversation'}</span>
            )}
            {active && <span className="text-xs text-muted-foreground">Started {formatCalendarDate(active.createdAt)}</span>}
          </div>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto bg-surface-muted p-4">
            {detail.isLoading && (
              <div aria-busy className="space-y-3">
                <Skeleton className="h-12 w-2/3" />
                <Skeleton className="ml-auto h-12 w-1/2" />
              </div>
            )}
            {detail.isError && <ErrorState title="Could not load this conversation" error={detail.error} onRetry={() => detail.refetch()} />}
            {!detail.isLoading && active && active.messages.length === 0 && <p className="m-auto text-sm text-muted-foreground">No messages in this conversation</p>}
            {active?.messages.map((m) => {
              const mine = m.senderType === 'CUSTOMER';
              return (
                <div key={m.id} className={cn('flex max-w-full flex-col', mine ? 'items-end' : 'items-start')}>
                  {m.senderType === 'AGENT' && (
                    <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                      <span className="grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Headset className="size-3" aria-hidden />
                      </span>
                      {m.user?.name ?? 'Travel agent'}
                    </span>
                  )}
                  <div
                    className={cn(
                      'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm break-words whitespace-pre-wrap shadow-sm sm:max-w-[78%]',
                      mine ? 'rounded-br-sm bg-primary text-primary-foreground' : m.senderType === 'SYSTEM' ? 'self-center bg-slate-100 text-slate-700' : 'rounded-bl-sm border bg-card',
                    )}
                  >
                    {m.body}
                  </div>
                  <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <time dateTime={m.createdAt} title={formatDateTime(m.createdAt)}>
                      {timeOf(m.createdAt)}
                    </time>
                    {m.channel === 'TELEGRAM' && <span className="rounded bg-cyan-50 px-1 text-cyan-800">via Telegram</span>}
                    {mine &&
                      (m.readAt ? (
                        <CheckCheck className="size-3.5 text-primary" aria-label={`Read ${formatDateTime(m.readAt)}`} />
                      ) : (
                        <Check className="size-3.5" aria-label="Delivered" />
                      ))}
                  </span>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          {active && (
            <div className="border-t bg-card p-3">
              <div className="flex items-end gap-2">
                <Textarea
                  aria-label="Your message"
                  rows={1}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Type your message (Ctrl+Enter to send)"
                  className="max-h-32 min-h-10 resize-none"
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      sendNow();
                    }
                  }}
                />
                <Button onClick={sendNow} disabled={!messageText.trim() || send.isPending}>
                  {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Times are Addis Ababa time (EAT).</p>

      {starting && <NewConversationDialog trips={trips.data ?? []} onClose={() => setStarting(false)} onCreated={(id) => open(id)} />}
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

function NewConversationDialog({ trips, onClose, onCreated }: { trips: TripOption[]; onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const form = useForm<NewValues>({ resolver: zodResolver(newSchema), defaultValues: { topic: 'GENERAL_INQUIRY', subject: '', message: '' } });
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
