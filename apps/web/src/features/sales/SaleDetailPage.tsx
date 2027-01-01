import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Ban, Check, ChevronDown, CircleDollarSign, Clock, CreditCard, Eye, Loader2, Pencil, Plane, Plus, Receipt, Trash2, Undo2, UserPlus, Users, Wallet, X } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { DatePicker, DateTimePicker } from '@/components/app/DatePickers';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { StatusBadge, toneClass } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ApiError, apiFetch } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { fileProblem } from '@/lib/files';
import { formatCalendarDate, formatDateTime, formatMoney, isoToEatParts } from '@/lib/format';
import { SALES_ROLES, can, isManagerial } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PAYMENT_STATUS, TICKET_STATUS, isSaleClosed, saleStatusChoices, type PaymentMethod, type TicketStatus } from '@/lib/workflow';
import { Attachments, UploadButton, uploadFile, useAttachments } from '../shared/Attachments';
import { ReceiptDialog } from '../shared/Receipts';
import { Field, HistoryTimeline, StaffCombobox } from '../shared/records';
import {
  GENDER_LABEL,
  PASSENGER_TYPE_LABEL,
  PAYMENT_STATE_LABEL,
  useAddPassenger,
  missingPassengers,
  useRemovePassenger,
  useIssueTickets,
  usePaymentStatus,
  useRecordPayment,
  useRefund,
  useSale,
  useSaleHistory,
  useSalePayments,
  useSaleStatus,
  useUpdatePassenger,
  useUpdateSale,
  type Gender,
  type Passenger,
  type PassengerType,
  type Payment,
  type SaleDetail,
  type Segment,
} from './api';
import {
  EMPTY_PASSENGER,
  canAddReceipt,
  duplicatePassenger,
  editSaleBody,
  editSaleSchema,
  fromSale,
  overpaidBy,
  passengerFormSchema,
  paymentSchema,
  refundSchema,
  toPassengerPayload,
  type EditSaleValues,
  type PassengerValues,
  type PaymentValues,
  type RefundValues,
} from './saleForm';
import { Reminders, RescheduleDialog } from './FlightChanges';
import { reminderNote, type ReminderRow } from './reminderNote';
import { missingFlightText } from './flights';
import PaymentDetailsDialog from './PaymentDetailsDialog';

const TABS = ['payments', 'flights', 'passengers', 'files', 'history'] as const;
type Tab = (typeof TABS)[number];
const NONE = '__none';
const endOfTodayEat = () => new Date(`${isoToEatParts(new Date().toISOString()).date}T23:59:59`);

/** Two people editing the same sale: the API refuses the second save (STALE_VERSION); say so plainly. */
const staleAware = (e: unknown, fallback: string) =>
  e instanceof ApiError && e.code === 'STALE_VERSION' ? 'Someone else changed this sale meanwhile. The page has been refreshed; please try again.' : errorText(e, fallback);

export default function SaleDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as Tab) : 'payments';
  const { data: sale, isPending, isError, error, refetch } = useSale(id);
  const payments = useSalePayments(id);
  const history = useSaleHistory(id, tab === 'history');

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
  if (isError || !sale) {
    const notFound = (error as { status?: number })?.status === 404;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        {notFound ? (
          <EmptyState
            title="Sale not found"
            description="It may not exist, or it is not visible to you."
            action={
              <Button asChild>
                <Link to="/sales">Back to sales</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState title="Could not load this sale" error={error} onRetry={() => refetch()} />
        )}
      </div>
    );
  }

  const canEditPassengers = can(user?.role, 'SALES', 'UPDATE') && sale.isEditable;
  const b = payments.data?.balance;
  const state = b ? PAYMENT_STATE_LABEL[b.paymentStatus] : undefined;

  return (
    <>
      <PageHeader
        title={sale.reference}
        subtitle={`${sale.customer.fullName} · ${formatMoney(sale.amountDue, sale.currency)}`}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales', to: '/sales' }, { label: sale.reference }]}
        actions={<SaleActions sale={sale} canUpdate={can(user?.role, 'SALES', 'UPDATE')} />}
      />
      {sale.ticketStatus === 'CANCELLED' && (
        <div role="status" className="mb-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <Ban className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Cancelled {formatDateTime(sale.cancelledAt)}</p>
            {sale.cancellationReason && <p>{sale.cancellationReason}</p>}
          </div>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-4">
          <BookingCard sale={sale} />
          <PriceCard sale={sale} />
        </div>
        <div className="min-w-0 space-y-4">
          {b && (
            <section aria-label="Balance" className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Paid (confirmed)" value={formatMoney(b.netPaid, b.currency)} tone="success" icon={<Wallet className="size-5" />} hint={state && <span className={cn('mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass(state.color))}>{state.label}</span>} />
              <StatCard label="Awaiting confirmation" value={formatMoney(b.pending, b.currency)} tone="warning" icon={<Clock className="size-5" />} />
              <StatCard label="Outstanding" value={<span className={Number(b.outstanding) > 0 ? 'text-destructive' : 'text-success'}>{formatMoney(b.outstanding, b.currency)}</span>} tone="accent" icon={<CircleDollarSign className="size-5" />} />
            </section>
          )}
          <Tabs value={tab} onValueChange={(t) => setSp(t === 'payments' ? {} : { tab: t }, { replace: true })} className="rounded-xl border bg-card p-3 shadow-card sm:p-5">
            <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] md:[mask-image:none]">
              <TabsList className="w-max">
                <TabsTrigger value="payments">Payments ({payments.data?.data.length ?? '…'})</TabsTrigger>
                <TabsTrigger value="flights">Flights ({sale.segments.length})</TabsTrigger>
                <TabsTrigger value="passengers">Passengers ({sale.passengers.length})</TabsTrigger>
                <TabsTrigger value="files">Files</TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="payments" className="pt-4">
              <PaymentsTab sale={sale} payments={payments.data?.data} available={b?.available} loading={payments.isLoading} error={payments.isError ? payments.error : undefined} onRetry={() => payments.refetch()} />
            </TabsContent>
            <TabsContent value="flights" className="pt-4">
              <FlightsTab sale={sale} canUpdate={can(user?.role, 'SALES', 'UPDATE') && !isSaleClosed(sale.ticketStatus)} />
            </TabsContent>
            <TabsContent value="passengers" className="pt-4">
              <PassengersTab sale={sale} canUpdate={canEditPassengers} />
            </TabsContent>
            <TabsContent value="files" className="pt-4">
              <Attachments owner="sales" id={sale.id} canAdd={can(user?.role, 'SALES', 'UPDATE')} />
            </TabsContent>
            <TabsContent value="history" className="pt-4">
              <HistoryTimeline entries={history.data?.data} loading={history.isLoading} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </>
  );
}

// ───────────────────────── summary cards ─────────────────────────

function Row({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 text-sm', className)}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function BookingCard({ sale }: { sale: SaleDetail }) {
  return (
    <section aria-labelledby="booking-title" className="card-lift rounded-xl border bg-card p-5 shadow-card">
      <h2 id="booking-title" className="mb-2 flex items-center gap-2 text-base font-semibold text-navy">
        <Receipt className="size-4 text-primary" aria-hidden /> Booking
      </h2>
      <dl className="divide-y">
        <Row label="Status">
          <StatusBadge value={sale.ticketStatus} table={TICKET_STATUS} testId="sale-status" />
        </Row>
        <Row label="Customer">
          <Link to={`/customers/${sale.customer.id}`} className="font-medium text-primary hover:underline">
            {sale.customer.fullName}
          </Link>
          <div className="text-xs text-muted-foreground">
            {sale.customer.phone}
            {sale.customer.email ? ` · ${sale.customer.email}` : ''}
          </div>
        </Row>
        <Row label="Sales agent">{sale.salesAgent?.name ?? '—'}</Row>
        <Row label="From inquiry">
          {sale.inquiry ? (
            <Link to={`/inquiries/${sale.inquiry.id}`} className="text-primary hover:underline">
              {sale.inquiry.reference}
            </Link>
          ) : (
            'Direct sale'
          )}
        </Row>
        <Row label="Sale date">{formatCalendarDate(sale.saleDate)}</Row>
        <Row label="PNR">{sale.pnr ? <span className="font-mono">{sale.pnr}</span> : <span className="text-muted-foreground">Not set</span>}</Row>
        <Row label="Payment due">{sale.paymentDueDate ? formatCalendarDate(sale.paymentDueDate) : '—'}</Row>
        {sale.issuedAt && <Row label="Issued">{formatDateTime(sale.issuedAt)}</Row>}
      </dl>
      {sale.notes && <p className="mt-3 rounded-lg bg-surface-muted p-3 text-sm whitespace-pre-wrap">{sale.notes}</p>}
    </section>
  );
}

function PriceCard({ sale }: { sale: SaleDetail }) {
  const money = (v: string) => <span className="tabular-nums">{formatMoney(v, sale.currency)}</span>;
  return (
    <section aria-labelledby="price-title" className="card-lift rounded-xl border bg-card p-5 shadow-card">
      <h2 id="price-title" className="mb-2 flex items-center gap-2 text-base font-semibold text-navy">
        <CreditCard className="size-4 text-primary" aria-hidden /> Price
      </h2>
      <dl className="divide-y [&_dd]:text-right">
        <Row label="Fares">{money(sale.subtotal)}</Row>
        <Row label="Service fee">{money(sale.serviceFee)}</Row>
        {Number(sale.discount) > 0 && (
          <Row label="Discount">
            − {money(sale.discount)}
            {sale.discountReason && <div className="text-xs text-muted-foreground">{sale.discountReason}</div>}
          </Row>
        )}
        {Number(sale.taxAmount) > 0 && <Row label={`Tax ${sale.taxRate}%`}>{money(sale.taxAmount)}</Row>}
        <Row label={<span className="font-semibold text-foreground">Amount due</span>} className="font-semibold">
          {money(sale.amountDue)}
        </Row>
      </dl>
    </section>
  );
}

// ───────────────────────── header actions ─────────────────────────

function SaleActions({ sale, canUpdate }: { sale: SaleDetail; canUpdate: boolean }) {
  const { user } = useAuth();
  const status = useSaleStatus(sale.id);
  const [editing, setEditing] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [issuing, setIssuing] = useState(false);
  // A sale just made from an inquiry opens with ?pay=1: sending the payment details is the next step.
  const [sp, setSp] = useSearchParams();
  const [paying, setPaying] = useState(sp.get('pay') === '1');
  const closePaying = () => {
    setPaying(false);
    setSp((prev) => (prev.delete('pay'), prev), { replace: true });
  };
  const owed = Number(useSalePayments(sale.id).data?.balance.outstanding ?? 0);
  const canAskPayment = canUpdate && !isSaleClosed(sale.ticketStatus) && owed > 0;
  const choices = canUpdate ? saleStatusChoices(sale.ticketStatus) : [];

  const change = async (to: TicketStatus, reason?: string) => {
    try {
      await status.mutateAsync({ status: to, version: sale.version, reason });
      toast.success(`Status changed to ${TICKET_STATUS[to].label}`);
      setCancelling(false);
    } catch (e) {
      toast.error(staleAware(e, 'Could not change the status.'));
    }
  };

  return (
    <>
      {canUpdate && isManagerial(user?.role) && !isSaleClosed(sale.ticketStatus) && (
        <Button variant="outline" onClick={() => setReassigning(true)}>
          <UserPlus className="size-4" /> Reassign
        </Button>
      )}
      {canUpdate && (
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil className="size-4" /> Edit
        </Button>
      )}
      {canAskPayment && (
        <Button variant="outline" onClick={() => setPaying(true)}>
          <Wallet className="size-4" /> Send payment details
        </Button>
      )}
      {canUpdate && sale.ticketStatus === 'PAID' && (
        <Button onClick={() => setIssuing(true)}>
          <Receipt className="size-4" /> Issue tickets
        </Button>
      )}
      {choices.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button disabled={status.isPending}>
              {status.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Change status <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {choices.map((c) =>
              c.disabledReason ? (
                <Tooltip key={c.status}>
                  <TooltipTrigger asChild>
                    <div>
                      <DropdownMenuItem disabled>{TICKET_STATUS[c.status].label} (automatic)</DropdownMenuItem>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="left" className="max-w-64">
                    {c.disabledReason}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <DropdownMenuItem key={c.status} variant={c.status === 'CANCELLED' ? 'destructive' : 'default'} onSelect={() => (c.status === 'CANCELLED' ? setCancelling(true) : change(c.status))}>
                  {TICKET_STATUS[c.status].label}
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {editing && <EditSaleDialog sale={sale} onClose={() => setEditing(false)} />}
      {reassigning && <ReassignDialog sale={sale} onClose={() => setReassigning(false)} />}
      {paying && canAskPayment && <PaymentDetailsDialog sale={sale} onClose={closePaying} />}
      {issuing && <IssueTicketsDialog sale={sale} onClose={() => setIssuing(false)} />}
      {cancelling && (
        <ReasonDialog title={`Cancel ${sale.reference}?`} description="The customer’s booking is cancelled. The reason is kept in the history." confirmText="Cancel sale" pending={status.isPending} onCancel={() => setCancelling(false)} onConfirm={(r) => change('CANCELLED', r)} />
      )}
    </>
  );
}

/** SAL-07: enter the e-ticket number (13 digits) for every passenger and the issue date (starts as now); the sale then becomes Ticket issued. */
function IssueTicketsDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const issue = useIssueTickets(sale.id);
  // A refund leaves the status at Paid; the API refuses to issue while money is owed, so say it before the form is filled in.
  const owed = Number(useSalePayments(sale.id).data?.balance.outstanding ?? 0);
  const [numbers, setNumbers] = useState<Record<string, string>>(() =>
    Object.fromEntries(sale.passengers.map((p) => [p.id, p.ticketNumber ?? ''])),
  );
  const [issuedAt, setIssuedAt] = useState<string | undefined>(() => new Date().toISOString());
  const clean = (v: string) => v.replace(/[\s-]/g, '');
  const invalid = sale.passengers.filter((p) => !/^[0-9]{13}$/.test(clean(numbers[p.id] ?? '')));
  const noPnr = !sale.pnr;
  const noPassengers = sale.passengers.length === 0;
  const missing = missingPassengers(sale);

  const submit = async () => {
    try {
      await issue.mutateAsync({
        version: sale.version,
        tickets: sale.passengers.map((p) => ({ passengerId: p.id, ticketNumber: clean(numbers[p.id] ?? '') })),
        issuedAt,
      });
      onClose();
      // The reminder goes out hours before the flight: say when, so nobody waits for it now.
      const reminders = await apiFetch<{ data: ReminderRow[] }>(`/sales/${sale.id}/reminders`).catch(() => null);
      toast.success(`Tickets issued for ${sale.reference}`, { description: reminders ? reminderNote(reminders.data) : undefined });
    } catch (e) {
      toast.error(staleAware(e, 'Could not issue the tickets.'));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Issue tickets for {sale.reference}</DialogTitle>
          <DialogDescription>
            Enter the 13-digit e-ticket number for each passenger. The booking then shows as Ticket issued to the customer.
          </DialogDescription>
        </DialogHeader>

        {owed > 0 && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {formatMoney(owed, sale.currency)} is still to be paid. Tickets can be issued once the sale is fully paid.
          </p>
        )}
        {noPnr && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> Add the booking PNR first (Edit → PNR), then issue the tickets.
          </p>
        )}
        {noPassengers && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> This sale has no passengers. Add them on the Passengers tab first.
          </p>
        )}

        {sale.missingFlight && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {missingFlightText(sale.missingFlight)} Add it on the Flights tab first.
          </p>
        )}
        {!noPassengers && missing > 0 && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> The price covers {sale.expectedPassengers} passengers but {sale.passengers.length} {sale.passengers.length === 1 ? 'is' : 'are'} on the sale. Add the others on the Passengers tab first.
          </p>
        )}

        {!noPnr && (
          <p className="text-sm text-muted-foreground">
            PNR <span className="font-mono font-semibold text-foreground">{sale.pnr}</span>
          </p>
        )}

        <div className="space-y-3">
          {sale.passengers.map((p) => {
            const value = numbers[p.id] ?? '';
            const bad = value !== '' && !/^[0-9]{13}$/.test(clean(value));
            return (
              <Field key={p.id} label={`${p.fullName} (${PASSENGER_TYPE_LABEL[p.passengerType]})`} hint="13 digits, e.g. 0711234567890" error={bad ? 'Must be 13 digits' : undefined}>
                {(fid) => (
                  <Input
                    id={fid}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={17}
                    aria-invalid={bad}
                    className="font-mono"
                    value={value}
                    onChange={(e) => setNumbers((n) => ({ ...n, [p.id]: e.target.value }))}
                  />
                )}
              </Field>
            );
          })}
          <Field label="Issue date" error={issuedAt ? undefined : 'Enter the issue date'}>
            {(fid) => <DateTimePicker id={fid} value={issuedAt} onChange={setIssuedAt} disabled={(d) => d > endOfTodayEat()} invalid={!issuedAt} />}
          </Field>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={owed > 0 || noPnr || noPassengers || missing > 0 || !!sale.missingFlight || !issuedAt || invalid.length > 0 || issue.isPending} onClick={submit}>
            {issue.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Issue tickets
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({ title, description, confirmText, pending, onCancel, onConfirm }: { title: string; description: string; confirmText: string; pending: boolean; onCancel: () => void; onConfirm: (r: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Field label="Reason" hint={`${reason.length} / 500 · at least 3 characters`}>
          {(fid) => <Textarea id={fid} rows={3} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Back
          </Button>
          <Button variant="destructive" disabled={reason.trim().length < 3 || pending} onClick={() => onConfirm(reason.trim())}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />} {confirmText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditSaleDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const update = useUpdateSale(sale.id);
  const inFlight = useRef(false);
  // The copy the person started from: their changes are measured against it, so a retry after someone else's save
  // sends only what this person changed (never reverting the other person's fields to stale values).
  const opened = useRef(sale);
  const form = useForm<EditSaleValues>({ resolver: zodResolver(editSaleSchema) as unknown as Resolver<EditSaleValues>, defaultValues: fromSale(sale) });
  const discount = useWatch({ control: form.control, name: 'discount' });

  const submit = async (v: EditSaleValues) => {
    const changes = editSaleBody(opened.current, v);
    if (!changes) return onClose();
    // After a refused (stale) save the page reloads the sale, so a retry carries the newest version.
    const body = { ...changes, version: sale.version };
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await update.mutateAsync(body);
      toast.success('Sale updated');
      onClose();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(staleAware(e, 'Could not save the sale.'));
    } finally {
      inFlight.current = false;
    }
  };

  const text = (name: keyof EditSaleValues, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string, upper?: boolean) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...props} {...field} value={field.value ?? ''} onChange={(e) => field.onChange(upper ? e.target.value.toUpperCase() : e.target.value)} />
          </FormControl>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
  const money = { type: 'number', inputMode: 'decimal', min: 0, step: '0.01' } as const;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit {sale.reference}</DialogTitle>
          <DialogDescription>Only the fields you change are saved.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="edit-sale" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-2">
            {text('pnr', 'PNR', { maxLength: 8, placeholder: 'Airline booking code', className: 'font-mono uppercase' }, undefined, true)}
            <FormField
              control={form.control}
              name="paymentDueDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Payment due</FormLabel>
                  <DatePicker id="edit-paymentDueDate" value={field.value} onChange={field.onChange} placeholder="No due date" />
                  <FormMessage />
                </FormItem>
              )}
            />
            {text('serviceFee', `Service fee (${sale.currency})`, money, 'Locked once payments are recorded.')}
            {text('discount', `Discount (${sale.currency})`, money)}
            {Number(discount) > 0 && <div className="sm:col-span-2">{text('discountReason', 'Discount reason', { maxLength: 500 })}</div>}
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Notes</FormLabel>
                  <FormControl>
                    <Textarea rows={3} maxLength={5000} {...field} />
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
          <Button type="submit" form="edit-sale" disabled={update.isPending}>
            {update.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReassignDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const update = useUpdateSale(sale.id);
  const [to, setTo] = useState<string | undefined>(sale.salesAgentId ?? undefined);
  const run = async () => {
    try {
      await update.mutateAsync({ version: sale.version, salesAgentId: to });
      toast.success('Sale reassigned');
      onClose();
    } catch (e) {
      toast.error(staleAware(e, 'Could not reassign the sale.'));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reassign sale</DialogTitle>
          <DialogDescription>Sales agents and managers can own sales.</DialogDescription>
        </DialogHeader>
        <Field label="Sales agent">{(fid) => <StaffCombobox id={fid} roles={SALES_ROLES} value={to} onChange={setTo} allowClear={false} />}</Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!to || to === sale.salesAgentId || update.isPending} onClick={run}>
            {update.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Reassign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── flights ─────────────────────────

function FlightsTab({ sale, canUpdate }: { sale: SaleDetail; canUpdate: boolean }) {
  const [moving, setMoving] = useState(false);
  if (!sale.segments.length) return <EmptyState icon={<Plane className="size-6" />} title="No flights on this sale" />;
  const lacks = canUpdate ? sale.missingFlight : null;
  return (
    <>
      {lacks && (
        <p role="status" className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {missingFlightText(lacks)} Use Change flights to add it{['RESERVED', 'PAYMENT_PENDING', 'PAID'].includes(sale.ticketStatus) ? ' before the tickets can be issued' : ''}.
        </p>
      )}
      {canUpdate && (
        <div className="mb-4 flex justify-end">
          <Button variant="outline" onClick={() => setMoving(true)}>
            <Pencil className="size-4" /> Change flights
          </Button>
        </div>
      )}
      <FlightList segments={sale.segments} />
      <Reminders saleId={sale.id} />
      {moving && <RescheduleDialog sale={sale} onClose={() => setMoving(false)} />}
    </>
  );
}

function FlightList({ segments }: { segments: Segment[] }) {
  return (
    <ol aria-label="Flights" className="space-y-3">
      {[...segments]
        .sort((a, b) => a.sequence - b.sequence)
        .map((s) => (
          <li key={s.id} className="card-lift flex gap-3 rounded-lg border bg-card p-4">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-primary">{s.sequence}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">
                  {s.flightNo} · {s.airline}
                </span>
                <span className="text-sm text-muted-foreground">{s.travelClass}</span>
              </div>
              <div className="text-sm font-medium">
                {s.origin} → {s.destination}
              </div>
              <div className="text-sm text-muted-foreground">
                {formatDateTime(s.departAt)} – {formatDateTime(s.arriveAt)}
              </div>
            </div>
          </li>
        ))}
    </ol>
  );
}

// ───────────────────────── passengers ─────────────────────────

function PassengersTab({ sale, canUpdate }: { sale: SaleDetail; canUpdate: boolean }) {
  const [editing, setEditing] = useState<Passenger | 'new' | null>(null);
  const remove = useRemovePassenger();
  const confirm = useConfirm();
  const canRemove = canUpdate && sale.passengers.length > 1 && ['RESERVED', 'PAYMENT_PENDING', 'PAID'].includes(sale.ticketStatus);
  const removePassenger = async (p: Passenger) => {
    if (!(await confirm({ title: `Remove ${p.fullName}?`, description: 'They are taken off this sale. The price does not change.', confirmText: 'Remove', destructive: true }))) return;
    try {
      await remove.mutateAsync(p.id);
      toast.success('Passenger removed');
    } catch (e) {
      toast.error(errorText(e, 'Could not remove the passenger.'));
    }
  };
  const missing = ['RESERVED', 'PAYMENT_PENDING', 'PAID'].includes(sale.ticketStatus) ? missingPassengers(sale) : 0;
  return (
    <>
      {missing > 0 && (
        <p role="status" className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {sale.passengers.length} of {sale.expectedPassengers} passengers added. Add {missing} more before the tickets can be issued.
        </p>
      )}
      {canUpdate && (
        <div className="mb-4 flex justify-end">
          <Button variant="outline" onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Add passenger
          </Button>
        </div>
      )}
      {sale.passengers.length === 0 ? (
        <EmptyState icon={<Users className="size-6" />} title="No passengers yet" />
      ) : (
        <ul aria-label="Passengers" className="divide-y rounded-lg border">
          {sale.passengers.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="font-semibold">{p.fullName}</div>
                <div className="text-sm text-muted-foreground">
                  {PASSENGER_TYPE_LABEL[p.passengerType]}
                  {p.dateOfBirth ? ` · born ${formatCalendarDate(p.dateOfBirth)}` : ''}
                  {p.gender ? ` · ${GENDER_LABEL[p.gender]}` : ''}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span>
                    <span className="text-muted-foreground">Passport </span>
                    {p.hasPassport ? <span className="font-mono">{p.passportNumber ?? 'On file'}</span> : <span className="font-medium text-warning">Missing</span>}
                  </span>
                  <span>
                    <span className="text-muted-foreground">Ticket </span>
                    {p.ticketNumber ?? '—'}
                  </span>
                </div>
              </div>
              {canUpdate && (
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="icon" aria-label={`Edit ${p.fullName}`} onClick={() => setEditing(p)}>
                    <Pencil className="size-4" />
                  </Button>
                  {canRemove && (
                    <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Remove ${p.fullName}`} disabled={remove.isPending} onClick={() => removePassenger(p)}>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <PassengerDialog sale={sale} passenger={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const fromPassenger = (p: Passenger): PassengerValues => ({
  firstName: p.firstName,
  middleName: p.middleName ?? '',
  lastName: p.lastName,
  passengerType: p.passengerType,
  dateOfBirth: p.dateOfBirth?.slice(0, 10) ?? undefined,
  gender: p.gender ?? undefined,
  nationality: p.nationality ?? '',
  passportNumber: '',
  passportExpiryDate: p.passportExpiryDate?.slice(0, 10) ?? undefined,
});

function PassengerDialog({ sale, passenger, onClose }: { sale: SaleDetail; passenger: Passenger | null; onClose: () => void }) {
  const add = useAddPassenger(sale.id);
  const update = useUpdatePassenger();
  const confirm = useConfirm();
  const inFlight = useRef(false);
  const form = useForm<PassengerValues>({ resolver: zodResolver(passengerFormSchema(!!passenger?.hasPassport)) as unknown as Resolver<PassengerValues>, defaultValues: passenger ? fromPassenger(passenger) : EMPTY_PASSENGER });
  const pending = add.isPending || update.isPending;
  const [refused, setRefused] = useState<string>();

  const save = async (v: PassengerValues, confirmDuplicate = false): Promise<void> => {
    setRefused(undefined);
    const body = { ...toPassengerPayload(v, !!passenger), ...(confirmDuplicate ? { confirmDuplicate: true } : {}) };
    try {
      if (passenger) await update.mutateAsync({ id: passenger.id, version: passenger.version, ...body });
      else await add.mutateAsync(body);
      toast.success(passenger ? 'Passenger updated' : 'Passenger added');
      onClose();
    } catch (e) {
      const dup = !confirmDuplicate ? duplicatePassenger(e) : null;
      if (dup?.canConfirm) {
        const yes = await confirm({ title: 'Possible duplicate passenger', description: `${dup.message} Is this a different person?`, confirmText: 'Yes, a different person' });
        if (yes) return save(v, true);
        return;
      }
      if (dup) {
        // The API does not allow confirming these as a different person (same passport, or same name and birth date).
        if (dup.reason === 'passport') form.setError('passportNumber', { type: 'server', message: dup.message }, { shouldFocus: true });
        else setRefused(dup.message);
        return;
      }
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not save the passenger.'));
    }
  };
  const submit = async (v: PassengerValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await save(v);
    } finally {
      inFlight.current = false;
    }
  };

  const text = (name: keyof PassengerValues, label: ReactNode, props: React.ComponentProps<typeof Input> = {}, hint?: string, upper?: boolean) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...props} {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(upper ? e.target.value.toUpperCase() : e.target.value)} />
          </FormControl>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
  const Req = <span className="text-destructive">*</span>;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{passenger ? `Edit ${passenger.fullName}` : 'Add passenger'}</DialogTitle>
          <DialogDescription>Names exactly as in the passport.</DialogDescription>
        </DialogHeader>
        {refused && (
          <div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {refused}
          </div>
        )}
        <Form {...form}>
          <form id="passenger" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-3">
            {text('firstName', <>First name {Req}</>, { maxLength: 100 })}
            {text('middleName', 'Middle name', { maxLength: 100 })}
            {text('lastName', <>Last name {Req}</>, { maxLength: 100 })}
            <FormField
              control={form.control}
              name="passengerType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Type {Req}</FormLabel>
                  <Select value={field.value} onValueChange={(v) => field.onChange(v as PassengerType)}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {(Object.keys(PASSENGER_TYPE_LABEL) as PassengerType[]).map((t) => (
                        <SelectItem key={t} value={t}>
                          {PASSENGER_TYPE_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="dateOfBirth"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Date of birth</FormLabel>
                  <DatePicker id="pax-dob" value={field.value} onChange={field.onChange} disabled={(d) => d > endOfTodayEat()} yearRange={[1920, new Date().getFullYear()]} />
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="gender"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Gender</FormLabel>
                  <Select value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? undefined : (v as Gender))}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NONE}>Not specified</SelectItem>
                      {(Object.keys(GENDER_LABEL) as Gender[]).map((g) => (
                        <SelectItem key={g} value={g}>
                          {GENDER_LABEL[g]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            {text('nationality', 'Nationality', { maxLength: 3, placeholder: 'ETH', className: 'font-mono uppercase' }, undefined, true)}
            {text(
              'passportNumber',
              <>Passport number {!passenger?.hasPassport && Req}</>,
              { maxLength: 20, placeholder: passenger?.hasPassport ? (passenger.passportNumber ?? '••••••') : undefined, className: 'font-mono uppercase' },
              passenger?.hasPassport ? 'Leave empty to keep the stored number.' : undefined,
              true,
            )}
            <FormField
              control={form.control}
              name="passportExpiryDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Passport expiry {Req}</FormLabel>
                  <DatePicker id="pax-expiry" value={field.value} onChange={field.onChange} yearRange={[new Date().getFullYear() - 10, new Date().getFullYear() + 15]} />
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
          <Button type="submit" form="passenger" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── payments ─────────────────────────

function PaymentsTab({ sale, payments, available, loading, error, onRetry }: { sale: SaleDetail; payments?: Payment[]; available?: string; loading: boolean; error?: unknown; onRetry: () => void }) {
  const { user } = useAuth();
  const canRecord = can(user?.role, 'PAYMENTS', 'CREATE') && !isSaleClosed(sale.ticketStatus);
  const canManage = can(user?.role, 'PAYMENTS', 'UPDATE');
  const setStatus = usePaymentStatus();
  const [recording, setRecording] = useState(false);
  const [refunding, setRefunding] = useState<Payment | null>(null);
  const [rejecting, setRejecting] = useState<{ p: Payment; to: 'FAILED' | 'CANCELLED' } | null>(null);
  const [deciding, setDeciding] = useState<string>();
  const [confirming, setConfirming] = useState<Payment | null>(null);
  const [viewing, setViewing] = useState<Payment | null>(null);
  const files = useAttachments('sales', sale.id);
  const hasReceipt = (p: Payment) => files.data?.data.some((f) => f.ownerType === 'payment' && f.ownerId === p.id);

  const decide = async (p: Payment, to: 'CONFIRMED' | 'FAILED' | 'CANCELLED', reason?: string) => {
    setDeciding(p.id);
    try {
      await setStatus.mutateAsync({ id: p.id, status: to, reason });
      toast.success(to === 'CONFIRMED' ? `${p.paymentReference} confirmed` : `${p.paymentReference} marked ${PAYMENT_STATUS[to].label.toLowerCase()}`);
      setRejecting(null);
      setConfirming(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not update the payment.'));
    } finally {
      setDeciding(undefined);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{canManage ? 'Payments count towards the balance once you confirm them.' : 'Recorded payments count once finance confirms them.'}</p>
        {canRecord && (
          <Button onClick={() => setRecording(true)}>
            <CreditCard className="size-4" /> Record payment
          </Button>
        )}
      </div>
      {loading ? (
        <div aria-busy className="space-y-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : error ? (
        <ErrorState title="Could not load the payments" error={error} onRetry={onRetry} />
      ) : !payments?.length ? (
        <EmptyState icon={<Wallet className="size-6" />} title="No payments yet" />
      ) : (
        <ul aria-label="Payments" className="divide-y rounded-lg border">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{p.paymentReference}</span>
                  {p.isRefund && <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass('magenta'))}>Refund</span>}
                  <StatusBadge value={p.status} table={PAYMENT_STATUS} />
                </div>
                <div className="text-sm text-muted-foreground">
                  {formatDateTime(p.paidAt)} · {PAYMENT_METHOD_LABEL[p.method] ?? p.method}
                  {p.channel ? ` · ${p.channel}` : ''}
                  {p.transactionReference ? ` · ${p.transactionReference}` : ''}
                </div>
                <div className="text-xs text-muted-foreground">{p.confirmedBy ? `by ${p.confirmedBy.name}` : p.receivedBy ? `recorded by ${p.receivedBy.name}` : ''}</div>
                {p.reason && <div className="text-xs text-muted-foreground">Reason: {p.reason}</div>}
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                <span className={cn('text-base font-semibold tabular-nums', p.isRefund && 'text-pink-700')}>
                  {p.isRefund ? '− ' : ''}
                  {formatMoney(Math.abs(Number(p.amount)), p.currency)}
                </span>
                {hasReceipt(p) ? (
                  <Button size="sm" variant="outline" onClick={() => setViewing(p)}>
                    <Eye className="size-4" /> View receipt
                  </Button>
                ) : !files.data ? null : canAddReceipt(user, p) ? (
                  <UploadButton owner="payments" id={p.id} label="Add receipt" size="sm" />
                ) : (
                  <span className="text-xs text-muted-foreground">No receipt</span>
                )}
                {canManage && p.status === 'PENDING' && (
                  <span className="inline-flex gap-1">
                    <Button size="sm" disabled={!!deciding} onClick={() => setConfirming(p)}>
                      {deciding === p.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" />} Confirm
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" aria-label={`More actions for ${p.paymentReference}`} disabled={!!deciding}>
                          <ChevronDown className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-64">
                        <DropdownMenuItem onSelect={() => setRejecting({ p, to: 'FAILED' })}>
                          <X className="size-4" /> Mark as failed (money not received)
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => setRejecting({ p, to: 'CANCELLED' })}>
                          <Ban className="size-4" /> Cancel (recorded by mistake)
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                )}
                {canManage && p.status === 'CONFIRMED' && !p.isRefund && (
                  <Button size="sm" variant="outline" onClick={() => setRefunding(p)}>
                    <Undo2 className="size-4" /> Refund
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {recording && <RecordPaymentDialog sale={sale} available={available} onClose={() => setRecording(false)} />}
      {viewing && <ReceiptDialog paymentId={viewing.id} title={`Receipt of ${viewing.paymentReference}`} details={<PaymentFacts p={viewing} />} canAdd={viewing.status === 'PENDING' && canAddReceipt(user, viewing)} onClose={() => setViewing(null)} />}
      {confirming && (
        <ReceiptDialog
          paymentId={confirming.id}
          title={`Confirm ${confirming.paymentReference}`}
          details={<PaymentFacts p={confirming} />}
          onClose={() => setConfirming(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button disabled={!!deciding} onClick={() => decide(confirming, 'CONFIRMED')}>
                {deciding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" />} Confirm payment
              </Button>
            </>
          }
        />
      )}
      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} />}
      {rejecting && (
        <ReasonDialog
          title={`${rejecting.to === 'FAILED' ? 'Mark as failed' : 'Cancel'}: ${rejecting.p.paymentReference}`}
          description={rejecting.to === 'FAILED' ? 'The money was not received. The reason is kept with the payment.' : 'The payment was recorded by mistake. The reason is kept with the payment.'}
          confirmText={rejecting.to === 'FAILED' ? 'Mark failed' : 'Cancel payment'}
          pending={setStatus.isPending}
          onCancel={() => setRejecting(null)}
          onConfirm={(r) => decide(rejecting.p, rejecting.to, r)}
        />
      )}
    </>
  );
}

/** What the receipt has to match. */
function PaymentFacts({ p }: { p: Payment }) {
  const facts: [string, ReactNode][] = [
    ['Amount', formatMoney(Math.abs(Number(p.amount)), p.currency)],
    ['Method', [PAYMENT_METHOD_LABEL[p.method] ?? p.method, p.channel].filter(Boolean).join(' · ')],
    ['Transaction reference', p.transactionReference ?? '—'],
    ['Paid at', formatDateTime(p.paidAt)],
    ['Recorded by', p.receivedBy?.name ?? '—'],
    ...(p.note ? ([['Note', p.note]] as [string, ReactNode][]) : []),
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/40 p-3 text-sm sm:grid-cols-3">
      {facts.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function MethodSelect({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
      <FormControl>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
      </FormControl>
      <SelectContent>
        {PAYMENT_METHODS.map((m) => (
          <SelectItem key={m} value={m}>
            {PAYMENT_METHOD_LABEL[m]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RecordPaymentDialog({ sale, available, onClose }: { sale: SaleDetail; available?: string; onClose: () => void }) {
  const record = useRecordPayment(sale.id);
  const qc = useQueryClient();
  const [receipt, setReceipt] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const form = useForm<PaymentValues>({ resolver: zodResolver(paymentSchema), defaultValues: { amount: '', method: 'MOBILE_MONEY', channel: '', transactionReference: '', note: '' } });
  const extra = overpaidBy(useWatch({ control: form.control, name: 'amount' }), available);
  const submit = async (v: PaymentValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const { payment } = await record.mutateAsync({
        amount: Number(v.amount),
        method: v.method,
        currency: sale.currency,
        channel: v.channel.trim() || undefined,
        transactionReference: v.transactionReference.trim() || undefined,
        paidAt: v.paidAt || undefined,
        note: v.note.trim() || undefined,
      });
      let stored = true;
      if (receipt) {
        // The payment is saved by now: a failed upload must not look like a failed payment, or it would be recorded twice.
        try {
          await uploadFile('payments', payment.id, receipt);
        } catch (e) {
          stored = false;
          toast.error(`${payment.paymentReference} is recorded, but its receipt was not saved: ${errorText(e, 'the upload failed')} Use "Add receipt" on the payment.`, { duration: 15_000 });
        }
        for (const k of ['attachments', 'reports']) void qc.invalidateQueries({ queryKey: [k] });
      }
      if (stored) toast.success(`Payment recorded${receipt ? ' with its receipt' : ''}. It counts once finance confirms it.`);
      onClose();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not record the payment.'));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record payment for {sale.reference}</DialogTitle>
          <DialogDescription>It counts towards the balance once finance confirms it.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="record-payment" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount ({sale.currency})</FormLabel>
                  <FormControl>
                    <Input type="number" inputMode="decimal" min={0.01} step="0.01" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="method"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Method</FormLabel>
                  <MethodSelect value={field.value} onChange={field.onChange} />
                </FormItem>
              )}
            />
            {(['channel', 'transactionReference'] as const).map((k) => (
              <FormField
                key={k}
                control={form.control}
                name={k}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{k === 'channel' ? 'Channel' : 'Transaction reference'}</FormLabel>
                    <FormControl>
                      <Input maxLength={100} placeholder={k === 'channel' ? 'Telebirr, CBE, …' : undefined} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <FormField
              control={form.control}
              name="paidAt"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Paid at</FormLabel>
                  <DateTimePicker id="paidAt" value={field.value} onChange={field.onChange} disabled={(d) => d > endOfTodayEat()} placeholder="Now" />
                  <FormDescription>Leave empty for now. Addis Ababa time (EAT).</FormDescription>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Note</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={2000} {...field} />
                  </FormControl>
                </FormItem>
              )}
            />
            <div className="grid gap-2 sm:col-span-2">
              <label htmlFor="payment-receipt" className="text-sm font-medium">
                Customer receipt (optional)
              </label>
              <Input
                id="payment-receipt"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                aria-describedby="payment-receipt-hint"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  const problem = f && fileProblem(f);
                  if (problem) {
                    toast.error(problem);
                    e.target.value = '';
                  }
                  setReceipt(problem ? null : f);
                }}
              />
              <p id="payment-receipt-hint" className="text-sm text-muted-foreground">
                Bank slip or screenshot. PDF, JPG or PNG, up to 10 MB. Finance checks it before confirming.
              </p>
            </div>
          </form>
        </Form>
        {extra > 0 && (
          <p role="status" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> This is {formatMoney(extra, sale.currency)} more than is still to be paid. The sale will show as Overpaid once it is confirmed.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="record-payment" disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />} Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const refund = useRefund();
  const inFlight = useRef(false);
  const form = useForm<RefundValues>({
    resolver: zodResolver(refundSchema(Number(payment.amount))),
    defaultValues: { amount: String(Number(payment.amount)), reason: '', method: payment.method, transactionReference: '' },
  });
  const submit = async (v: RefundValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await refund.mutateAsync({ id: payment.id, amount: Number(v.amount), reason: v.reason.trim(), method: v.method, transactionReference: v.transactionReference.trim() || undefined });
      toast.success('Refund recorded');
      onClose();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not record the refund.'));
    } finally {
      inFlight.current = false;
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Refund {payment.paymentReference}</DialogTitle>
          <DialogDescription>
            Original payment: {formatMoney(payment.amount, payment.currency)} by {PAYMENT_METHOD_LABEL[payment.method]}.
          </DialogDescription>
        </DialogHeader>
        <div role="note" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> A refund reduces what the customer has paid and cannot be undone.
        </div>
        <Form {...form}>
          <form id="refund" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount ({payment.currency})</FormLabel>
                  <FormControl>
                    <Input type="number" inputMode="decimal" min={0.01} max={Number(payment.amount)} step="0.01" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="method"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Paid back by</FormLabel>
                  <MethodSelect value={field.value} onChange={field.onChange} />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Reason</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={500} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="transactionReference"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Transaction reference</FormLabel>
                  <FormControl>
                    <Input maxLength={100} {...field} />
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
          <Button type="submit" form="refund" variant="destructive" disabled={refund.isPending}>
            {refund.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Record refund
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
