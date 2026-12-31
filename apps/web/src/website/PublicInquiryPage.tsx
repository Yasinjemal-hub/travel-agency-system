import { useMemo, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, Copy } from 'lucide-react';
import { useForm, useWatch, type Resolver, type UseFormReturn } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AIRLINE_LIST, AirlineNames } from '@/components/app/AirlineNames';
import { DatePicker } from '@/components/app/DatePickers';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { PhoneInput } from '@/components/app/PhoneInput';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TRAVEL_CLASS_LABEL, TRIP_TYPE_LABEL, type TripType } from '@/features/inquiries/api';
import { startLegs, type InquiryFormValues } from '@/features/inquiries/inquiryForm';
import TripLegs from '@/features/inquiries/TripLegs';
import AirportPicker from '@/features/shared/AirportPicker';
import { apiFetch } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatDate, isoToEatParts } from '@/lib/format';
import { EMPTY_PUBLIC_INQUIRY, privateLink, publicInquirySchema, STATUS_PATH, toPublicPayload, type CreatedInquiry, type PublicInquiryValues } from './publicInquiry';
import PublicPage, { useAgency } from './PublicPage';

const Req = () => <span className="text-destructive">*</span>;
const dayToDate = (d: string) => new Date(`${d}T00:00:00`);

/** CR-001, WEB-01: ask for a price without an account. */
export default function PublicInquiryPage() {
  const agency = useAgency();
  const [created, setCreated] = useState<CreatedInquiry>();
  if (created) return <Sent created={created} />;
  if (agency.data && !agency.data.inquiriesOpen) {
    return (
      <PublicPage title="Online requests are closed" subtitle={agency.data.phone ? `Please call us on ${agency.data.phone}. We are happy to help.` : 'Please contact the agency. We are happy to help.'}>
        {null}
      </PublicPage>
    );
  }
  return (
    <PublicPage title="Ask for a flight price" subtitle="Tell us about your trip. We check seats and prices with the airlines and send you the options. You don't need an account.">
      <RequestForm onCreated={setCreated} />
    </PublicPage>
  );
}

function RequestForm({ onCreated }: { onCreated: (c: CreatedInquiry) => void }) {
  const today = isoToEatParts(new Date().toISOString()).date;
  const schema = useMemo(() => publicInquirySchema(today), [today]);
  const form = useForm<PublicInquiryValues>({ resolver: zodResolver(schema) as unknown as Resolver<PublicInquiryValues>, defaultValues: EMPTY_PUBLIC_INQUIRY });
  const tripType = useWatch({ control: form.control, name: 'tripType' });
  const travelDate = useWatch({ control: form.control, name: 'travelDate' });
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  const onSubmit = async (v: PublicInquiryValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(undefined);
    try {
      onCreated(await apiFetch<CreatedInquiry>('/public/inquiries', { method: 'POST', body: toPublicPayload(v) }));
      window.scrollTo(0, 0);
    } catch (e) {
      if (!applyApiErrors(form, e)) setError(errorText(e, 'Could not send your request. Please try again.'));
    } finally {
      inFlight.current = false;
    }
  };

  // On a phone the wrong field can be far above the button: say so, and go there.
  const onInvalid = () => {
    setError('Please check the fields marked in red.');
    setTimeout(() => document.querySelector('form [aria-invalid="true"]')?.scrollIntoView({ block: 'center' }));
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
        <FormSection title="Your details" description="So that we can send you the options.">
          <FormField
            control={form.control}
            name="fullName"
            render={({ field }) => (
              <FormItem className="content-start">
                <FormLabel>
                  Full name <Req />
                </FormLabel>
                <FormControl>
                  <Input autoComplete="name" maxLength={255} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="phone"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Phone number <Req />
                </FormLabel>
                <FormControl>
                  <PhoneInput autoComplete="tel" placeholder="0911 234 567" {...field} />
                </FormControl>
                <FormDescription>Choose the country code, then type the number.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="sr-only" aria-hidden>
            <label htmlFor="website">Leave this empty</label>
            <input id="website" tabIndex={-1} autoComplete="off" {...form.register('website')} />
          </div>
        </FormSection>

        <FormSection title="Trip" description="Where and when you want to travel.">
          <FormField
            control={form.control}
            name="tripType"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Trip type</FormLabel>
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    const now = form.getValues();
                    if (v === 'MULTI_CITY' && !now.legs.length) form.setValue('legs', startLegs({ ...now, legs: null }));
                    field.onChange(v as TripType);
                  }}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {Object.entries(TRIP_TYPE_LABEL).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="travelClass"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Class</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {Object.entries(TRAVEL_CLASS_LABEL).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormItem>
            )}
          />
          {tripType === 'MULTI_CITY' ? (
            <TripLegs form={form as unknown as UseFormReturn<InquiryFormValues>} earliest={today} website />
          ) : (
            <>
              {(['origin', 'destination'] as const).map((name) => (
                <FormField
                  key={name}
                  control={form.control}
                  name={name}
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel htmlFor={name}>
                        {name === 'origin' ? 'From' : 'To'} <Req />
                      </FormLabel>
                      <AirportPicker website id={name} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} placeholder="Type a city or airport" />
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
              <FormField
                control={form.control}
                name="travelDate"
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel htmlFor="travelDate">
                      Departure date <Req />
                    </FormLabel>
                    <DatePicker id="travelDate" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={(d) => d < dayToDate(today)} placeholder="Select departure" />
                    <FormMessage />
                  </FormItem>
                )}
              />
              {tripType === 'RETURN' && (
                <FormField
                  control={form.control}
                  name="returnDate"
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel htmlFor="returnDate">
                        Return date <Req />
                      </FormLabel>
                      <DatePicker id="returnDate" value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={(d) => d < dayToDate(travelDate ?? today)} placeholder="Select return" />
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </>
          )}
        </FormSection>

        <FormSection title="Travellers" description="Everyone who travels, including you." columns={3}>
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
                  <FormLabel>{label}</FormLabel>
                  <FormControl>
                    <Input type="number" inputMode="numeric" min={min} max={99} step={1} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          ))}
        </FormSection>

        <FormSection title="Wishes" description="Optional." columns={1}>
          <FormField
            control={form.control}
            name="preferredAirline"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Preferred airline</FormLabel>
                <FormControl>
                  <Input list={AIRLINE_LIST} maxLength={100} placeholder="Any" {...field} />
                </FormControl>
                <AirlineNames />
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="notes"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Anything else we should know?</FormLabel>
                <FormControl>
                  <Textarea rows={3} maxLength={1000} placeholder="Flexible dates, extra baggage, a budget…" {...field} />
                </FormControl>
                <FormDescription>Please don&apos;t write passport or card numbers here.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </FormSection>

        {error && (
          <div role="alert" className="mt-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
          </div>
        )}
        <FormActions>
          <SubmitButton pending={form.formState.isSubmitting}>Send request</SubmitButton>
        </FormActions>
      </form>
    </Form>
  );
}

/** WEB-02: the private link is shown here once; only its hash is stored, so nobody can look it up again. */
function Sent({ created }: { created: CreatedInquiry }) {
  const link = privateLink(window.location.origin, created.token);
  const copy = () =>
    navigator.clipboard.writeText(link).then(
      () => toast.success('Link copied'),
      () => toast.error('Could not copy. Select the link and copy it yourself.'),
    );
  return (
    <PublicPage title="Request sent" subtitle="A travel agent will check seats and prices and contact you.">
      <section className="space-y-5 rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
        <p className="flex items-center gap-2 text-lg font-semibold text-navy">
          <CheckCircle2 className="size-6 text-success" aria-hidden /> Your request number is {created.reference}
        </p>
        <div className="space-y-2">
          <h2 className="font-semibold text-navy">Save your private link</h2>
          <p className="text-sm text-muted-foreground">
            It is shown only now. Use it to follow your request and see the options we send, until {formatDate(created.expiresAt)}. Anyone with this link can see this request, so share it only with people you trust.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input readOnly value={link} aria-label="Your private link" onFocus={(e) => e.target.select()} className="font-mono text-xs" />
            <Button type="button" onClick={copy}>
              <Copy className="size-4" aria-hidden /> Copy link
            </Button>
          </div>
        </div>
        <Button asChild variant="outline">
          <Link to={{ pathname: STATUS_PATH, hash: created.token }}>Open my request</Link>
        </Button>
      </section>
    </PublicPage>
  );
}
