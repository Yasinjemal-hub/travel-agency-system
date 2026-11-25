import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Compass, Lock, Mail, Plane } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { SubmitButton } from '@/components/app/FormSection';
import { PasswordInput } from '@/components/app/PasswordInput';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { errorText } from '@/lib/errors';
import { useAuth } from './AuthProvider';
import { loginSchema, type LoginValues } from './passwordSchema';

const REMEMBER_KEY = 'tams.rememberedEmail';

/** Only the e-mail address is remembered (on this device); the session itself stays in the httpOnly refresh cookie. */
const readRemembered = () => {
  try {
    return localStorage.getItem(REMEMBER_KEY) ?? '';
  } catch {
    return '';
  }
};

function Scene() {
  return (
    <svg className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%] w-full" viewBox="0 0 800 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="sun" x1="0" x2="1">
          <stop offset="0" stopColor="#f97316" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fdba74" stopOpacity="0.5" />
        </linearGradient>
      </defs>
      <circle cx="610" cy="140" r="70" fill="url(#sun)" opacity="0.85" />
      <path d="M0 320 L120 210 L210 280 L330 150 L450 290 L560 200 L690 300 L800 230 V400 H0Z" fill="#0b1f3a" opacity="0.55" />
      <path d="M0 360 L100 290 L200 340 L320 250 L430 345 L560 275 L680 350 L800 300 V400 H0Z" fill="#0b1f3a" opacity="0.8" />
      <path d="M-20 120 C 180 40, 420 40, 640 110" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="2" strokeDasharray="3 9" strokeLinecap="round" />
    </svg>
  );
}

export default function LoginPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  const remembered = readRemembered();
  // A double click can fire two submits before the button disables itself: only the first one signs in.
  const inFlight = useRef(false);
  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: remembered, password: '', remember: !!remembered } });

  if (user) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/customers'} replace />;

  const onSubmit = async (v: LoginValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    try {
      await login(v.email.trim(), v.password);
      try {
        if (v.remember) localStorage.setItem(REMEMBER_KEY, v.email.trim());
        else localStorage.removeItem(REMEMBER_KEY);
      } catch {
        /* storage unavailable: nothing to remember */
      }
    } catch (e) {
      setError(errorText(e, 'Sign-in failed. Check your connection and try again.'));
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <div className="grid min-h-screen bg-background font-sans text-base text-foreground lg:grid-cols-[1.1fr_1fr]">
      <section aria-label="Welcome" className="relative hidden overflow-hidden bg-gradient-to-b from-[#123b72] via-[#0f2c56] to-navy p-12 text-white lg:flex lg:flex-col">
        <div className="relative z-10 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-gradient-to-br from-sky to-primary">
            <Compass className="size-5" aria-hidden />
          </span>
          <span className="leading-tight">
            <span className="block font-semibold">SkyRoute Travel</span>
            <span className="block text-xs text-[#b7c9e2]">Agency Management System</span>
          </span>
        </div>
        <div className="relative z-10 mt-auto max-w-md pb-4">
          <p className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-orange-300">
            <Plane className="size-4" aria-hidden /> Customers · Bookings · Payments
          </p>
          <h2 className="text-5xl leading-[1.05] font-bold tracking-tight">Your Journey Starts Here.</h2>
          <p className="mt-4 text-lg text-[#d6e2f2]">One workspace for your customers, their trips and every conversation, so your team spends its time on travellers, not paperwork.</p>
        </div>
        <Scene />
      </section>

      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid size-10 place-items-center rounded-lg bg-gradient-to-br from-sky to-primary text-white">
              <Compass className="size-5" aria-hidden />
            </span>
            <span className="font-semibold text-navy">SkyRoute Travel</span>
          </div>
          <div className="rounded-xl border bg-card p-8 shadow-card">
            <h1 className="text-2xl font-semibold tracking-tight text-navy">Welcome back</h1>
            <p className="mt-1 mb-6 text-muted-foreground">Sign in with your staff account to continue.</p>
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
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email</FormLabel>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                        <FormControl>
                          <Input type="email" autoComplete="username" autoFocus={!remembered} placeholder="you@agency.com" className="pl-9" {...field} />
                        </FormControl>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Password</FormLabel>
                      <FormControl>
                        <PasswordInput icon={<Lock />} autoComplete="current-password" autoFocus={!!remembered} placeholder="Your password" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="flex items-center justify-between">
                  <FormField
                    control={form.control}
                    name="remember"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center gap-2">
                        <FormControl>
                          <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                        </FormControl>
                        <FormLabel className="font-normal">Remember me</FormLabel>
                      </FormItem>
                    )}
                  />
                  <Button type="button" variant="link" className="h-auto p-0 text-primary" onClick={() => setForgotOpen(true)}>
                    Forgot password?
                  </Button>
                </div>
                <SubmitButton pending={form.formState.isSubmitting} className="mt-2 h-11 w-full text-base">
                  Sign in
                </SubmitButton>
              </form>
            </Form>
          </div>
        </div>
      </section>

      <Dialog open={forgotOpen} onOpenChange={setForgotOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forgot your password?</DialogTitle>
            <DialogDescription>
              Passwords are reset by an administrator. Ask yours to reset it; you will get a temporary password and be asked to choose a new one when you sign in.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setForgotOpen(false)}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
