import { useRef, useState } from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PORTAL_ENABLED } from '@/lib/portal';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatCalendarDate } from '@/lib/format';
import { SUPPORT_ASSIGNEE_ROLES, can } from '@/lib/permissions';
import { CASE_PRIORITY, CHANNELS, CHANNEL_LABEL, type CasePriority } from '@/lib/workflow';
import CustomerPicker from '../customers/CustomerPicker';
import { StaffCombobox, useStaff } from '../shared/records';
import AddCategoryDialog from './AddCategoryDialog';
import { useCategories, useCreateCase, useCustomerSales } from './api';
import { EMPTY_CASE, caseSchema, toCasePayload, type CaseFormValues } from './caseForm';

const NONE = '__none';
const Req = () => <span className="text-destructive">*</span>;

/** Open a support case. Linking it to a sale is optional; ?customerId= and ?saleId= prefill the form. */
export default function SupportFormPage() {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const { user } = useAuth();
  const create = useCreateCase();
  const categories = useCategories();
  const { allowed: canPickStaff } = useStaff([]);
  const [generalError, setGeneralError] = useState<string>();
  const [addingCategory, setAddingCategory] = useState(false);
  const inFlight = useRef(false);
  const form = useForm<CaseFormValues>({
    resolver: zodResolver(caseSchema) as unknown as Resolver<CaseFormValues>,
    defaultValues: { ...EMPTY_CASE, customerId: sp.get('customerId') ?? undefined, saleId: sp.get('saleId') ?? undefined },
  });
  const customerId = useWatch({ control: form.control, name: 'customerId' });
  const sales = useCustomerSales(customerId);

  const submit = async (v: CaseFormValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setGeneralError(undefined);
    try {
      const c = await create.mutateAsync(toCasePayload(v, canPickStaff));
      toast.success(`Case ${c.caseNumber} opened`);
      navigate(`/support/${c.id}`);
    } catch (e) {
      if (!applyApiErrors(form, e)) setGeneralError(errorText(e, 'Could not open the case.'));
    } finally {
      inFlight.current = false;
    }
  };

  const select = (name: 'saleId' | 'priority' | 'channel' | 'categoryId', label: React.ReactNode, options: { value: string; label: string }[], o: { none?: string; placeholder?: string; disabled?: boolean; hint?: React.ReactNode } = {}) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Select value={field.value ?? (o.none ? NONE : undefined)} onValueChange={(x) => field.onChange(x === NONE ? undefined : x)} disabled={o.disabled}>
            <FormControl>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={o.placeholder} />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {o.none && <SelectItem value={NONE}>{o.none}</SelectItem>}
              {options.map((x) => (
                <SelectItem key={x.value} value={x.value}>
                  {x.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {o.hint && <FormDescription>{o.hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const saleOptions = (sales.data?.data ?? []).map((s) => ({ value: s.id, label: `${s.reference} · ${formatCalendarDate(s.saleDate)}` }));

  return (
    <>
      <PageHeader title="New support case" subtitle="Record a customer’s problem so the support team can resolve it." crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases', to: '/support' }, { label: 'New' }]} />
      <Form {...form}>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
          {generalError && (
            <div role="alert" className="mb-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {generalError}
            </div>
          )}
          <FormSection title="Who and what" description="The customer, and the booking if the problem is about one.">
            <FormField
              control={form.control}
              name="customerId"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>
                    Customer <Req />
                  </FormLabel>
                  <CustomerPicker
                    id="customerId"
                    value={field.value}
                    invalid={!!fieldState.error}
                    onChange={(id) => {
                      field.onChange(id);
                      form.setValue('saleId', undefined);
                    }}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />
            {select('saleId', 'Related booking', saleOptions, {
              none: customerId ? 'Not about a specific booking' : undefined,
              placeholder: customerId ? undefined : 'Choose the customer first',
              disabled: !customerId,
              hint: customerId && !sales.isLoading && !saleOptions.length ? 'No bookings you can see for this customer.' : undefined,
            })}
          </FormSection>

          <FormSection title="The problem" description={PORTAL_ENABLED ? 'The customer can see the subject and description in the customer portal. Write it the way you would say it to them.' : 'Describe what the customer reported.'} columns={1}>
            <FormField
              control={form.control}
              name="subject"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Subject <Req />
                  </FormLabel>
                  <FormControl>
                    <Input maxLength={500} placeholder="Short summary, e.g. Change flight date" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    What happened <Req />
                  </FormLabel>
                  <FormControl>
                    <Textarea rows={5} maxLength={10000} {...field} />
                  </FormControl>
                  <FormDescription>{field.value.length} / 10,000</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>

          <FormSection title="Handling" description="How urgent it is and who works on it." columns={3}>
            {select('priority', 'Priority', (Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label })))}
            {select('channel', 'Reported via', CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })))}
            {select('categoryId', 'Category', (categories.data?.data ?? []).filter((c) => c.name !== 'General').map((c) => ({ value: c.id, label: c.name })), {
              none: 'General',
              hint: can(user?.role, 'TEMPLATES_SETTINGS', 'CREATE') ? (
                <Button type="button" variant="link" className="h-auto p-0" onClick={() => setAddingCategory(true)}>
                  <Plus className="size-4" /> Add category
                </Button>
              ) : (
                'Leave as General if none fits.'
              ),
            })}
            {canPickStaff && (
              <FormField
                control={form.control}
                name="assignedTo"
                render={({ field }) => (
                  <FormItem className="sm:col-span-3">
                    <FormLabel>Assign to</FormLabel>
                    <StaffCombobox id="assignedTo" roles={SUPPORT_ASSIGNEE_ROLES} value={field.value} onChange={field.onChange} placeholder="Unassigned" />
                    <FormDescription>Support agents, managers and administrators can work cases. Leave empty to let the team pick it up.</FormDescription>
                  </FormItem>
                )}
              />
            )}
            {!canPickStaff && user?.role === 'SUPPORT_AGENT' && <p className="text-sm text-muted-foreground sm:col-span-3">You can take the case yourself from its page after opening it.</p>}
          </FormSection>

          <FormActions>
            <Button asChild type="button" variant="outline">
              <Link to="/support">Cancel</Link>
            </Button>
            <SubmitButton pending={form.formState.isSubmitting || create.isPending}>Open case</SubmitButton>
          </FormActions>
        </form>
      </Form>
      {addingCategory && <AddCategoryDialog onClose={() => setAddingCategory(false)} onAdded={(id) => form.setValue('categoryId', id)} />}
    </>
  );
}
