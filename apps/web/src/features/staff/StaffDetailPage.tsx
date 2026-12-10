import { useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Mail, Pencil, Power, Wand2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { PasswordInput } from '@/components/app/PasswordInput';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { can } from '@/lib/permissions';
import Forbidden from '@/layout/Forbidden';
import { StatusPill } from '../customers/CustomerListPage';
import { useResetStaffPassword, useStaffMember, useUpdateStaff } from './api';
import { RolePermissions } from './RolePermissions';
import { RolePill, StaffAvatar } from './StaffListPage';
import { generateTempPassword, tempPasswordSchema, type StaffUser } from './staffForm';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium text-foreground">{children}</dd>
    </div>
  );
}

function ResetPasswordDialog({ member, open, onOpenChange }: { member: StaffUser; open: boolean; onOpenChange: (o: boolean) => void }) {
  const reset = useResetStaffPassword(member.id);
  const form = useForm<{ temporaryPassword: string }>({
    resolver: zodResolver(tempPasswordSchema) as unknown as Resolver<{ temporaryPassword: string }>,
    defaultValues: { temporaryPassword: '' },
  });
  const onSubmit = async (v: { temporaryPassword: string }) => {
    try {
      await reset.mutateAsync(v.temporaryPassword);
      toast.success('Password reset', { description: `${member.name} must choose a new password at their next sign-in.` });
      onOpenChange(false);
      form.reset();
    } catch (e) {
      if (!applyApiErrors(form, e)) toast.error(errorText(e, 'Could not reset the password.'));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset password for {member.name}</DialogTitle>
          <DialogDescription>They are signed out everywhere and must replace this temporary password when they next sign in.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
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
                    <Button type="button" variant="outline" onClick={() => form.setValue('temporaryPassword', generateTempPassword(), { shouldValidate: true })}>
                      <Wand2 className="size-4" aria-hidden /> Generate
                    </Button>
                  </div>
                  <FormDescription>At least 8 characters with letters and numbers.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <SubmitButton pending={reset.isPending}>Reset password</SubmitButton>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export default function StaffDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { data: m, isPending, isError, error, refetch } = useStaffMember(id);
  const update = useUpdateStaff(id ?? '');
  const confirm = useConfirm();
  const [resetOpen, setResetOpen] = useState(false);

  if (!can(user?.role, 'USERS_AUDIT', 'READ')) return <Forbidden message="Staff management is restricted to administrators and managers. You are not allowed to open it." />;
  if (isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  if (isError) {
    const notFound = (error as ApiError).status === 404;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        <ErrorState title={notFound ? 'Staff member not found' : 'Could not load this staff member'} error={error} onRetry={notFound ? undefined : () => refetch()} />
      </div>
    );
  }

  const canUpdate = can(user?.role, 'USERS_AUDIT', 'UPDATE');
  const isSelf = m.id === user?.id;

  const toggleActive = async () => {
    const deactivate = m.isActive;
    const yes = await confirm(
      deactivate
        ? { title: `Deactivate ${m.name}?`, description: 'They are signed out and cannot sign in until an administrator activates the account again. Their records stay.', confirmText: 'Deactivate', destructive: true }
        : { title: `Activate ${m.name}?`, description: 'They can sign in again with their current password.', confirmText: 'Activate' },
    );
    if (!yes) return;
    try {
      await update.mutateAsync({ isActive: !deactivate });
      toast.success(deactivate ? 'Account deactivated' : 'Account activated');
    } catch (e) {
      toast.error(errorText(e, 'Could not change the account status.'));
    }
  };

  return (
    <>
      <PageHeader
        title={m.name}
        subtitle={isSelf ? 'This is your account.' : undefined}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Staff', to: '/staff' }, { label: m.name }]}
        actions={
          canUpdate && (
            <>
              <Button asChild variant="outline">
                <Link to={`/staff/${m.id}/edit`}>
                  <Pencil className="size-4" /> Edit
                </Link>
              </Button>
              <Button variant="outline" onClick={() => setResetOpen(true)}>
                <KeyRound className="size-4" /> Reset password
              </Button>
              {/* An administrator cannot deactivate their own account: it would lock them out. */}
              {!isSelf && (
                <Button variant={m.isActive ? 'destructive' : 'default'} disabled={update.isPending} onClick={toggleActive}>
                  <Power className="size-4" /> {m.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              )}
            </>
          )
        }
      />

      <section className="mb-6 rounded-xl border bg-card p-4 shadow-card sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <StaffAvatar name={m.name} className="size-14 text-base" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <RolePill role={m.role} />
              <StatusPill active={m.isActive} />
              {m.mustChangePassword && m.isActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/25 ring-inset">
                  <KeyRound className="size-3" aria-hidden /> Must change password
                </span>
              )}
            </div>
            <a href={`mailto:${m.email}`} className="mt-1.5 inline-flex items-center gap-1.5 break-all text-sm text-primary hover:underline">
              <Mail className="size-4 shrink-0" aria-hidden /> {m.email}
            </a>
          </div>
        </div>
        <dl className="mt-6 grid gap-4 border-t pt-4 sm:grid-cols-3">
          <Field label="Last sign-in">{m.lastLoginAt ? formatDateTime(m.lastLoginAt) : 'Never'}</Field>
          <Field label="Account created">{formatDateTime(m.createdAt)}</Field>
          <Field label="Password">{m.mustChangePassword ? 'Temporary (not yet changed)' : 'Set by the user'}</Field>
        </dl>
      </section>

      <h2 className="mb-3 text-lg font-semibold text-navy">What this role can do</h2>
      <RolePermissions highlight={m.role} />

      {canUpdate && <ResetPasswordDialog member={m} open={resetOpen} onOpenChange={setResetOpen} />}
    </>
  );
}
