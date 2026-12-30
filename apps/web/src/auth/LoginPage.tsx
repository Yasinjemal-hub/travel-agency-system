import { useState, useRef, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Mail, Lock, Eye, EyeOff, LogIn, User, Users, AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { YasinLogo } from '@/components/brand/YasinLogo';
import { LoginBackdrop } from './LoginBackdrop';
import { useAuth } from './AuthProvider';
import { portalFetch, setPortalToken } from '@/portal/portalApi';
import { usePortalAuthIfPresent } from '@/portal/PortalAuthProvider';
import { ApiError } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { loginTab, PORTAL_ENABLED } from '@/lib/portal';

const REMEMBER_KEY_STAFF = 'tams.rememberedEmailStaff';
const REMEMBER_KEY_CUSTOMER = 'tams.rememberedEmailCustomer';

const loginFormSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Please enter your password'),
  remember: z.boolean(),
});

type LoginFormValues = z.infer<typeof loginFormSchema>;
type AccountType = 'customer' | 'staff';

const ACCOUNT_TYPES: { id: AccountType; label: string; icon: typeof User }[] = [
  { id: 'customer', label: 'Customer Login', icon: User },
  { id: 'staff', label: 'Staff Login', icon: Users },
];

const BLUE = '#0B63B6';
/** Telegram bot customers register through (same value as TELEGRAM_BOT_USERNAME in apps/api/.env). Optional. */
const BOT_USERNAME = (import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined)?.replace(/^@/, '').trim() || '';
const inputClass =
  'h-11 rounded-lg border-slate-200 bg-white! pl-11 text-sm text-slate-900 placeholder:text-slate-600 focus-visible:ring-[#0B63B6]';
const labelClass = 'block text-sm font-semibold text-slate-700';

function GoogleIcon() {
  return (
    <svg className="size-4" viewBox="0 0 24 24" aria-hidden>
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335" />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg className="size-4" viewBox="0 0 23 23" aria-hidden>
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M12 1h10v10H12z" />
      <path fill="#00A4EF" d="M1 12h10v10H1z" />
      <path fill="#FFB900" d="M12 12h10v10H12z" />
    </svg>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, login: staffLogin } = useAuth();
  const portal = usePortalAuthIfPresent();

  // Determine initial active tab based on path or query param
  const initialTab: AccountType = loginTab(location.pathname, location.search);

  const [activeTab, setActiveTab] = useState<AccountType>(initialTab);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const inFlight = useRef(false);

  // If already authenticated as staff and on staff tab, redirect
  useEffect(() => {
    if (user && activeTab === 'staff') {
      const from = (location.state as { from?: string } | null)?.from ?? '/analytics';
      navigate(from, { replace: true });
    }
  }, [user, activeTab, navigate, location.state]);

  const readRemembered = (tab: AccountType) => {
    try {
      return localStorage.getItem(tab === 'staff' ? REMEMBER_KEY_STAFF : REMEMBER_KEY_CUSTOMER) ?? '';
    } catch {
      return '';
    }
  };

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: {
      email: readRemembered(activeTab),
      password: '',
      remember: !!readRemembered(activeTab),
    },
  });

  // Switch tab and load corresponding remembered email
  const handleTabChange = (tab: AccountType) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    setError(null);
    const rem = readRemembered(tab);
    form.reset({ email: rem, password: '', remember: !!rem });
  };

  const onSubmit = async (v: LoginFormValues) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);

    const emailTrimmed = v.email.trim();

    try {
      if (activeTab === 'staff') {
        await staffLogin(emailTrimmed, v.password);
        try {
          if (v.remember) localStorage.setItem(REMEMBER_KEY_STAFF, emailTrimmed);
          else localStorage.removeItem(REMEMBER_KEY_STAFF);
        } catch {
          /* ignore */
        }
        const from = (location.state as { from?: string } | null)?.from ?? '/analytics';
        navigate(from, { replace: true });
      } else {
        if (portal) {
          // On /portal/login the portal session is already mounted as signed out: sign in through it, so its
          // route guard sees the customer and does not send them back here.
          await portal.login(emailTrimmed, v.password);
        } else {
          const r = await portalFetch<{ accessToken: string; customer: { id: string; fullName: string } }>(
            '/portal/auth/login',
            {
              method: 'POST',
              body: { email: emailTrimmed, password: v.password },
            },
          );
          setPortalToken(r.accessToken);
        }
        try {
          if (v.remember) localStorage.setItem(REMEMBER_KEY_CUSTOMER, emailTrimmed);
          else localStorage.removeItem(REMEMBER_KEY_CUSTOMER);
        } catch {
          /* ignore */
        }
        navigate('/portal/dashboard', { replace: true });
      }
    } catch (e: any) {
      if (e instanceof ApiError) {
        setError(e.message);
      } else {
        setError(errorText(e, 'Sign-in failed. Check your email and password, then try again.'));
      }
    } finally {
      inFlight.current = false;
    }
  };

  // Social sign-in is not wired to an identity provider yet: say so instead of failing silently.
  const socialSignIn = (provider: string) =>
    setError(`${provider} sign-in isn't available yet. Please sign in with your email and password.`);

  const isStaff = activeTab === 'staff';
  const emailError = form.formState.errors.email?.message;
  const passwordError = form.formState.errors.password?.message;
  const submitting = form.formState.isSubmitting;

  return (
    <div className="relative flex min-h-svh w-full overflow-hidden bg-[#0B2D57] font-sans">
      {/* Full-screen destination slideshow */}
      <LoginBackdrop />

      {/* Sign-in card, centred over the photo */}
      <div className="relative z-10 flex min-w-0 flex-1 items-center justify-center px-4 pb-16 pt-8 sm:px-6 md:pb-20">
        <div className="relative w-full max-w-[440px] rounded-3xl bg-white/95 px-7 py-8 shadow-[0_32px_80px_-16px_rgba(4,24,48,0.55)] ring-1 ring-white/70 backdrop-blur-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-500 sm:px-9">
          {/* Brand + heading */}
          <div className="flex flex-col items-center text-center">
            <YasinLogo variant="color" size="lg" subtitle="system" />
            <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-[#102A43] sm:text-[1.7rem]">
              Welcome Back!
            </h1>
            <p className="mt-1 text-sm text-slate-500">Sign in to your account to continue</p>
          </div>

          {/* Customer / Staff switch: only when customers can log in at all */}
          {PORTAL_ENABLED && <div
            role="radiogroup"
            aria-label="Account type"
            className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
          >
            {ACCOUNT_TYPES.map(({ id, label, icon: Icon }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleTabChange(id)}
                  className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B63B6]/40 ${
                    selected ? 'bg-[#0B63B6] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>}

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p className="flex-1">{error}</p>
            </div>
          )}

          <form onSubmit={form.handleSubmit(onSubmit)} className="mt-5 space-y-3.5" noValidate>
            {/* Email */}
            <div className="space-y-1.5">
              <label htmlFor="login-email" className={labelClass}>
                Email address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-slate-500" aria-hidden />
                <Input
                  id="login-email"
                  type="email"
                  placeholder="name@example.com"
                  autoComplete="username"
                  aria-invalid={!!emailError}
                  aria-describedby={emailError ? 'login-email-error' : undefined}
                  {...form.register('email')}
                  className={inputClass}
                />
              </div>
              {emailError && (
                <p id="login-email-error" className="pl-1 text-xs text-red-600">
                  {emailError}
                </p>
              )}
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label htmlFor="login-password" className={labelClass}>
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-slate-500" aria-hidden />
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  aria-invalid={!!passwordError}
                  aria-describedby={passwordError ? 'login-password-error' : undefined}
                  {...form.register('password')}
                  className={`${inputClass} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-slate-500 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B63B6]/40"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                </button>
              </div>
              {passwordError && (
                <p id="login-password-error" className="pl-1 text-xs text-red-600">
                  {passwordError}
                </p>
              )}
            </div>

            {/* Remember me + forgot password */}
            <div className="flex items-center justify-between pt-0.5 text-sm">
              <label className="flex cursor-pointer select-none items-center gap-2 font-medium text-slate-700">
                <Checkbox
                  checked={form.watch('remember')}
                  onCheckedChange={(c) => form.setValue('remember', !!c)}
                  className="border-slate-300 data-[state=checked]:border-[#0B63B6] data-[state=checked]:bg-[#0B63B6]"
                />
                Remember me
              </label>
              <button
                type="button"
                onClick={() => setForgotOpen(true)}
                className="rounded text-xs font-semibold text-[#0B63B6] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B63B6]/40"
              >
                Forgot password?
              </button>
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="h-11 w-full gap-2 rounded-lg text-sm font-semibold text-white shadow-md hover:bg-[#084D9C]"
              style={{ backgroundColor: BLUE }}
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Signing in…
                </>
              ) : (
                <>
                  <LogIn className="size-4" aria-hidden />
                  Sign In
                </>
              )}
            </Button>
          </form>

          {/* Social sign-in */}
          <div className="mt-5">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="h-px flex-1 bg-slate-200" />
              Or continue with
              <span className="h-px flex-1 bg-slate-200" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => socialSignIn('Google')}
                className="h-10 gap-2 rounded-lg border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <GoogleIcon />
                Google
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => socialSignIn('Microsoft')}
                className="h-10 gap-2 rounded-lg border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <MicrosoftIcon />
                Microsoft
              </Button>
            </div>
          </div>

          <p className="mt-6 text-center text-xs font-medium text-slate-600">
            {isStaff ? (
              'Need staff credentials? Contact your system administrator.'
            ) : (
              <>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => setRegisterOpen(true)}
                  className="rounded font-bold text-[#0B63B6] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B63B6]/40"
                >
                  Register here
                </button>
              </>
            )}
          </p>
          <p className="mt-2 text-center text-xs font-medium text-slate-600">
            Planning a trip?{' '}
            <Link to="/request" className="rounded font-bold text-[#0B63B6] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B63B6]/40">
              Ask for a flight price
            </Link>
          </p>
        </div>
      </div>

      {/* Forgot Password Dialog */}
      <Dialog open={forgotOpen} onOpenChange={setForgotOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[#102A43]">Reset your password</DialogTitle>
            <DialogDescription>
              {isStaff
                ? 'Ask an administrator to reset your staff password or issue a temporary one-time password.'
                : 'Send a message to our Telegram bot or call your travel agent and ask for a password reset. An agent will help you get back in.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" className="bg-[#0B63B6] text-white hover:bg-[#084D9C]" onClick={() => setForgotOpen(false)}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Registration happens through the Telegram bot: /start returns a personal one-time registration link */}
      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[#102A43]">Create your customer account</DialogTitle>
            <DialogDescription>New customers register through our Telegram bot. It takes about a minute.</DialogDescription>
          </DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
            <li>
              Open {BOT_USERNAME ? <span className="font-semibold">@{BOT_USERNAME}</span> : 'our Telegram bot'} in Telegram.
            </li>
            <li>
              Send <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">/start</span>. The bot replies with your personal registration link.
            </li>
            <li>Open the link, enter your details and choose a password. Then sign in here.</li>
          </ol>
          <DialogFooter>
            {BOT_USERNAME && (
              <Button asChild type="button" className="bg-[#0B63B6] text-white hover:bg-[#084D9C]">
                <a href={`https://t.me/${BOT_USERNAME}?start`} target="_blank" rel="noopener noreferrer">
                  Open Telegram bot
                </a>
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setRegisterOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
