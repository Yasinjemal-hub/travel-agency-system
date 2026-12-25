import { useRef, useState, type ReactNode } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, ChevronDown, Info, LifeBuoy, Loader2, Lock, MessageSquare, Pencil, Send, UserCheck, UserPlus } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { PageHeader } from '@/components/app/PageHeader';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PORTAL_ENABLED } from '@/lib/portal';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { SUPPORT_ASSIGNEE_ROLES, can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { CASE_OWNER_REQUIRED, CASE_PRIORITY, CASE_STATUS, CHANNEL_LABEL, caseStatusTargets, isCaseFinished, type CasePriority, type CaseStatus } from '@/lib/workflow';
import { Attachments } from '../shared/Attachments';
import { Field, HistoryTimeline, StaffCombobox, useStaff } from '../shared/records';
import { minutesLabel, useAddCaseNote, useAssignCase, useCase, useCaseHistory, useCaseStatus, useCategories, useCustomerSales, useUpdateCase, type CaseComment, type CaseDetail } from './api';
import EscalateButton from './EscalateButton';

type Tab = 'conversation' | 'files' | 'history';
const NONE = '__none';

export default function SupportDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = sp.get('tab') === 'history' ? 'history' : sp.get('tab') === 'files' ? 'files' : 'conversation';
  const { data: c, isPending, isError, error, refetch } = useCase(id);
  const history = useCaseHistory(id, tab === 'history');

  if (isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    );
  if (isError || !c) {
    const notFound = (error as { status?: number })?.status === 404;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        {notFound ? (
          <EmptyState
            title="Support case not found"
            description="It may not exist, or it is not visible to you."
            action={
              <Button asChild>
                <Link to="/support">Back to support cases</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState title="Could not load this case" error={error} onRetry={() => refetch()} />
        )}
      </div>
    );
  }
  const canWork = can(user?.role, 'SUPPORT', 'UPDATE');

  return (
    <>
      <PageHeader title={c.caseNumber} subtitle={c.subject} crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases', to: '/support' }, { label: c.caseNumber }]} actions={canWork ? <CaseActions c={c} /> : undefined} />
      {!canWork && (
        <div role="status" className="mb-4 flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> You can follow this case. The support team works on it and replies to the customer.
        </div>
      )}
      {c.status === 'RESOLVED' && c.resolution && (
        <div role="status" className="mb-4 flex gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <div>
            <p className="font-semibold">Resolution</p>
            <p className="whitespace-pre-wrap">{c.resolution}</p>
          </div>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <CaseCard c={c} />
        <Tabs value={tab} onValueChange={(t) => setSp(t === 'conversation' ? {} : { tab: t }, { replace: true })} className="min-w-0 rounded-xl border bg-card p-3 shadow-card sm:p-5">
          <TabsList>
            <TabsTrigger value="conversation">Conversation ({c.comments.length + 1})</TabsTrigger>
            <TabsTrigger value="files">Files</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="conversation" className="pt-4">
            <Conversation c={c} canWork={canWork} />
          </TabsContent>
          <TabsContent value="files" className="pt-4">
            <Attachments owner="support-cases" id={c.id} canAdd={can(user?.role, 'SUPPORT', 'CREATE') && c.status !== 'CLOSED'} />
          </TabsContent>
          <TabsContent value="history" className="pt-4">
            <HistoryTimeline entries={history.data?.data} loading={history.isLoading} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function CaseCard({ c }: { c: CaseDetail }) {
  return (
    <section aria-labelledby="case-title" className="card-lift h-fit rounded-xl border bg-card p-5 shadow-card">
      <h2 id="case-title" className="mb-2 flex items-center gap-2 text-base font-semibold text-navy">
        <LifeBuoy className="size-4 text-primary" aria-hidden /> Case
      </h2>
      <dl className="divide-y">
        <Row label="Status">
          <StatusBadge value={c.status} table={CASE_STATUS} testId="case-status" />
        </Row>
        <Row label="Priority">
          <StatusBadge value={c.priority} table={CASE_PRIORITY} />
        </Row>
        <Row label="Customer">
          <Link to={`/customers/${c.customer.id}`} className="font-medium text-primary hover:underline">
            {c.customer.fullName}
          </Link>
          <div className="text-xs text-muted-foreground">{c.customer.phone}</div>
        </Row>
        <Row label="Booking">
          {c.sale ? (
            <Link to={`/sales/${c.sale.id}`} className="text-primary hover:underline">
              {c.sale.reference}
            </Link>
          ) : (
            '—'
          )}
        </Row>
        <Row label="Category">{c.category?.name ?? '—'}</Row>
        <Row label="Assigned to">{c.assignee?.name ?? <span className="font-medium text-warning">Unassigned</span>}</Row>
        {c.escalatedAt && (
          <Row label="Escalated">
            <span className="font-medium text-destructive">To {c.escalatee?.name ?? 'a manager'}</span>, {formatDateTime(c.escalatedAt)}
            {c.escalationReason && <div className="text-xs text-muted-foreground">{c.escalationReason}</div>}
          </Row>
        )}
        <Row label="Reported via">{CHANNEL_LABEL[c.channel as keyof typeof CHANNEL_LABEL] ?? c.channel}</Row>
        <Row label="Opened">{formatDateTime(c.createdAt)}</Row>
        <Row label="First response">{c.firstResponseAt ? `${minutesLabel(c.firstResponseMinutes)} after opening` : 'Not yet'}</Row>
        {c.resolvedAt && (
          <Row label="Resolved">
            {formatDateTime(c.resolvedAt)} ({minutesLabel(c.resolutionTimeMinutes)})
          </Row>
        )}
      </dl>
    </section>
  );
}

// ───────────────────────── actions ─────────────────────────

function CaseActions({ c }: { c: CaseDetail }) {
  const { user } = useAuth();
  const status = useCaseStatus(c.id);
  const [target, setTarget] = useState<CaseStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const targets = caseStatusTargets(c.status, user?.role);

  const change = async (to: CaseStatus, text?: string) => {
    try {
      await status.mutateAsync(to === 'RESOLVED' ? { status: to, resolution: text } : { status: to, reason: text || undefined });
      toast.success(`Status changed to ${CASE_STATUS[to].label}`);
      setTarget(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not change the status.'));
    }
  };
  return (
    <>
      <AssignButton c={c} />
      {!isCaseFinished(c.status) && <EscalateButton c={c} />}
      {!isCaseFinished(c.status) && (
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil className="size-4" /> Edit
        </Button>
      )}
      {targets.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button disabled={status.isPending}>
              {status.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Change status <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {targets.map((s) => {
              // The API refuses these without an owner; say so instead of letting the request fail.
              const needsOwner = !c.assignedTo && CASE_OWNER_REQUIRED.includes(s);
              return (
                <DropdownMenuItem key={s} disabled={needsOwner} onSelect={() => setTarget(s)}>
                  {CASE_STATUS[s].label}
                  {needsOwner && <span className="ml-auto text-xs text-muted-foreground">assign someone first</span>}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {target && <StatusDialog c={c} to={target} pending={status.isPending} onCancel={() => setTarget(null)} onConfirm={(t) => change(target, t)} />}
      {editing && <EditCaseDialog c={c} onClose={() => setEditing(false)} />}
    </>
  );
}

/** Every status change asks for a short reason (optional) or, when resolving, the resolution (required). */
function StatusDialog({ c, to, pending, onCancel, onConfirm }: { c: CaseDetail; to: CaseStatus; pending: boolean; onCancel: () => void; onConfirm: (text: string) => void }) {
  const [text, setText] = useState('');
  const resolving = to === 'RESOLVED';
  const customerHears = to === 'RESOLVED' || to === 'WAITING_FOR_CUSTOMER';
  const max = resolving ? 5000 : 1000;
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {c.caseNumber}: {CASE_STATUS[to].label}
          </DialogTitle>
          <DialogDescription>
            {customerHears
              ? to === 'RESOLVED'
                ? 'The customer is told the case is resolved (case number only, not this text).'
                : 'The customer is told the case is waiting for their reply, including the text you write here.'
              : 'The reason is kept in the case history.'}
          </DialogDescription>
        </DialogHeader>
        <Field
          label={resolving ? 'Resolution (required)' : to === 'WAITING_FOR_CUSTOMER' ? 'What do you need from the customer? (optional)' : 'Reason (optional)'}
          hint={`${text.length} / ${max}${resolving ? ' · at least 3 characters' : ''}`}
        >
          {(fid) => <Textarea id={fid} rows={4} autoFocus maxLength={max} value={text} onChange={(e) => setText(e.target.value)} placeholder={resolving ? 'How was it resolved? Kept on the case.' : undefined} />}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Back
          </Button>
          <Button disabled={(resolving && text.trim().length < 3) || pending} onClick={() => onConfirm(text.trim())}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />} {CASE_STATUS[to].label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignButton({ c }: { c: CaseDetail }) {
  const { user } = useAuth();
  const assign = useAssignCase(c.id);
  const { allowed: canPickStaff } = useStaff([]);
  const [picking, setPicking] = useState(false);
  const [to, setTo] = useState<string | undefined>(c.assignedTo ?? undefined);
  if (c.status === 'CLOSED') return null;

  const run = async (id?: string) => {
    try {
      await assign.mutateAsync(id);
      toast.success(id && id !== user?.id ? 'Case assigned' : 'You now own this case');
      setPicking(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not assign the case.'));
    }
  };

  if (canPickStaff) {
    return (
      <>
        <Button variant="outline" onClick={() => setPicking(true)}>
          <UserPlus className="size-4" /> {c.assignedTo ? 'Reassign' : 'Assign'}
        </Button>
        <Dialog open={picking} onOpenChange={setPicking}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Assign case</DialogTitle>
              <DialogDescription>Support agents, managers and administrators can work cases.</DialogDescription>
            </DialogHeader>
            <Field label="Assign to">{(fid) => <StaffCombobox id={fid} roles={SUPPORT_ASSIGNEE_ROLES} value={to} onChange={setTo} allowClear={false} />}</Field>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPicking(false)}>
                Cancel
              </Button>
              <Button disabled={!to || assign.isPending} onClick={() => run(to)}>
                {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Assign
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  if (c.assignedTo === user?.id) return null;
  return (
    <Button variant="outline" disabled={assign.isPending} onClick={() => run(undefined)}>
      {assign.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserCheck className="size-4" />}
      {c.assignedTo ? 'Take over' : 'Take case'}
    </Button>
  );
}

const editSchema = z.object({
  subject: z.string().trim().min(1, 'Required').max(500),
  description: z.string().trim().min(1, 'Required').max(10000),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  categoryId: z.string().optional(),
  saleId: z.string().optional(),
});
type EditValues = z.infer<typeof editSchema>;

function EditCaseDialog({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const update = useUpdateCase(c.id);
  const categories = useCategories();
  const sales = useCustomerSales(c.customerId);
  const inFlight = useRef(false);
  const form = useForm<EditValues>({
    resolver: zodResolver(editSchema) as unknown as Resolver<EditValues>,
    defaultValues: { subject: c.subject, description: c.description, priority: c.priority, categoryId: c.categoryId ?? undefined, saleId: c.saleId ?? undefined },
  });
  const submit = async (v: EditValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await update.mutateAsync({ subject: v.subject.trim(), description: v.description.trim(), priority: v.priority, categoryId: v.categoryId, saleId: v.saleId ?? null });
      toast.success('Case updated');
      onClose();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not save the case.'));
    } finally {
      inFlight.current = false;
    }
  };
  const select = (name: 'priority' | 'categoryId' | 'saleId', label: string, options: { value: string; label: string }[], none?: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Select value={field.value ?? (none ? NONE : undefined)} onValueChange={(x) => field.onChange(x === NONE ? undefined : (x as CasePriority))}>
            <FormControl>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {none && <SelectItem value={NONE}>{none}</SelectItem>}
              {options.map((x) => (
                <SelectItem key={x.value} value={x.value}>
                  {x.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormItem>
      )}
    />
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {c.caseNumber}</DialogTitle>
          <DialogDescription>{PORTAL_ENABLED ? 'The customer can see the subject and description in the portal.' : 'Changes are kept in the case history.'}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="edit-case" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-3">
            <FormField
              control={form.control}
              name="subject"
              render={({ field }) => (
                <FormItem className="sm:col-span-3">
                  <FormLabel>Subject</FormLabel>
                  <FormControl>
                    <Input maxLength={500} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem className="sm:col-span-3">
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea rows={4} maxLength={10000} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {select('priority', 'Priority', (Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label })))}
            {select('categoryId', 'Category', (categories.data?.data ?? []).map((x) => ({ value: x.id, label: x.name })), 'General')}
            {select('saleId', 'Booking', (sales.data?.data ?? []).map((s) => ({ value: s.id, label: s.reference })), 'None')}
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-case" disabled={update.isPending}>
            {update.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── conversation ─────────────────────────

function Conversation({ c, canWork }: { c: CaseDetail; canWork: boolean }) {
  const { user } = useAuth();
  const add = useAddCaseNote(c.id);
  const confirm = useConfirm();
  const [kind, setKind] = useState<'internal' | 'reply'>('internal');
  const [body, setBody] = useState('');

  const author = (m: CaseComment) => (m.createdBy === null ? c.customer.fullName : m.createdBy === user?.id ? 'You' : m.createdBy === c.assignedTo ? (c.assignee?.name ?? 'Staff') : 'Staff');

  const send = async () => {
    if (add.isPending) return;
    const isInternal = kind === 'internal';
    if (
      !isInternal &&
      !(await confirm({
        title: 'Send this reply to the customer?',
        description: `The customer ${PORTAL_ENABLED ? 'sees it in the portal and ' : ''}receives it on Telegram or by e-mail where available. It cannot be unsent.`,
        confirmText: 'Send reply',
      }))
    )
      return;
    try {
      await add.mutateAsync({ body: body.trim(), isInternal });
      setBody('');
      toast.success(isInternal ? 'Internal note added' : 'Reply sent to the customer');
    } catch (e) {
      toast.error(errorText(e, 'Could not add the message.'));
    }
  };

  return (
    <>
      <ol aria-label="Conversation" className="mb-5 space-y-3">
        <Bubble who={`${c.customer.fullName} (reported)`} when={c.createdAt} tone="customer" body={c.description} />
        {c.comments.map((m) => (
          <Bubble
            key={m.id}
            who={author(m)}
            when={m.createdAt}
            tone={m.createdBy === null ? 'customer' : m.isInternal ? 'internal' : 'reply'}
            body={m.body}
            extra={!m.isInternal && m.createdBy !== null ? (m.sentViaTelegram ? 'Sent on Telegram' : PORTAL_ENABLED ? 'Visible in the portal' : 'Reply to the customer') : undefined}
          />
        ))}
      </ol>
      {c.comments.length === 0 && <p className="mb-5 text-center text-sm text-muted-foreground">No notes or replies yet.</p>}
      {canWork && c.status !== 'CLOSED' && (
        <div className={cn('rounded-lg border p-3', kind === 'reply' ? 'border-blue-200 bg-blue-50/60' : 'border-amber-200 bg-amber-50/60')}>
          <Tabs value={kind} onValueChange={(v) => setKind(v as 'internal' | 'reply')}>
            <TabsList aria-label="Message type" className="mb-2">
              <TabsTrigger value="internal" className="gap-1.5">
                <Lock className="size-3.5" aria-hidden /> Internal note
              </TabsTrigger>
              <TabsTrigger value="reply" className="gap-1.5">
                <MessageSquare className="size-3.5" aria-hidden /> Reply to customer
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Textarea
            aria-label={kind === 'internal' ? 'Internal note' : 'Reply to the customer'}
            rows={3}
            maxLength={5000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="bg-card"
            placeholder={kind === 'internal' ? 'Only staff see internal notes.' : 'Write to the customer. They will see exactly this text.'}
          />
          <div className="mt-2 flex justify-end">
            <Button disabled={!body.trim() || add.isPending} onClick={send}>
              {add.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : kind === 'reply' ? <Send className="size-4" /> : null}
              {kind === 'internal' ? 'Add note' : 'Send reply'}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

const TONES = {
  customer: { box: 'mr-8 border-slate-200 bg-slate-50', tag: 'Customer', tagClass: 'bg-slate-100 text-slate-700 ring-slate-500/20' },
  internal: { box: 'ml-8 border-amber-200 bg-amber-50', tag: 'Internal', tagClass: 'bg-amber-100 text-amber-800 ring-amber-600/25' },
  reply: { box: 'ml-8 border-blue-200 bg-blue-50', tag: 'Reply to customer', tagClass: 'bg-blue-100 text-blue-800 ring-blue-600/20' },
} as const;

function Bubble({ who, when, body, tone, extra }: { who: string; when: string; body: string; tone: keyof typeof TONES; extra?: string }) {
  const t = TONES[tone];
  return (
    <li className={cn('rounded-lg border px-3 py-2.5', t.box)}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold">
          {who}
          <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', t.tagClass)}>
            {tone === 'internal' && <Lock className="size-3" aria-hidden />}
            {t.tag}
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {formatDateTime(when)}
          {extra ? ` · ${extra}` : ''}
        </span>
      </div>
      <p className="text-sm whitespace-pre-wrap">{body}</p>
    </li>
  );
}
