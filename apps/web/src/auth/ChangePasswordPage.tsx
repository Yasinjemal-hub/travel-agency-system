import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { SubmitButton } from '@/components/app/FormSection';
import { PasswordInput } from '@/components/app/PasswordInput';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { apiFetch } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { useAuth } from './AuthProvider';
import { changePasswordSchema, type ChangePasswordValues } from './passwordSchema';

export { PASSWORD_PATTERN } from './passwordSchema';

export default function ChangePasswordPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const forced = !!user?.mustChangePassword;
  const form = useForm<ChangePasswordValues>({ resolver: zodResolver(changePasswordSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });

  const onSubmit = async (v: ChangePasswordValues) => {
    setError(null);
    try {
      await apiFetch('/auth/change-password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
      await refreshUser();
      toast.success('Password changed');
      navigate('/customers', { replace: true });
    } catch (e) {
      if (!applyApiErrors(form, e)) setError(errorText(e, 'Could not change the password. Please try again.'));
    }
  };

  return (
    <div className="mx-auto w-full max-w-md">
      <div className="rounded-xl border bg-card p-6 shadow-card sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight text-navy">{forced ? 'Choose a new password' : 'Change password'}</h1>
        <p className="mt-1 mb-6 text-muted-foreground">{forced ? 'Set your own password to continue.' : 'Signing in elsewhere will need the new password.'}</p>
        {forced && (
          <div className="mb-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            You are using a temporary password.
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {error}
          </div>
        )}
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <FormField
              control={form.control}
              name="currentPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{forced ? 'Temporary password' : 'Current password'}</FormLabel>
                  <FormControl>
                    <PasswordInput autoComplete="current-password" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New password</FormLabel>
                  <FormControl>
                    <PasswordInput autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormDescription>At least 8 characters, with letters and numbers.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirm"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm new password</FormLabel>
                  <FormControl>
                    <PasswordInput autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {!forced && (
                <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                  Cancel
                </Button>
              )}
              <SubmitButton pending={form.formState.isSubmitting}>Change password</SubmitButton>
            </div>
          </form>
        </Form>
      </div>
    </div>
  );
}
