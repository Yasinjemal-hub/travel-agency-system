import { useRef, useState, type ReactNode } from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, ArrowRightLeft, CalendarClock, CheckCircle2, ChevronDown, Copy, Info, Loader2, MessageSquareText, Pencil, Plane, Plus, Send, ShoppingCart, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { DatePicker, DateTimePicker } from '@/components/app/DatePickers';
import { PageHeader } from '@/components/app/PageHeader';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { AIRLINE_LIST } from '@/components/app/AirlineNames';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatCalendarDate, formatDateTime, formatMoney, isoToEatParts } from '@/lib/format';
import { SALES_ROLES, can, isManagerial } from '@/lib/permissions';
import { CHANNEL_LABEL, INQUIRY_STATUS, TICKET_STATUS, inquiryTargetLabel, isInquiryOpen, manualInquiryTargets, type InquiryStatus } from '@/lib/workflow';
import { Field, HistoryTimeline, StaffCombobox, Why, useStaff } from '../shared/records';
import {
  TRAVEL_CLASS_LABEL,
  TRIP_TYPE_LABEL,
  travellers,
  useAddInquiryNote,
  useAddOption,
  useAssignInquiry,
  useConvertInquiry,
  useInquiry,
  useInquiryHistory,
  useInquiryStatus,
  useOptionsPreview,
  useRemoveOption,
  useSendOptions,
  useUpdateInquiry,
  useUpdateOption,
  type InquiryDetail,
  type InquiryOption,
} from './api';
import { routeText } from './route';
import { optionsNotice, optionsOnTheWay } from './optionsMessage';
import { useDefaultCurrency } from '../shared/currencies';
import { EMPTY_OPTION, fromOption, optionSchema, optionTotal, toOptionPayload, type OptionFormValues } from './inquiryForm';

/** Statuses that need a short reason from the person changing them. */
const NEEDS_REASON: InquiryStatus[] = ['CANCELLED', 'CLOSED'];
const TABS = ['options', 'notes', 'history'] as const;
type Tab = (typeof TABS)[number];
const todayStart = () => new Date(`${isoToEatParts(new Date().toISOString()).date}T00:00:00`);

export default function InquiryDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as Tab) : 'options';
  const { data: inq, isPending, isError, error, refetch } = useInquiry(id);
  const history = useInquiryHistory(id, tab === 'history');

  if (isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    );
  if (isError || !inq) {
    const notFound = [403, 404].includes((error as { status?: number })?.status ?? 0); // 403: another agent's inquiry
    return (
      <div className="rounded-xl border bg-card shadow-card">
        {notFound ? (
          <EmptyState
            title="Inquiry not available"
            description="It may not exist, or it belongs to another agent."
            action={
              <Button asChild>
                <Link to="/inquiries">Back to inquiries</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState title="Could not load this inquiry" error={error} onRetry={() => refetch()} />
        )}
      </div>
    );
  }

  const canUpdate = can(user?.role, 'INQUIRIES', 'UPDATE');
  const mine = inq.assignedTo === user?.id;
  // The API lets a sales agent work only an inquiry assigned to them; managers and administrators may work any.
  const canWork = canUpdate && (isManagerial(user?.role) || mine);
  const open = isInquiryOpen(inq.status);

  return (
    <>
      <PageHeader
        title={inq.reference}
        subtitle={`${routeText(inq)} · ${inq.customer.fullName}`}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries', to: '/inquiries' }, { label: inq.reference }]}
        actions={<HeaderActions inq={inq} canWork={canWork} canUpdate={canUpdate} />}
      />

      <OwnershipNotice inq={inq} canUpdate={canUpdate} mine={mine} />

      {inq.sale && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          <span>
            Converted to sale{' '}
            <Link to={`/sales/${inq.sale.id}`} className="font-semibold text-primary hover:underline">
              {inq.sale.reference}
            </Link>
          </span>
          <span>· {formatMoney(inq.sale.amountDue, inq.sale.currency)} ·</span>
          <StatusBadge value={inq.sale.ticketStatus} table={TICKET_STATUS} />
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <TripCard inq={inq} />
        <Tabs value={tab === 'notes' && !inq.internalNotes ? 'options' : tab} onValueChange={(t) => setSp(t === 'options' ? {} : { tab: t }, { replace: true })} className="min-w-0 rounded-xl border bg-card p-3 shadow-card sm:p-5">
          <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] md:[mask-image:none]">
            <TabsList className="w-max">
              <TabsTrigger value="options">Price options ({inq.options.length})</TabsTrigger>
              {inq.internalNotes && <TabsTrigger value="notes">Internal notes ({inq.internalNotes.length})</TabsTrigger>}
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="options" className="pt-4">
            <OptionsTab inq={inq} canWork={canWork && open} />
          </TabsContent>
          <TabsContent value="notes" className="pt-4">
            <NotesTab inq={inq} canWork={canWork} />
          </TabsContent>
          <TabsContent value="history" className="pt-4">
            <HistoryTimeline entries={history.data?.data} loading={history.isLoading} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

// ───────────────────────── trip card ─────────────────────────

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function TripCard({ inq }: { inq: InquiryDetail }) {
  return (
    <section aria-labelledby="trip-title" className="card-lift h-fit rounded-xl border bg-card p-5 shadow-card">
      <h2 id="trip-title" className="mb-2 flex items-center gap-2 text-base font-semibold text-navy">
        <Plane className="size-4 text-primary" aria-hidden /> Trip request
      </h2>
      <dl className="divide-y">
        <Row label="Status">
          <StatusBadge value={inq.status} table={INQUIRY_STATUS} testId="inquiry-status" />
        </Row>
        <Row label="Customer">
          <Link to={`/customers/${inq.customer.id}`} className="font-medium text-primary hover:underline">
            {inq.customer.fullName}
          </Link>
          <div className="text-xs text-muted-foreground">
            {inq.customer.phone}
            {inq.customer.email ? ` · ${inq.customer.email}` : ''}
          </div>
        </Row>
        <Row label="Trip">
          {TRIP_TYPE_LABEL[inq.tripType]} · {routeText(inq)}
        </Row>
        <Row label="Dates">
          {formatCalendarDate(inq.travelDate)}
          {inq.returnDate ? ` – ${formatCalendarDate(inq.returnDate)}` : ''}
          {inq.legs?.slice(1).map((l) => `, ${formatCalendarDate(l.date)}`)}
        </Row>
        <Row label="Travellers">{travellers(inq)}</Row>
        <Row label="Class">{inq.travelClass ? TRAVEL_CLASS_LABEL[inq.travelClass] : '—'}</Row>
        <Row label="Airline">{inq.preferredAirline ?? 'Any'}</Row>
        <Row label="Budget">{inq.budget ? formatMoney(inq.budget, inq.budgetCurrency) : '—'}</Row>
        <Row label="Received via">{CHANNEL_LABEL[inq.channel as keyof typeof CHANNEL_LABEL] ?? inq.channel}</Row>
        <Row label="Agent">{inq.agent?.name ?? <span className="font-medium text-warning">Unassigned</span>}</Row>
        <Row label="Follow-up">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {inq.nextFollowUpAt ? formatDateTime(inq.nextFollowUpAt) : '—'}
            {inq.isFollowUpDue && <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-800 ring-1 ring-orange-600/25 ring-inset">Due</span>}
            {inq.isOverdue && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-600/20 ring-inset">Overdue</span>}
          </span>
        </Row>
        <Row label="Recorded">
          {formatDateTime(inq.createdAt)}
          {inq.creator ? ` by ${inq.creator.name}` : ''}
        </Row>
      </dl>
      {inq.notes && (
        <div className="mt-3 rounded-lg bg-surface-muted p-3">
          <p className="text-xs font-medium text-muted-foreground">Notes from the customer</p>
          <p className="mt-1 text-sm whitespace-pre-wrap">{inq.notes}</p>
        </div>
      )}
    </section>
  );
}

// ───────────────────────── header actions ─────────────────────────

function HeaderActions({ inq, canWork, canUpdate }: { inq: InquiryDetail; canWork: boolean; canUpdate: boolean }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const status = useInquiryStatus(inq.id);
  const [reasonFor, setReasonFor] = useState<InquiryStatus | null>(null);
  const [followUp, setFollowUp] = useState(false);
  const targets = canWork ? manualInquiryTargets(inq.status, user?.role) : [];
  const open = isInquiryOpen(inq.status);

  const change = async (to: InquiryStatus, reason?: string) => {
    try {
      await status.mutateAsync({ status: to, reason });
      toast.success(`Status changed to ${INQUIRY_STATUS[to].label}`);
      setReasonFor(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not change the status.'));
    }
  };

  return (
    <>
      {canUpdate && open && <AssignButton inq={inq} />}
      {canWork && open && (
        <Button variant="outline" onClick={() => setFollowUp(true)}>
          <CalendarClock className="size-4" /> Follow-up
        </Button>
      )}
      {canWork && open && (
        <Button variant="outline" onClick={() => navigate(`/inquiries/${inq.id}/edit`)}>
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
          <DropdownMenuContent align="end" className="w-52">
            {targets.map((s) => (
              <DropdownMenuItem key={s} variant={s === 'CANCELLED' ? 'destructive' : 'default'} onSelect={() => (NEEDS_REASON.includes(s) ? setReasonFor(s) : change(s))}>
                {inquiryTargetLabel(inq.status, s)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ReasonDialog
        key={reasonFor ?? 'none'}
        open={!!reasonFor}
        title={reasonFor ? `${inquiryTargetLabel(inq.status, reasonFor)}: why?` : ''}
        pending={status.isPending}
        onCancel={() => setReasonFor(null)}
        onConfirm={(reason) => reasonFor && change(reasonFor, reason)}
      />
      {followUp && <FollowUpDialog inq={inq} onClose={() => setFollowUp(false)} />}
    </>
  );
}

function AssignButton({ inq }: { inq: InquiryDetail }) {
  const { user } = useAuth();
  const assign = useAssignInquiry(inq.id);
  const { allowed: canPickStaff } = useStaff([]);
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<string | undefined>(inq.assignedTo ?? undefined);
  const isSalesRole = user?.role === 'SALES_AGENT' || user?.role === 'MANAGER';

  const run = async (to?: string) => {
    try {
      await assign.mutateAsync(to);
      toast.success('Inquiry assigned');
      setPicking(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not assign the inquiry.'));
    }
  };

  if (canPickStaff) {
    return (
      <>
        <Button variant="outline" onClick={() => setPicking(true)}>
          <UserPlus className="size-4" /> {inq.assignedTo ? 'Reassign' : 'Assign'}
        </Button>
        <Dialog open={picking} onOpenChange={setPicking}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Assign inquiry</DialogTitle>
              <DialogDescription>Sales agents and managers can own inquiries.</DialogDescription>
            </DialogHeader>
            <Field label="Assign to">{(fid) => <StaffCombobox id={fid} roles={SALES_ROLES} value={choice} onChange={setChoice} allowClear={false} />}</Field>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPicking(false)}>
                Cancel
              </Button>
              <Button disabled={!choice || assign.isPending} onClick={() => run(choice)}>
                {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Assign
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  // Sales agents can pick up an unassigned inquiry themselves.
  if (isSalesRole && !inq.assignedTo) {
    return (
      <Button variant="outline" disabled={assign.isPending} onClick={() => run(undefined)}>
        {assign.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserCheck className="size-4" />} Assign to me
      </Button>
    );
  }
  return null;
}

function OwnershipNotice({ inq, canUpdate, mine }: { inq: InquiryDetail; canUpdate: boolean; mine: boolean }) {
  const { user } = useAuth();
  if (user?.role !== 'SALES_AGENT' || !canUpdate || mine || !isInquiryOpen(inq.status)) return null;
  return (
    <div role="status" className="mb-4 flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      {inq.assignedTo
        ? `This inquiry belongs to ${inq.agent?.name ?? 'another agent'}. You can view it, but only they (or a manager) can work on it.`
        : 'This inquiry is unassigned. Assign it to yourself to work on it.'}
    </div>
  );
}

function ReasonDialog({ open, title, pending, onCancel, onConfirm }: { open: boolean; title: string; pending: boolean; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>The reason is kept in the inquiry history.</DialogDescription>
        </DialogHeader>
        <Field label="Reason" hint={`${reason.length} / 500`}>
          {(fid) => <Textarea id={fid} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={reason.trim().length < 3 || pending} onClick={() => onConfirm(reason.trim())}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FollowUpDialog({ inq, onClose }: { inq: InquiryDetail; onClose: () => void }) {
  const update = useUpdateInquiry(inq.id);
  const [when, setWhen] = useState<string | undefined>(inq.nextFollowUpAt ?? undefined);
  const save = async (value: string | null) => {
    try {
      await update.mutateAsync({ nextFollowUpAt: value });
      toast.success(value ? 'Follow-up scheduled' : 'Follow-up cleared');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not save the follow-up.'));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schedule a follow-up</DialogTitle>
          <DialogDescription>The assigned agent is reminded when the follow-up is due.</DialogDescription>
        </DialogHeader>
        <Field label="Next follow-up" hint="Addis Ababa time (EAT).">
          {(fid) => <DateTimePicker id={fid} value={when} onChange={setWhen} disabled={(d) => d < todayStart()} />}
        </Field>
        <DialogFooter className="sm:justify-between">
          {/* Present (disabled) even before a follow-up exists, so the layout does not jump once one is saved. */}
          <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={!inq.nextFollowUpAt || update.isPending} onClick={() => save(null)}>
            Clear
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!when || update.isPending} onClick={() => when && save(when)}>
              {update.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── options ─────────────────────────

function OptionsTab({ inq, canWork }: { inq: InquiryDetail; canWork: boolean }) {
  const [editing, setEditing] = useState<InquiryOption | 'new' | null>(null);
  const remove = useRemoveOption(inq.id);
  const confirm = useConfirm();
  const [sending, setSending] = useState(false);
  const [converting, setConverting] = useState<InquiryOption | null>(null);
  const { user } = useAuth();
  const canSend = can(user?.role, 'TELEGRAM_SEND', 'EXECUTE');
  const canConvert = canWork && inq.status === 'RESPONSE_SENT';
  const notice = optionsNotice(inq);
  const convertWhy = optionsOnTheWay(inq) ? 'The options are still on their way to the customer.' : inq.status === 'PRICE_CONFIRMED' ? 'Send the options to the customer (status “Response sent”) before converting.' : undefined;

  const removeOption = async (o: InquiryOption) => {
    if (!(await confirm({ title: `Remove the ${o.airline} option?`, description: 'Messages already sent to the customer keep it.', confirmText: 'Remove', destructive: true }))) return;
    try {
      await remove.mutateAsync(o.id);
      toast.success('Price option removed');
    } catch (e) {
      toast.error(errorText(e, 'Could not remove the option.'));
    }
  };

  return (
    <>
      {notice && (
        <p
          role={notice.tone === 'problem' ? 'alert' : 'status'}
          className={`mb-4 flex items-start gap-2 rounded-md border p-3 text-sm ${notice.tone === 'problem' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
        >
          {notice.tone === 'problem' ? <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> : <Send className="mt-0.5 size-4 shrink-0" aria-hidden />} {notice.text}
        </p>
      )}
      {canWork && (
        <div className="mb-4 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Add price option
          </Button>
          {canSend && inq.options.length > 0 && (
            <Button variant="outline" onClick={() => setSending(true)}>
              <Send className="size-4" /> Send options to customer
            </Button>
          )}
        </div>
      )}
      {inq.options.length === 0 ? (
        <EmptyState icon={<Plane className="size-6" />} title="No price options yet" description={canWork ? 'Add the flights you found for the customer.' : undefined} />
      ) : (
        <ul aria-label="Price options" className="space-y-3">
          {inq.options.map((o) => (
            <li key={o.id} className="card-lift rounded-lg border bg-card p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {o.airline}
                    {o.selected && <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-green-600/20 ring-inset">Chosen</span>}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {o.flightNumbers} · {o.travelClass} · {o.stops === 0 ? 'Direct' : `${o.stops} stop${o.stops > 1 ? 's' : ''}`}
                  </div>
                  <div className="mt-2 text-sm">
                    <span className="text-muted-foreground">Departs</span> {formatDateTime(o.departAt)} <span className="mx-1 text-muted-foreground">·</span>
                    <span className="text-muted-foreground">Arrives</span> {formatDateTime(o.arriveAt)}
                  </div>
                </div>
                <div className="shrink-0 sm:text-right">
                  <div className="text-lg font-semibold tabular-nums">{formatMoney(o.totalPrice, o.currency)}</div>
                  <div className="text-xs text-muted-foreground">adult {formatMoney(o.fareAdult)}</div>
                </div>
              </div>
              {(o.baggage || Number(o.fareChild) > 0 || Number(o.fareInfant) > 0 || o.expiresAt || o.conditions) && (
                <dl className="mt-3 grid gap-x-6 gap-y-1 border-t pt-3 text-sm sm:grid-cols-2">
                  {o.baggage && <Detail label="Baggage">{o.baggage}</Detail>}
                  {Number(o.fareChild) > 0 && <Detail label="Child fare">{formatMoney(o.fareChild, o.currency)}</Detail>}
                  {Number(o.fareInfant) > 0 && <Detail label="Infant fare">{formatMoney(o.fareInfant, o.currency)}</Detail>}
                  {o.expiresAt && <Detail label="Valid until">{formatDateTime(o.expiresAt)}</Detail>}
                  {o.conditions && (
                    <Detail label="Conditions" wide>
                      {o.conditions}
                    </Detail>
                  )}
                </dl>
              )}
              {canWork && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Remove the ${o.airline} option`} disabled={remove.isPending} onClick={() => removeOption(o)}>
                    <Trash2 className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(o)}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <Why reason={!canConvert ? convertWhy : undefined}>
                    <Button size="sm" variant={canConvert ? 'default' : 'outline'} disabled={!canConvert} onClick={() => setConverting(o)}>
                      <ShoppingCart className="size-4" /> Convert to sale
                    </Button>
                  </Why>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <OptionDialog inq={inq} option={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {sending && <SendOptionsDialog inq={inq} onClose={() => setSending(false)} />}
      {converting && <ConvertDialog inq={inq} option={converting} onClose={() => setConverting(null)} />}
    </>
  );
}

function Detail({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="inline text-muted-foreground">{label}: </dt>
      <dd className="inline whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

function OptionDialog({ inq, option, onClose }: { inq: InquiryDetail; option?: InquiryOption; onClose: () => void }) {
  const add = useAddOption(inq.id);
  const update = useUpdateOption(inq.id, option?.id ?? '');
  const save = option ? update : add;
  const inFlight = useRef(false);
  const form = useForm<OptionFormValues>({
    resolver: zodResolver(optionSchema) as unknown as Resolver<OptionFormValues>,
    defaultValues: option ? fromOption(option) : { ...EMPTY_OPTION, travelClass: inq.travelClass ? TRAVEL_CLASS_LABEL[inq.travelClass] : 'Economy', airline: inq.preferredAirline ?? '' },
  });
  useDefaultCurrency(form, 'currency', !option);
  const fares = useWatch({ control: form.control, name: ['fareAdult', 'fareChild', 'fareInfant', 'currency'] });
  const total = optionTotal({ fareAdult: fares[0] ?? '', fareChild: fares[1] ?? '', fareInfant: fares[2] ?? '' }, inq);

  const submit = async (v: OptionFormValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await save.mutateAsync(toOptionPayload(v));
      toast.success(option ? 'Price option updated' : 'Price option added');
      onClose();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not save the option.'));
    } finally {
      inFlight.current = false;
    }
  };

  const text = (name: keyof OptionFormValues, label: string, props: React.ComponentProps<typeof Input> = {}, className?: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...props} {...field} value={field.value ?? ''} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
  const when = (name: 'departAt' | 'arriveAt' | 'expiresAt', label: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <DateTimePicker id={name} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} />
          <FormMessage />
        </FormItem>
      )}
    />
  );
  const fare = { type: 'number', inputMode: 'decimal', min: 0, step: '0.01' } as const;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{option ? 'Edit price option' : 'Add price option'}</DialogTitle>
          <DialogDescription>Times are Addis Ababa time (EAT).{inq.tripType !== 'ONE_WAY' && ' Enter the times of the first flight, the flight numbers of all of them, and the fare for the whole trip.'} The system calculates the exact total.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="add-option" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-2">
            {text('airline', 'Airline', { list: AIRLINE_LIST, maxLength: 100, placeholder: 'Ethiopian Airlines' })}
            {text('flightNumbers', 'Flight numbers', { maxLength: 255, placeholder: 'ET 600, ET 601' })}
            {when('departAt', 'Departs (EAT)')}
            {when('arriveAt', 'Arrives (EAT)')}
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3">
              {text('stops', 'Stops', { type: 'number', inputMode: 'numeric', min: 0, max: 10, step: 1 })}
              {text('travelClass', 'Class', { maxLength: 50 })}
            </div>
            {text('baggage', 'Baggage', { maxLength: 255, placeholder: '2 × 23 kg' })}
            {text('fareAdult', `Adult fare (×${inq.adults})`, fare)}
            {text('fareChild', `Child fare (×${inq.children})`, { ...fare, disabled: !inq.children })}
            {text('fareInfant', `Infant fare (×${inq.infants})`, { ...fare, disabled: !inq.infants })}
            {text('currency', 'Currency', { maxLength: 3, className: 'font-mono uppercase' })}
            {when('expiresAt', 'Price valid until')}
            <div className="rounded-lg bg-surface-muted p-3">
              <div className="text-xs text-muted-foreground">Estimated total</div>
              <div className="text-lg font-semibold tabular-nums">{formatMoney(total || 0, (fares[3] ?? '').toUpperCase() || undefined)}</div>
            </div>
            {text('overrideTotalPrice', 'Change total to (optional)', { ...fare, placeholder: 'Keep the calculated total' })}
            {text('overrideReason', 'Reason for the changed total', { maxLength: 500, placeholder: 'e.g. Agreed discount' })}
            <FormField
              control={form.control}
              name="conditions"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Conditions</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={5000} placeholder="Change and refund rules" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-option" disabled={save.isPending}>
            {save.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} {option ? 'Save' : 'Add option'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const isExpired = (o: InquiryOption) => !!o.expiresAt && new Date(o.expiresAt) <= new Date();

function SendOptionsDialog({ inq, onClose }: { inq: InquiryDetail; onClose: () => void }) {
  // Expired prices start unticked: the API refuses to send them.
  const [chosen, setChosen] = useState(() => inq.options.filter((o) => !isExpired(o)).map((o) => o.id));
  const preview = useOptionsPreview(inq.id, chosen);
  const send = useSendOptions(inq.id);
  const status = useInquiryStatus(inq.id);
  const p = preview.data;

  const viaTelegram = async () => {
    try {
      const { message, alreadyQueued } = await send.mutateAsync(chosen);
      if (alreadyQueued) toast.warning(message); // the same options again: nothing new goes to the customer
      else toast.success(message);
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not send the options.'));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p?.renderedText ?? '');
      toast.success('Message copied');
    } catch {
      toast.error('Could not copy. Select the text and copy it by hand.');
    }
  };
  // When the options went out another way (phone, e-mail, in person), record that the customer has them.
  const markSent = async () => {
    try {
      await status.mutateAsync({ status: 'RESPONSE_SENT' });
      toast.success('Marked as sent to the customer');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not update the status.'));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Options for {inq.customer.fullName}</DialogTitle>
          <DialogDescription>This is the message the customer receives.</DialogDescription>
        </DialogHeader>
        <ul aria-label="Options to send" className="space-y-2">
          {inq.options.map((o) => (
            <li key={o.id}>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={chosen.includes(o.id)} disabled={isExpired(o)} onCheckedChange={(v) => setChosen(inq.options.map((x) => x.id).filter((x) => (x === o.id ? v === true : chosen.includes(x))))} />
                {o.airline} · {o.flightNumbers} · {formatMoney(o.totalPrice, o.currency)}
                {isExpired(o) && <span className="text-destructive">(price expired)</span>}
              </label>
            </li>
          ))}
        </ul>
        {!chosen.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Choose at least one option to send.</p>
        ) : preview.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : preview.isError ? (
          <ErrorState title="Could not prepare the message" error={preview.error} onRetry={() => preview.refetch()} />
        ) : (
          <>
            {p && !p.canSendViaTelegram && (
              <div role="alert" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                <div>
                  <p>{p.message}</p>
                </div>
              </div>
            )}
            <pre className="max-h-80 overflow-auto rounded-lg border bg-surface-muted p-3 font-sans text-sm whitespace-pre-wrap">{p?.renderedText}</pre>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button variant="outline" disabled={!chosen.length || !p?.renderedText} onClick={copy}>
            <Copy className="size-4" /> Copy text
          </Button>
          {inq.status === 'PRICE_CONFIRMED' && (
            <Button variant="outline" disabled={status.isPending} onClick={markSent}>
              {status.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ArrowRightLeft className="size-4" />} I sent them another way
            </Button>
          )}
          <Button disabled={!chosen.length || preview.isFetching || !p?.canSendViaTelegram || send.isPending} onClick={viaTelegram}>
            {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send on Telegram
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConvertDialog({ inq, option, onClose }: { inq: InquiryDetail; option: InquiryOption; onClose: () => void }) {
  const navigate = useNavigate();
  const convert = useConvertInquiry(inq.id);
  const [fee, setFee] = useState('');
  const [due, setDue] = useState<string>();
  const feeError = fee.trim() !== '' && !(Number.isFinite(Number(fee)) && Number(fee) >= 0) ? 'Enter an amount of 0 or more' : undefined;
  const submit = async () => {
    if (feeError || convert.isPending) return;
    try {
      const r = await convert.mutateAsync({ optionId: option.id, serviceFee: fee.trim() ? Number(fee) : undefined, paymentDueDate: due });
      toast.success(`Sale ${r.sale.reference} created`);
      navigate(`/sales/${r.sale.id}?pay=1`); // next: send the customer the payment details
    } catch (e) {
      toast.error(errorText(e, 'Could not convert the inquiry.'));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Convert to sale</DialogTitle>
          <DialogDescription>{inq.adults + inq.children + inq.infants > 1 ? `This inquiry is for ${travellers(inq)}. The customer becomes the first passenger; add the others on the sale before tickets are issued.` : 'The customer becomes the passenger.'}{inq.tripType !== 'ONE_WAY' && ` Only the first flight is copied: add the ${inq.tripType === 'RETURN' ? 'flight back' : 'other flights'} on the sale before tickets are issued.`} This cannot be undone.</DialogDescription>
        </DialogHeader>
        <p className="rounded-lg bg-surface-muted p-3 text-sm">
          <span className="font-semibold">{option.airline}</span> · {option.flightNumbers} · {formatMoney(option.totalPrice, option.currency)}
        </p>
        <Field label={`Service fee (${option.currency})`} error={feeError}>
          {(fid) => <Input id={fid} type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" value={fee} onChange={(e) => setFee(e.target.value)} aria-invalid={!!feeError || undefined} />}
        </Field>
        <Field label="Payment due" hint="Reminders go out 1, 4 and 7 days after this date while money is owed.">
          {(fid) => <DatePicker id={fid} value={due} onChange={setDue} disabled={(d) => d < todayStart()} placeholder="No due date" />}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!!feeError || convert.isPending} onClick={submit}>
            {convert.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Create sale
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── notes ─────────────────────────

function NotesTab({ inq, canWork }: { inq: InquiryDetail; canWork: boolean }) {
  const add = useAddInquiryNote(inq.id);
  const [body, setBody] = useState('');
  const save = async () => {
    if (add.isPending) return;
    try {
      await add.mutateAsync(body.trim());
      setBody('');
      toast.success('Note added');
    } catch (e) {
      toast.error(errorText(e, 'Could not add the note.'));
    }
  };
  const notes = [...(inq.internalNotes ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      {canWork && (
        <div className="mb-5 space-y-2">
          <Textarea aria-label="New internal note" rows={3} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Calls, decisions, anything colleagues should know. Customers never see these notes." />
          <div className="flex justify-end">
            <Button disabled={!body.trim() || add.isPending} onClick={save}>
              {add.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Add note
            </Button>
          </div>
        </div>
      )}
      {notes.length === 0 ? (
        <EmptyState icon={<MessageSquareText className="size-6" />} title="No notes yet" />
      ) : (
        <ul className="divide-y">
          {notes.map((n) => (
            <li key={n.id} className="py-3">
              <div className="text-sm font-medium">
                {n.author?.name ?? 'Unknown'} <span className="font-normal text-muted-foreground">· {formatDateTime(n.createdAt)}</span>
              </div>
              <p className="mt-1 text-sm whitespace-pre-wrap">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
