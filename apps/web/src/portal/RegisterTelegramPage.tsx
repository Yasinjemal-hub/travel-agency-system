import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, Send } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { PASSWORD_PATTERN } from '@/auth/passwordSchema';
import { PasswordInput } from '@/components/app/PasswordInput';
import { PhoneInput } from '@/components/app/PhoneInput';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PORTAL_BRAND } from './PortalPages';
import { PhotoBackdrop } from './PhotoBackdrop';
import { portalFetch } from './portalApi';

interface Prefill {
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  expiresAt: string;
}

type View = { kind: 'loading' } | { kind: 'form'; prefill: Prefill } | { kind: 'done'; notified: boolean } | { kind: 'bad'; code: string; message: string };

const BAD_TITLES: Record<string, string> = {
  TOKEN_EXPIRED: 'This link has expired',
  TOKEN_USED: 'This link was already used',
  INVALID_TOKEN: 'This link is not valid',
};
const TOKEN_CODES = ['TOKEN_EXPIRED', 'TOKEN_USED', 'INVALID_TOKEN'];

const schema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name'),
    email: z.string().trim().email('Enter a valid email address'),
    phone: z.string().trim().min(1, 'Enter your phone number'),
    gender: z.enum(['', 'Male', 'Female', 'Other']),
    nationality: z.string().trim().max(100, 'Up to 100 characters'),
    passportNo: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
      .refine((v) => !v || /^(?=.*\d)[A-Z0-9]{5,20}$/.test(v), 'Enter the number as printed in your passport (5 to 20 letters and digits)'),
    address: z.string().trim().max(500, 'Up to 500 characters'),
    password: z.string().min(8, 'At least 8 characters').regex(PASSWORD_PATTERN, 'Use both letters and numbers'),
    passwordConfirm: z.string().min(1, 'Confirm your password'),
  })
  .refine((v) => v.password === v.passwordConfirm, { path: ['passwordConfirm'], message: 'Passwords do not match' });
type Values = z.infer<typeof schema>;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate flex min-h-svh items-start justify-center p-4 sm:items-center">
      <PhotoBackdrop />
      <div className="w-full max-w-lg rounded-xl border bg-card/95 p-6 shadow-2xl backdrop-blur sm:p-8">
        <p className="text-sm font-semibold text-navy">{PORTAL_BRAND}</p>
        {children}
      </div>
    </div>
  );
}

/** The personal link from the Telegram bot. The Telegram identity is shown but never editable or sent: the server holds it. */
export default function RegisterTelegramPage() {
  const { token = '' } = useParams();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { fullName: '', email: '', phone: '', gender: '', nationality: '', passportNo: '', address: '', password: '', passwordConfirm: '' } });

  useEffect(() => {
    let cancelled = false;
    portalFetch<Prefill>(`/register/telegram/${encodeURIComponent(token)}`, { auth: false })
      .then((prefill) => {
        if (cancelled) return;
        form.reset({ ...form.getValues(), fullName: [prefill.firstName, prefill.lastName].filter(Boolean).join(' ') });
        setView({ kind: 'form', prefill });
      })
      .catch((e) => !cancelled && setView({ kind: 'bad', code: e instanceof ApiError ? e.code : 'ERROR', message: e instanceof ApiError ? e.message : 'Something went wrong' }));
    return () => {
      cancelled = true;
    };
  }, [token, form]);

  if (view.kind === 'loading')
    return (
      <div aria-busy className="flex min-h-svh items-center justify-center gap-2 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-hidden /> Checking your link…
      </div>
    );
  if (view.kind === 'bad')
    return (
      <Shell>
        <div className="mt-6 flex flex-col items-center text-center">
          <span className="grid size-12 place-items-center rounded-full bg-amber-50 text-warning">
            <AlertTriangle className="size-6" aria-hidden />
          </span>
          <h1 className="mt-4 text-xl font-semibold text-navy">{BAD_TITLES[view.code] ?? 'Something went wrong'}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{view.message}</p>
          <p className="mt-4 text-sm">
            Open our Telegram bot and send <b>/start</b> to get a new personal link.
          </p>
        </div>
      </Shell>
    );
  if (view.kind === 'done')
    return (
      <Shell>
        <div className="mt-6 flex flex-col items-center text-center">
          <span className="grid size-12 place-items-center rounded-full bg-green-50 text-success">
            <CheckCircle2 className="size-6" aria-hidden />
          </span>
          <h1 className="mt-4 text-xl font-semibold text-navy">Registration successful</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {view.notified ? 'Your account was created and linked to your Telegram account. We sent you a confirmation on Telegram.' : 'Your account was created and linked to your Telegram account.'}
          </p>
          <Button asChild className="mt-6">
            <Link to="/portal/login">Go to my customer portal</Link>
          </Button>
        </div>
      </Shell>
    );

  const { prefill } = view;
  const tgName = [prefill.firstName, prefill.lastName].filter(Boolean).join(' ');
  const submit = async (v: Values) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    const optional = Object.fromEntries((['gender', 'nationality', 'passportNo', 'address'] as const).filter((k) => v[k]).map((k) => [k, v[k]]));
    try {
      const r = await portalFetch<{ telegramNotified: boolean }>(`/register/telegram/${encodeURIComponent(token)}`, {
        method: 'POST',
        auth: false,
        body: { fullName: v.fullName.trim(), email: v.email.trim(), phone: v.phone.trim(), password: v.password, passwordConfirm: v.passwordConfirm, ...optional },
      });
      setView({ kind: 'done', notified: r.telegramNotified });
    } catch (e) {
      if (e instanceof ApiError && TOKEN_CODES.includes(e.code)) setView({ kind: 'bad', code: e.code, message: e.message });
      else setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      inFlight.current = false;
    }
  };
  const text = (name: keyof Values, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>{name === 'password' || name === 'passwordConfirm' ? <PasswordInput autoComplete="new-password" {...field} /> : <Input {...props} {...field} />}</FormControl>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <Shell>
      <h1 className="mt-4 text-2xl font-semibold text-navy">Complete your registration</h1>
      <div role="note" className="mt-4 flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Your Telegram account{' '}
          <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-medium ring-1 ring-sky-600/20">
            <Send className="size-3" aria-hidden /> {prefill.username ? `@${prefill.username}` : tgName || 'detected'}
          </span>{' '}
          will be linked to your customer profile automatically.
        </span>
      </div>
      {error && (
        <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
        </div>
      )}
      <Form {...form}>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="mt-6 space-y-4">
          {text('fullName', 'Full name', { autoComplete: 'name' })}
          {text('email', 'Email address', { type: 'email', autoComplete: 'email' })}
          <FormField
            control={form.control}
            name="phone"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Phone number</FormLabel>
                <FormControl>
                  <PhoneInput autoComplete="tel" placeholder="0911223344" {...field} />
                </FormControl>
                <FormDescription>Choose the country code, then type the number.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="gender"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Gender (optional)</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select gender" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="Male">Male</SelectItem>
                    <SelectItem value="Female">Female</SelectItem>
                    <SelectItem value="Other">Other</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          {text('nationality', 'Nationality (optional)', { maxLength: 100 })}
          {text('passportNo', 'Passport number (optional)', { autoComplete: 'off', autoCapitalize: 'characters', maxLength: 30 }, 'As printed in your passport. It is stored encrypted.')}
          <FormField
            control={form.control}
            name="address"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Address (optional)</FormLabel>
                <FormControl>
                  <Textarea rows={2} maxLength={500} autoComplete="street-address" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {text('password', 'Password', {}, 'At least 8 characters, with letters and numbers.')}
          {text('passwordConfirm', 'Confirm password')}
          <Button type="submit" size="lg" className="w-full" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden />} Create my account
          </Button>
        </form>
      </Form>
      <p className="mt-4 text-xs text-muted-foreground">This link is personal and can be used once. It expires {formatDateTime(prefill.expiresAt)} (EAT).</p>
    </Shell>
  );
}
