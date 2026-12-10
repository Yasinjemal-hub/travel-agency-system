import { useEffect, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Wand2 } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { PasswordInput } from '@/components/app/PasswordInput';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { can } from '@/lib/permissions';
import Forbidden from '@/layout/Forbidden';
import { useCreateStaff, useStaffMember, useUpdateStaff } from './api';
import { generateTempPassword, ROLE_LABEL, ROLES, staffCreateSchema, staffEditSchema, type StaffCreateValues } from './staffForm';

const EMPTY = { name: '', email: '', role: '', temporaryPassword: '' } as unknown as StaffCreateValues;

export default function StaffFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const { user } = useAuth();
  const navigate = useNavigate();
  const member = useStaffMember(id);
  const create = useCreateStaff();
  const update = useUpdateStaff(id ?? '');
  const [general, setGeneral] = useState<string | null>(null);
  const form = useForm<StaffCreateValues>({
    resolver: zodResolver(isEdit ? staffEditSchema : staffCreateSchema) as unknown as Resolver<StaffCreateValues>,
    defaultValues: EMPTY,
  });

  const [initialised, setInitialised] = useState(false);
  useEffect(() => {
    if (isEdit && member.data && !initialised) {
      form.reset({ name: member.data.name, email: member.data.email, role: member.data.role, temporaryPassword: '' });
      setInitialised(true);
    }
  }, [isEdit, member.data, initialised, form]);

  if (!can(user?.role, 'USERS_AUDIT', isEdit ? 'UPDATE' : 'CREATE'))
    return <Forbidden message={`Your role is not allowed to ${isEdit ? 'edit' : 'add'} staff accounts.`} />;
  if (isEdit && member.isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  if (isEdit && member.isError) {
    const notFound = (member.error as ApiError).status === 404;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        <ErrorState title={notFound ? 'Staff member not found' : 'Could not load this staff member'} error={member.error} onRetry={notFound ? undefined : () => member.refetch()} />
      </div>
    );
  }

  const isSelf = isEdit && id === user?.id;
  const onSubmit = async (v: StaffCreateValues) => {
    setGeneral(null);
    try {
      if (isEdit) {
        // Your own role is not editable here: an administrator could otherwise remove their own access.
        await update.mutateAsync({ name: v.name, email: v.email, ...(isSelf ? {} : { role: v.role }) });
        toast.success('Staff member updated');
        navigate(`/staff/${id}`);
      } else {
        const saved = await create.mutateAsync(v);
        toast.success('Staff member added', { description: 'Give them the temporary password; they choose their own at first sign-in.' });
        navigate(`/staff/${saved.id}`);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        form.setError('email', { type: 'server', message: e.message }, { shouldFocus: true });
        return;
      }
      if (applyApiErrors(form, e)) return;
      setGeneral(errorText(e));
    }
  };

  const pending = form.formState.isSubmitting || create.isPending || update.isPending;
  const name = member.data?.name;

  return (
    <>
      <PageHeader
        title={isEdit ? `Edit ${name ?? 'staff member'}` : 'New staff member'}
        subtitle={isEdit ? 'Change name, email or role. The change is recorded in the audit log.' : 'Create an account with a temporary password. They must choose their own password the first time they sign in.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Staff', to: '/staff' }, ...(isEdit && name ? [{ label: name, to: `/staff/${id}` }] : []), { label: isEdit ? 'Edit' : 'New' }]}
      />
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="rounded-xl border bg-card p-4 shadow-card sm:p-6 lg:p-8">
          {general && (
            <div role="alert" className="mb-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {general}
            </div>
          )}
          <FormSection title="Person" description="Their name and the email they sign in with.">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Full name</FormLabel>
                  <FormControl>
                    <Input autoComplete="off" maxLength={255} {...field} />
                  </FormControl>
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
                    <Input type="email" autoComplete="off" maxLength={255} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>
          <FormSection title="Access" description="The role decides what they can see and do. See Staff → Role permissions.">
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Role</FormLabel>
                  <Select value={field.value || undefined} onValueChange={field.onChange} disabled={isSelf}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Choose a role" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isSelf && <FormDescription>You cannot change your own role. Ask another administrator.</FormDescription>}
                  <FormMessage />
                </FormItem>
              )}
            />
            {!isEdit && (
              <FormField
                control={form.control}
                name="temporaryPassword"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Temporary password</FormLabel>
                    <div className="flex gap-2">
                      <div className="min-w-0 flex-1">
                        <FormControl>
                          <PasswordInput autoComplete="new-password" {...field} />
                        </FormControl>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => form.setValue('temporaryPassword', generateTempPassword(), { shouldValidate: true })}
                      >
                        <Wand2 className="size-4" aria-hidden /> Generate
                      </Button>
                    </div>
                    <FormDescription>At least 8 characters with letters and numbers. Share it privately.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
          </FormSection>
          <FormActions>
            <Button asChild variant="outline">
              <Link to={isEdit ? `/staff/${id}` : '/staff'}>Cancel</Link>
            </Button>
            <SubmitButton pending={pending}>{isEdit ? 'Save changes' : 'Create staff member'}</SubmitButton>
          </FormActions>
        </form>
      </Form>
    </>
  );
}
