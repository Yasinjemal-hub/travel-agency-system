import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Compass, Loader2, LogOut, Menu as MenuIcon, Plane, UserRound, MessageSquare } from 'lucide-react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { PasswordInput } from '@/components/app/PasswordInput';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiError } from '@/lib/api';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { PortalAuthProvider, usePortalAuth } from './PortalAuthProvider';
import { portalFetch } from './portalApi';
import { BRAND } from '@/lib/brand';
import { PageBanner } from '@/components/app/PageBanner';
import portalBanner from '@/assets/images/banner-portal.webp';
import { PhotoBackdrop } from './PhotoBackdrop';
import PortalMessagesPage from './PortalMessagesPage';

export const PORTAL_BRAND = BRAND;

function Brand({ light }: { light?: boolean }) {
  return (
    <span className={cn('flex items-center gap-2 font-semibold', light ? 'text-white' : 'text-navy')}>
      <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-700 text-white">
        <Compass className="size-4" aria-hidden />
      </span>
      {PORTAL_BRAND}
    </span>
  );
}

const loginSchema = z.object({
  email: z.string().trim().email('Enter your email address'),
  password: z.string().min(1, 'Enter your password'),
});

function PortalLogin() {
  const { customer, login } = usePortalAuth();
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  if (customer) return <Navigate to="/portal/profile" replace />;
  const submit = async (v: z.infer<typeof loginSchema>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    try {
      await login(v.email.trim(), v.password);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Try again.');
    } finally {
      inFlight.current = false;
    }
  };
  return (
    <div className="relative isolate flex min-h-svh items-center justify-center p-4">
      <PhotoBackdrop />
      <div className="w-full max-w-md rounded-xl border bg-card/95 p-6 shadow-2xl backdrop-blur sm:p-8">
        <Brand />
        <h1 className="mt-6 text-2xl font-semibold text-navy">Customer portal</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in with the email and password you chose when you registered.</p>
        {error && (
          <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
          </div>
        )}
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} noValidate className="mt-6 space-y-4">
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input type="email" autoComplete="username" autoFocus {...field} />
                  </FormControl>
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
                    <PasswordInput autoComplete="current-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden />} Sign in
            </Button>
          </form>
        </Form>
        <p className="mt-6 text-sm text-muted-foreground">New here? Open our Telegram bot and send /start to get your personal registration link.</p>
      </div>
    </div>
  );
}

const NAV = [
  { to: '/portal/profile', label: 'My profile', icon: UserRound },
  { to: '/portal/trips', label: 'My trips', icon: Plane },
  { to: '/portal/messages', label: 'Messages', icon: MessageSquare },
];

function RequireCustomer() {
  const { status, customer, logout } = usePortalAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (status === 'loading')
    return (
      <div aria-busy className="flex min-h-svh items-center justify-center gap-2 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-hidden /> Loading…
      </div>
    );
  if (status === 'anonymous') return <Navigate to="/portal/login" replace state={{ from: location.pathname }} />;
  const links = (
    <>
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          onClick={() => setOpen(false)}
          className={({ isActive }) => cn('flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white', isActive && 'bg-white/10 text-white')}
        >
          <n.icon className="size-4" aria-hidden /> {n.label}
        </NavLink>
      ))}
    </>
  );
  return (
    <div className="min-h-svh bg-background">
      <header className="bg-sidebar">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link to="/portal/profile">
            <Brand light />
          </Link>
          <nav aria-label="Portal" className="ml-4 hidden flex-1 items-center gap-1 md:flex">
            {links}
          </nav>
          <span className="ml-auto hidden max-w-48 truncate text-sm text-slate-300 md:inline">{customer?.fullName}</span>
          <Button
            variant="outline"
            size="sm"
            className="hidden border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white md:inline-flex"
            onClick={async () => {
              await logout();
              navigate('/portal/login', { replace: true });
            }}
          >
            <LogOut className="size-4" /> Log out
          </Button>
          <Button variant="ghost" size="icon" className="ml-auto text-white hover:bg-white/10 hover:text-white md:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <MenuIcon className="size-5" />
          </Button>
        </div>
        {open && (
          <nav aria-label="Portal" className="space-y-1 border-t border-white/10 px-4 py-3 md:hidden">
            {links}
            <div className="flex items-center justify-between gap-3 px-3 pt-2 text-sm text-slate-300">
              <span className="truncate">{customer?.fullName}</span>
              <Button
                variant="outline"
                size="sm"
                className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
                onClick={async () => {
                  await logout();
                  navigate('/portal/login', { replace: true });
                }}
              >
                <LogOut className="size-4" /> Log out
              </Button>
            </div>
          </nav>
        )}
      </header>
      <main id="main" className="relative isolate">
        <PageBanner image={portalBanner} />
        <div className="mx-auto w-full max-w-6xl p-4 sm:p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

interface Profile {
  fullName: string;
  email: string | null;
  phone: string;
  nationality: string | null;
  registeredAt: string | null;
  emailNotifications: boolean;
  telegram: { username: string | null; firstName: string | null; lastName: string | null; linkedAt: string | null } | null;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 text-sm sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function ProfilePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'me'], queryFn: () => portalFetch<Profile>('/portal/me') });
  const prefs = useMutation({
    mutationFn: (emailNotifications: boolean) => portalFetch('/portal/me/preferences', { method: 'PATCH', body: { emailNotifications } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'me'] }),
  });
  if (q.isLoading) return <Skeleton aria-busy className="h-80 w-full rounded-xl" />;
  if (q.error || !q.data) return <ErrorState title="Could not load your profile" error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  return (
    <section aria-labelledby="profile-title" className="card-lift rounded-xl border bg-card p-5 shadow-card sm:p-6">
      <h1 id="profile-title" className="text-xl font-semibold text-navy">
        My profile
      </h1>
      <dl className="mt-2 divide-y">
        <Row label="Full name">{p.fullName}</Row>
        <Row label="Email">{p.email ?? '—'}</Row>
        <Row label="Phone">{p.phone}</Row>
        <Row label="Nationality">{p.nationality ?? '—'}</Row>
        <Row label="Telegram">
          {p.telegram ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-green-600/20 ring-inset">Linked</span>
              {p.telegram.username ? `@${p.telegram.username}` : [p.telegram.firstName, p.telegram.lastName].filter(Boolean).join(' ')}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Not linked</span>
          )}
        </Row>
        <Row label="Email notifications">
          <div className="flex items-start gap-3">
            <Switch id="email-notifications" checked={p.emailNotifications} disabled={prefs.isPending} onCheckedChange={(v) => prefs.mutate(v)} aria-label="Receive email notifications" />
            <label htmlFor="email-notifications" className="text-sm">
              {p.emailNotifications ? 'On: booking, payment and support updates are emailed to you' : 'Off: we will not email you'}
            </label>
          </div>
          {prefs.isError && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              Could not save your preference.
            </p>
          )}
        </Row>
        <Row label="Registered">{p.registeredAt ? formatDateTime(p.registeredAt) : '—'}</Row>
      </dl>
    </section>
  );
}

interface Trip {
  id: string;
  reference: string;
  pnr: string | null;
  ticketStatus: string;
  amountDue: string;
  currency: string;
  paymentDueDate: string | null;
  segments: Array<{ airline: string; flightNo: string; origin: string; destination: string; departAt: string; arriveAt: string; travelClass: string }>;
  passengers: Array<{ firstName: string; lastName: string }>;
}

function TripsPage() {
  const q = useQuery({ queryKey: ['portal', 'trips'], queryFn: () => portalFetch<Trip[]>('/portal/trips') });
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold text-navy">My trips</h1>
      {q.isLoading ? (
        <Skeleton aria-busy className="h-48 w-full rounded-xl" />
      ) : q.error ? (
        <ErrorState title="Could not load your trips" error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <div className="rounded-xl border bg-card shadow-card">
          <EmptyState icon={<Plane className="size-6" />} title="You have no trips yet" description="Your travel agent will add them here." />
        </div>
      ) : (
        <ul aria-label="My trips" className="space-y-4">
          {q.data.map((t) => (
            <li key={t.id} className="card-lift rounded-xl border bg-card p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-navy">{t.reference}</span>
                  {t.ticketStatus in TICKET_STATUS ? <StatusBadge value={t.ticketStatus as TicketStatus} table={TICKET_STATUS} /> : <span className="text-xs">{t.ticketStatus}</span>}
                </div>
                {t.pnr && <span className="text-sm text-muted-foreground">PNR <span className="font-mono">{t.pnr}</span></span>}
              </div>
              <ol className="mt-3 space-y-2">
                {t.segments.map((s, i) => (
                  <li key={i} className="rounded-lg bg-surface-muted p-3 text-sm">
                    <div className="font-medium">
                      {s.origin} → {s.destination} · {s.airline} {s.flightNo} · {s.travelClass}
                    </div>
                    <div className="text-muted-foreground">
                      {formatDateTime(s.departAt)} – {formatDateTime(s.arriveAt)}
                    </div>
                  </li>
                ))}
              </ol>
              <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="inline text-muted-foreground">Passengers: </dt>
                  <dd className="inline">{t.passengers.map((p) => `${p.firstName} ${p.lastName}`).join(', ') || '—'}</dd>
                </div>
                <div>
                  <dt className="inline text-muted-foreground">Amount due: </dt>
                  <dd className="inline font-medium">
                    {formatMoney(t.amountDue, t.currency)}
                    {t.paymentDueDate ? ` · due ${formatCalendarDate(t.paymentDueDate)}` : ''}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Times are Addis Ababa time (EAT).</p>
    </>
  );
}

function PortalNotFound() {
  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <EmptyState
        title="Page not found"
        action={
          <Button asChild>
            <Link to="/portal/login">Go to the customer portal</Link>
          </Button>
        }
      />
    </div>
  );
}

/** Everything under /portal/*, with its own auth provider. */
export default function PortalRoutes() {
  return (
    <PortalAuthProvider>
      <Routes>
        <Route path="login" element={<PortalLogin />} />
        <Route element={<RequireCustomer />}>
          <Route path="profile" element={<ProfilePage />} />
          <Route path="trips" element={<TripsPage />} />
          <Route path="messages" element={<PortalMessagesPage />} />
          <Route path="messages/:id" element={<PortalMessagesPage />} />
          <Route path="*" element={<Navigate to="/portal/profile" replace />} />
        </Route>
        <Route path="*" element={<PortalNotFound />} />
      </Routes>
    </PortalAuthProvider>
  );
}
