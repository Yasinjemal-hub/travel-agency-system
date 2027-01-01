import { useEffect, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { telegramTabPath } from '@/features/telegram-contacts/api';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { DatePicker } from '@/components/app/DatePickers';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { PhoneInput } from '@/components/app/PhoneInput';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { canCustomers } from '@/lib/permissions';
import Forbidden from '@/layout/Forbidden';
import { useCreateCustomer, useCustomer, useUpdateCustomer } from './api';
import { customerFormSchema, fromCustomer, getDuplicatePhone, parseValidationErrors, toCreatePayload, toUpdatePayload, type CustomerFormValues, type DuplicatePhone } from './customerForm';
import DuplicatePhoneAlert from './DuplicatePhoneAlert';

const EMPTY: CustomerFormValues = { fullName: '', phone: '', email: '', gender: null, dateOfBirth: null, nationality: '', passportNo: '', passportExpiry: null, address: '', notes: '' };
const NONE = '__none';
const today = () => new Date(new Date().toDateString());

export default function CustomerFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const { user } = useAuth();
  const navigate = useNavigate();
  /** Known name and phone, e.g. from a Telegram contact (`contactId`), who is sent a link next. */
  const { prefill, contactId } = (useLocation().state as { prefill?: Pick<CustomerFormValues, 'fullName' | 'phone'>; contactId?: string } | null) ?? {};
  const customer = useCustomer(id);
  const create = useCreateCustomer();
  const update = useUpdateCustomer(id ?? '');
  const [duplicate, setDuplicate] = useState<DuplicatePhone | null>(null);
  const [generalErrors, setGeneralErrors] = useState<string[]>([]);
  const form = useForm<CustomerFormValues>({
    // the schema requires name and phone; the shared form type keeps them optional for the payload helpers
    resolver: zodResolver(customerFormSchema) as unknown as Resolver<CustomerFormValues>,
    defaultValues: isEdit ? EMPTY : { ...EMPTY, ...prefill },
  });

  const [initialised, setInitialised] = useState(false);
  useEffect(() => {
    if (isEdit && customer.data && !initialised) {
      form.reset({ ...EMPTY, ...fromCustomer(customer.data) });
      setInitialised(true);
    }
  }, [isEdit, customer.data, initialised, form]);

  if (!canCustomers(user?.role, isEdit ? 'UPDATE' : 'CREATE')) return <Forbidden message={`Your role cannot ${isEdit ? 'edit' : 'create'} customers.`} />;
  if (isEdit && customer.isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  if (isEdit && customer.isError) {
    const notFound = (customer.error as ApiError).status === 404;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        <ErrorState title={notFound ? 'Customer not found' : 'Could not load customer'} error={customer.error} onRetry={notFound ? undefined : () => customer.refetch()} />
      </div>
    );
  }

  const onSubmit = async (values: CustomerFormValues) => {
    setDuplicate(null);
    setGeneralErrors([]);
    try {
      const saved = isEdit ? await update.mutateAsync(toUpdatePayload(values)) : await create.mutateAsync(toCreatePayload(values));
      toast.success(isEdit ? 'Customer profile updated' : 'Customer profile created');
      navigate(!isEdit && contactId ? telegramTabPath(saved.id, contactId) : `/customers/${saved.id}`);
    } catch (err) {
      const dup = getDuplicatePhone(err);
      if (dup) {
        setDuplicate(dup);
        form.setError('phone', { type: 'server', message: 'This phone number is already registered' }, { shouldFocus: true });
        return;
      }
      const { fieldErrors, general } = parseValidationErrors(err);
      if (fieldErrors.length || general.length) {
        fieldErrors.forEach((f, i) => form.setError(f.name, { type: 'server', message: f.errors.join(' ') }, { shouldFocus: i === 0 }));
        setGeneralErrors(general);
        return;
      }
      setGeneralErrors([errorText(err)]);
    }
  };

  const name = customer.data?.fullName;
  const pending = form.formState.isSubmitting || create.isPending || update.isPending;

  return (
    <>
      <PageHeader
        title={isEdit ? `Edit ${name ?? 'customer'}` : 'New customer'}
        subtitle={isEdit ? 'Update the profile. Changes are recorded in the audit timeline.' : 'Register a customer so you can record their inquiries, bookings and payments.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Customers', to: '/customers' }, ...(isEdit && name ? [{ label: name, to: `/customers/${id}` }] : []), { label: isEdit ? 'Edit' : 'New' }]}
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
          {(duplicate || generalErrors.length > 0) && (
            <div className="mb-6 space-y-3">
              {duplicate && <DuplicatePhoneAlert duplicate={duplicate} phone={form.getValues('phone')} />}
              {generalErrors.length > 0 && (
                <div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <ul className="list-none space-y-0.5">{generalErrors.map((m) => <li key={m}>{m}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          <FormSection title="Identity" description="As written in the passport.">
            <FormField
              control={form.control}
              name="fullName"
              render={({ field }) => (
                <FormItem className="lg:col-span-2">
                  <FormLabel>
                    Full name <span className="text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <Input autoFocus={!isEdit} maxLength={255} placeholder="e.g. Abebe Bikila" {...field} value={field.value ?? ''} />
                  </FormControl>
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
                  <Select value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select gender" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NONE}>Not specified</SelectItem>
                      {['Male', 'Female', 'Other'].map((g) => (
                        <SelectItem key={g} value={g}>
                          {g}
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
              name="dateOfBirth"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Date of birth</FormLabel>
                  <DatePicker id="dateOfBirth" value={field.value ?? undefined} onChange={(v) => field.onChange(v ?? null)} disabled={(d) => d > today()} yearRange={[1920, new Date().getFullYear()]} placeholder="Select date of birth" />
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="nationality"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Country / nationality</FormLabel>
                  <FormControl>
                    <Input maxLength={100} placeholder="e.g. Ethiopian" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormSection title="Contact" description="How the agency reaches the customer.">
            <FormField
              control={form.control}
              name="phone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Phone <span className="text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <PhoneInput placeholder="0911223344" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormDescription>Choose the country code, then type the number.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input type="email" maxLength={255} placeholder="client@example.com" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem className="lg:col-span-2">
                  <FormLabel>Address</FormLabel>
                  <FormControl>
                    <Textarea rows={2} placeholder="Street, city, country" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormSection title="Passport" description={customer.data?.passportHidden ? 'The stored passport is hidden for your role. Leave these empty to keep it.' : 'Stored encrypted; shown masked.'}>
            <FormField
              control={form.control}
              name="passportNo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Passport number</FormLabel>
                  <FormControl>
                    <Input maxLength={50} placeholder="e.g. EP1234567" className="font-mono uppercase" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="passportExpiry"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Passport expiry</FormLabel>
                  <DatePicker id="passportExpiry" value={field.value ?? undefined} onChange={(v) => field.onChange(v ?? null)} yearRange={[new Date().getFullYear() - 10, new Date().getFullYear() + 15]} placeholder="Select expiry date" />
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormSection title="Staff notes" description="Internal only: customers never see this." columns={1}>
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Staff notes</FormLabel>
                  <FormControl>
                    <Textarea rows={4} placeholder="Frequent flyer notes, seating preferences, dietary needs…" {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormActions>
            <Button asChild type="button" variant="outline">
              <Link to={isEdit ? `/customers/${id}` : '/customers'}>Cancel</Link>
            </Button>
            {isEdit && (
              <Button type="button" variant="ghost" onClick={() => customer.data && form.reset({ ...EMPTY, ...fromCustomer(customer.data) })}>
                Reset
              </Button>
            )}
            <SubmitButton pending={pending}>{isEdit ? 'Save changes' : 'Create customer'}</SubmitButton>
          </FormActions>
        </form>
      </Form>
    </>
  );
}
