import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { PasswordInput } from '@/components/app/PasswordInput';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { portalFetch } from './portalApi';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(255),
  address: z.string().trim().max(500, 'Up to 500 characters'),
  currentPassword: z.string(),
});
type Values = z.infer<typeof schema>;

/** Customers change their email and address. The email is also their login, so changing it asks for the password. */
export default function ProfileEditForm({ email, address, onClose }: { email: string | null; address: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: email ?? '', address: address ?? '', currentPassword: '' } });
  const emailChanged = form.watch('email').trim() !== (email ?? '');
  const save = useMutation({ mutationFn: (body: Partial<Values>) => portalFetch('/portal/me', { method: 'PATCH', body }) });

  const submit = async (v: Values) => {
    setError(null);
    if (emailChanged && !v.currentPassword) {
      form.setError('currentPassword', { message: 'Enter your current password to change your email' }, { shouldFocus: true });
      return;
    }
    try {
      await save.mutateAsync({ address: v.address, ...(emailChanged ? { email: v.email, currentPassword: v.currentPassword } : {}) });
      await qc.invalidateQueries({ queryKey: ['portal'] });
      toast.success('Profile saved');
      onClose();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      const message = e instanceof ApiError ? e.message : 'Could not save your profile. Try again.';
      if (code === 'WRONG_PASSWORD') form.setError('currentPassword', { message: 'This is not your current password' }, { shouldFocus: true });
      else if (code === 'EMAIL_ALREADY_REGISTERED') form.setError('email', { message }, { shouldFocus: true });
      else setError(message);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} noValidate className="mt-4 max-w-lg space-y-4">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Email</FormLabel>
              <FormControl>
                <Input type="email" autoComplete="email" maxLength={255} {...field} />
              </FormControl>
              <FormDescription>You sign in with this email.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        {emailChanged && (
          <FormField
            control={form.control}
            name="currentPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Current password</FormLabel>
                <FormControl>
                  <PasswordInput autoComplete="current-password" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        <FormField
          control={form.control}
          name="address"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Address</FormLabel>
              <FormControl>
                <Textarea rows={3} maxLength={500} autoComplete="street-address" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save changes
          </Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Form>
  );
}
