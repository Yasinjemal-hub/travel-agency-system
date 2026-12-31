import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { DatePicker, DateTimePicker } from '@/components/app/DatePickers';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { AIRLINE_LIST } from '@/components/app/AirlineNames';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { isoToEatParts } from '@/lib/format';
import { SALES_ROLES } from '@/lib/permissions';
import { CHANNEL_LABEL, INQUIRY_CHANNELS } from '@/lib/workflow';
import CustomerPicker from '../customers/CustomerPicker';
import TripLegs from './TripLegs';
import AirportPicker from '../shared/AirportPicker';
import { StaffCombobox, useStaff } from '../shared/records';
import { TRAVEL_CLASS_LABEL, TRIP_TYPE_LABEL, useCreateInquiry, useInquiry, useUpdateInquiry, type TravelClass, type TripType } from './api';
import { useDefaultCurrency } from '../shared/currencies';
import { EMPTY_INQUIRY, fromInquiry, inquirySchema, startLegs, toInquiryPayload, type InquiryFormValues } from './inquiryForm';

const Req = () => <span className="text-destructive">*</span>;
/** Today's calendar day in Addis Ababa (the agency's business day). */
const todayEat = () => isoToEatParts(new Date().toISOString()).date;
const dayToDate = (d: string) => new Date(`${d}T00:00:00`);

export default function InquiryFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const existing = useInquiry(id);
  const create = useCreateInquiry();
  const update = useUpdateInquiry(id ?? '');
  const { allowed: canPickStaff } = useStaff([]);
  const isSalesRole = user?.role === 'SALES_AGENT' || user?.role === 'MANAGER';
  const [generalError, setGeneralError] = useState<string>();
  const inFlight = useRef(false);

  const schema = useMemo(() => inquirySchema({ creating: !editing, today: todayEat() }), [editing]);
  const form = useForm<InquiryFormValues>({ resolver: zodResolver(schema) as unknown as Resolver<InquiryFormValues>, defaultValues: EMPTY_INQUIRY });
  useDefaultCurrency(form, 'budgetCurrency', !editing);
  const tripType = useWatch({ control: form.control, name: 'tripType' });
  const travelDate = useWatch({ control: form.control, name: 'travelDate' });

  const [initialised, setInitialised] = useState(false);
  useEffect(() => {
    if (existing.data && !initialised) {
      form.reset(fromInquiry(existing.data));
      setInitialised(true);
    }
  }, [existing.data, initialised, form]);

  if (editing && existing.isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  if (editing && existing.isError) {
    const notFound = [403, 404].includes((existing.error as ApiError).status);
    return (
      <div className="rounded-xl border bg-card shadow-card">
        <ErrorState title={notFound ? 'Inquiry not available' : 'Could not load this inquiry'} error={existing.error} onRetry={notFound ? undefined : () => existing.refetch()} />
      </div>
    );
  }

  const onSubmit = async (v: InquiryFormValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setGeneralError(undefined);
    const body = toInquiryPayload(v, editing);
    try {
      if (editing) {
        await update.mutateAsync(body);
        toast.success('Inquiry updated');
        navigate(`/inquiries/${id}`);
      } else {
        const assignedTo = canPickStaff ? v.assignedTo : v.assignToMe && isSalesRole ? user?.id : undefined;
        const created = await create.mutateAsync({ ...body, customerId: v.customerId, assignedTo });
        toast.success(`Inquiry ${created.reference} recorded`);
        navigate(`/inquiries/${created.id}`);
      }
    } catch (e) {
      if (!applyApiErrors(form, e)) setGeneralError(errorText(e, 'Could not save the inquiry.'));
    } finally {
      inFlight.current = false;
    }
  };

  const ref = existing.data?.reference;
  const pending = form.formState.isSubmitting || create.isPending || update.isPending;

  return (
    <>
      <PageHeader
        title={editing ? `Edit ${ref ?? 'inquiry'}` : 'New inquiry'}
        subtitle={editing ? existing.data?.customer.fullName : 'Record a customer’s travel request.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries', to: '/inquiries' }, ...(editing && ref ? [{ label: ref, to: `/inquiries/${id}` }] : []), { label: editing ? 'Edit' : 'New' }]}
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
          {generalError && (
            <div role="alert" className="mb-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {generalError}
            </div>
          )}

          <FormSection title="Trip" description="Where and when the customer wants to travel.">
            {!editing && (
              <FormField
                control={form.control}
                name="customerId"
                render={({ field, fieldState }) => (
                  <FormItem className="lg:col-span-2">
                    <FormLabel>
                      Customer <Req />
                    </FormLabel>
                    <CustomerPicker id="customerId" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} />
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={form.control}
              name="tripType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Trip type</FormLabel>
                  <Select value={field.value} onValueChange={(v) => {
                      const now = form.getValues();
                      if (v === 'MULTI_CITY' && !now.legs.length) form.setValue('legs', startLegs({ ...now, legs: null }));
                      field.onChange(v as TripType);
                    }}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {(Object.keys(TRIP_TYPE_LABEL) as TripType[]).map((t) => (
                        <SelectItem key={t} value={t}>
                          {TRIP_TYPE_LABEL[t]}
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
              name="travelClass"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Class</FormLabel>
                  <Select value={field.value} onValueChange={(v) => field.onChange(v as TravelClass)}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Any class" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {(Object.keys(TRAVEL_CLASS_LABEL) as TravelClass[]).map((t) => (
                        <SelectItem key={t} value={t}>
                          {TRAVEL_CLASS_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            {tripType === 'MULTI_CITY' && <TripLegs form={form} earliest={editing ? undefined : todayEat()} />}
            {tripType !== 'MULTI_CITY' && (['origin', 'destination'] as const).map((name) => (
              <FormField
                key={name}
                control={form.control}
                name={name}
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel htmlFor={name}>
                      {name === 'origin' ? 'From' : 'To'} <Req />
                    </FormLabel>
                    <AirportPicker id={name} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} placeholder={name === 'origin' ? 'Departure airport or city' : 'Destination airport or city'} />
                    <FormDescription>Search by airport code or city, e.g. ADD or Addis</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            {tripType !== 'MULTI_CITY' && <FormField
              control={form.control}
              name="travelDate"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>
                    Departure date <Req />
                  </FormLabel>
                  <DatePicker id="travelDate" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={editing ? undefined : (d) => d < dayToDate(todayEat())} placeholder="Select departure" />
                  <FormMessage />
                </FormItem>
              )}
            />}
            {tripType === 'RETURN' && (
              <FormField
                control={form.control}
                name="returnDate"
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel>
                      Return date <Req />
                    </FormLabel>
                    <DatePicker id="returnDate" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={travelDate ? (d) => d < dayToDate(travelDate) : undefined} placeholder="Select return" />
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
          </FormSection>

          <FormSection title="Travellers" description="Fares are priced per traveller type." columns={3}>
            {(
              [
                ['adults', 'Adults', 1],
                ['children', 'Children', 0],
                ['infants', 'Infants', 0],
              ] as const
            ).map(([name, label, min]) => (
              <FormField
                key={name}
                control={form.control}
                name={name}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {label} {min > 0 && <Req />}
                    </FormLabel>
                    <FormControl>
                      <Input type="number" inputMode="numeric" min={min} max={99} step={1} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
          </FormSection>

          <FormSection title="Preferences" description="Optional details that help you find the right fare.">
            <FormField
              control={form.control}
              name="preferredAirline"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Preferred airline</FormLabel>
                  <FormControl>
                    <Input list={AIRLINE_LIST} maxLength={100} placeholder="Any" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="channel"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Received via</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {INQUIRY_CHANNELS.map((c) => (
                        <SelectItem key={c} value={c}>
                          {CHANNEL_LABEL[c]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-[1fr_7rem] gap-3">
              <FormField
                control={form.control}
                name="budget"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Budget</FormLabel>
                    <FormControl>
                      <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Optional" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="budgetCurrency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Currency</FormLabel>
                    <FormControl>
                      <Input maxLength={3} className="font-mono uppercase" {...field} onChange={(e) => field.onChange(e.target.value.toUpperCase())} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="nextFollowUpAt"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Next follow-up</FormLabel>
                  <DateTimePicker id="nextFollowUpAt" value={field.value} onChange={field.onChange} placeholder="No follow-up planned" />
                  <FormDescription>Time is Addis Ababa time (EAT).</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            {!editing && canPickStaff && (
              <FormField
                control={form.control}
                name="assignedTo"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Assign to</FormLabel>
                    <StaffCombobox id="assignedTo" roles={SALES_ROLES} value={field.value} onChange={field.onChange} placeholder="Leave unassigned" />
                    <FormDescription>Sales agents and managers can own inquiries.</FormDescription>
                  </FormItem>
                )}
              />
            )}
            {!editing && !canPickStaff && isSalesRole && (
              <FormField
                control={form.control}
                name="assignToMe"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center gap-2 self-end pb-2">
                    <FormControl>
                      <Checkbox checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
                    </FormControl>
                    <FormLabel className="font-normal">Assign to me</FormLabel>
                  </FormItem>
                )}
              />
            )}
          </FormSection>

          <FormSection title="Notes" description="What the customer told you." columns={1}>
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Notes</FormLabel>
                  <FormControl>
                    <Textarea rows={3} maxLength={5000} placeholder="Seat preferences, flexibility, anything the customer mentioned" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormActions>
            <Button asChild type="button" variant="outline">
              <Link to={editing ? `/inquiries/${id}` : '/inquiries'}>Cancel</Link>
            </Button>
            <SubmitButton pending={pending}>{editing ? 'Save changes' : 'Record inquiry'}</SubmitButton>
          </FormActions>
        </form>
      </Form>
    </>
  );
}
