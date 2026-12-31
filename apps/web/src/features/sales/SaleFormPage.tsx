import { useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Info, Plus, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { DatePicker, DateTimePicker } from '@/components/app/DatePickers';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { AIRLINE_LIST } from '@/components/app/AirlineNames';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatMoney, isoToEatParts } from '@/lib/format';
import { SALES_ROLES } from '@/lib/permissions';
import CustomerPicker from '../customers/CustomerPicker';
import { StaffCombobox, useStaff } from '../shared/records';
import { useCreateSale } from './api';
import { useDefaultCurrency } from '../shared/currencies';
import { EMPTY_SALE, EMPTY_SEGMENT, salePreview, saleSchema, toCreateSalePayload, type SaleFormValues } from './saleForm';

const Req = () => <span className="text-destructive">*</span>;
const todayEat = () => isoToEatParts(new Date().toISOString()).date;
const MAX_FLIGHTS = 16;

export default function SaleFormPage() {
  const navigate = useNavigate();
  const create = useCreateSale();
  const { allowed: canPickStaff } = useStaff([]);
  const [generalError, setGeneralError] = useState<string>();
  const inFlight = useRef(false);
  const schema = useMemo(() => saleSchema({ today: todayEat() }), []);
  const form = useForm<SaleFormValues>({ resolver: zodResolver(schema) as unknown as Resolver<SaleFormValues>, defaultValues: { ...EMPTY_SALE, saleDate: todayEat() } });
  useDefaultCurrency(form, 'currency');
  const segments = useFieldArray({ control: form.control, name: 'segments' });
  const [subtotal, serviceFee, discount, taxRate, currency] = useWatch({ control: form.control, name: ['subtotal', 'serviceFee', 'discount', 'taxRate', 'currency'] });
  const preview = salePreview({ subtotal, serviceFee, discount, taxRate });

  const submit = async (v: SaleFormValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setGeneralError(undefined);
    try {
      const sale = await create.mutateAsync(toCreateSalePayload(v));
      toast.success(`Sale ${sale.reference} created`);
      navigate(`/sales/${sale.id}`);
    } catch (e) {
      if (!applyApiErrors(form, e)) setGeneralError(errorText(e, 'Could not create the sale.'));
    } finally {
      inFlight.current = false;
    }
  };

  const text = (name: Parameters<typeof form.register>[0], label: React.ReactNode, props: React.ComponentProps<typeof Input> = {}, opts: { upper?: boolean; className?: string; hint?: string } = {}) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className={opts.className}>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...props} {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(opts.upper ? e.target.value.toUpperCase() : e.target.value)} />
          </FormControl>
          {opts.hint && <FormDescription>{opts.hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
  const money = { type: 'number', inputMode: 'decimal', min: 0, step: '0.01' } as const;
  const segmentsError = form.formState.errors.segments?.root?.message ?? form.formState.errors.segments?.message;

  return (
    <>
      <PageHeader title="New sale" subtitle="A booking that did not start as an inquiry." crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales', to: '/sales' }, { label: 'New' }]} />
      <div role="note" className="mb-4 flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        Most sales are created from an inquiry with “Convert to sale”, which copies the flights and price for you.
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
          {generalError && (
            <div role="alert" className="mb-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {generalError}
            </div>
          )}

          <FormSection title="Customer" description="Who the booking is for and who owns it.">
            <FormField
              control={form.control}
              name="customerId"
              render={({ field, fieldState }) => (
                <FormItem className={canPickStaff ? undefined : 'lg:col-span-2'}>
                  <FormLabel>
                    Customer <Req />
                  </FormLabel>
                  <CustomerPicker id="customerId" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} />
                  <FormMessage />
                </FormItem>
              )}
            />
            {canPickStaff && (
              <FormField
                control={form.control}
                name="salesAgentId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Sales agent</FormLabel>
                    <StaffCombobox id="salesAgentId" roles={SALES_ROLES} value={field.value} onChange={field.onChange} placeholder="Me" />
                    <FormDescription>Leave empty to own it yourself.</FormDescription>
                  </FormItem>
                )}
              />
            )}
          </FormSection>

          <FormSection title="Flights" description="In travel order. Times are Addis Ababa time (EAT)." columns={1}>
            <div className="space-y-4">
              {segments.fields.map((f, i) => (
                <fieldset key={f.id} aria-label={`Flight ${i + 1}`} className="rounded-lg border bg-surface-muted/60 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span aria-hidden className="text-sm font-semibold text-navy">Flight {i + 1}</span>
                    {segments.fields.length > 1 && (
                      <Button type="button" variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Remove flight ${i + 1}`} onClick={() => segments.remove(i)}>
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1.5fr]">
                    {text(`segments.${i}.airline`, <>Airline <Req /></>, { list: AIRLINE_LIST, maxLength: 100 }, { className: 'sm:col-span-2 lg:col-span-1' })}
                    {text(`segments.${i}.flightNo`, <>Flight no. <Req /></>, { maxLength: 8, placeholder: 'ET 600' }, { upper: true })}
                    {text(`segments.${i}.origin`, <>From <Req /></>, { maxLength: 3, placeholder: 'ADD', className: 'font-mono uppercase' }, { upper: true })}
                    {text(`segments.${i}.destination`, <>To <Req /></>, { maxLength: 3, placeholder: 'DXB', className: 'font-mono uppercase' }, { upper: true })}
                    {text(`segments.${i}.travelClass`, <>Class <Req /></>, { maxLength: 50 })}
                  </div>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    {(['departAt', 'arriveAt'] as const).map((k) => (
                      <FormField
                        key={k}
                        control={form.control}
                        name={`segments.${i}.${k}`}
                        render={({ field, fieldState }) => (
                          <FormItem>
                            <FormLabel>
                              {k === 'departAt' ? 'Departs (EAT)' : 'Arrives (EAT)'} <Req />
                            </FormLabel>
                            <DateTimePicker id={`segments-${i}-${k}`} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} />
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ))}
                  </div>
                </fieldset>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" disabled={segments.fields.length >= MAX_FLIGHTS} onClick={() => segments.append({ ...EMPTY_SEGMENT })}>
                  <Plus className="size-4" /> Add flight
                </Button>
                {segmentsError && <p className="text-sm text-destructive">{segmentsError}</p>}
              </div>
            </div>
          </FormSection>

          <FormSection title="Price" description="The amount due is calculated by the system." columns={3}>
            {text('subtotal', <>Fares total <Req /></>, money)}
            {text('serviceFee', 'Service fee', money)}
            {text('currency', <>Currency <Req /></>, { maxLength: 3, className: 'font-mono uppercase' }, { upper: true })}
            {text('discount', 'Discount', money)}
            {text('taxRate', 'Tax %', { ...money, max: 100 })}
            <div className="rounded-lg bg-surface-muted p-3">
              <div className="text-xs text-muted-foreground">Amount due (preview)</div>
              <div className="text-lg font-semibold tabular-nums">{formatMoney(preview, (currency ?? '').toUpperCase() || undefined)}</div>
            </div>
            {Number(discount) > 0 && text('discountReason', <>Discount reason <Req /></>, { maxLength: 500 }, { className: 'sm:col-span-3' })}
          </FormSection>

          <FormSection title="Booking details" description="Dates, the airline booking code and notes." columns={3}>
            <FormField
              control={form.control}
              name="saleDate"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>Sale date</FormLabel>
                  <DatePicker id="saleDate" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={(d) => d > new Date(`${todayEat()}T23:59:59`)} />
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="paymentDueDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Payment due</FormLabel>
                  <DatePicker id="paymentDueDate" value={field.value} onChange={field.onChange} placeholder="No due date" />
                  <FormMessage />
                </FormItem>
              )}
            />
            {text('pnr', 'PNR', { maxLength: 8, placeholder: 'Airline booking code', className: 'font-mono uppercase' }, { upper: true })}
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem className="sm:col-span-3">
                  <FormLabel>Notes</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={5000} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormActions>
            <Button asChild type="button" variant="outline">
              <Link to="/sales">Cancel</Link>
            </Button>
            <SubmitButton pending={form.formState.isSubmitting || create.isPending}>Create sale</SubmitButton>
          </FormActions>
        </form>
      </Form>
    </>
  );
}
