import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil } from 'lucide-react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { formatDateTime } from '@/lib/format';
import { PortalAuthProvider, usePortalAuth } from './PortalAuthProvider';
import { portalFetch } from './portalApi';

import ProfileEditForm from './ProfileEditForm';
import PortalShell from './PortalShell';
import PortalDashboardPage from './PortalDashboardPage';
import PortalBookingsPage from './PortalBookingsPage';
import PortalBookingDetailPage from './PortalBookingDetailPage';
import PortalInquiriesPage from './PortalInquiriesPage';
import PortalPassengersPage from './PortalPassengersPage';
import PortalPaymentsPage from './PortalPaymentsPage';
import PortalMessagesPage from './PortalMessagesPage';
import PortalSupportPage from './PortalSupportPage';
import PortalNotificationsPage from './PortalNotificationsPage';
import LoginPage from '../auth/LoginPage';
import { BRAND } from '@/lib/brand';

export const PORTAL_BRAND = BRAND;

function RequireCustomer() {
  const { status } = usePortalAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div aria-busy className="flex min-h-svh items-center justify-center gap-2 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-hidden /> Loading…
      </div>
    );
  }

  if (status === 'anonymous') {
    return <Navigate to="/portal/login" replace state={{ from: location.pathname }} />;
  }

  return <PortalShell />;
}

interface Profile {
  fullName: string;
  email: string | null;
  phone: string;
  nationality: string | null;
  address: string | null;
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
  const [editing, setEditing] = useState(false);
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
    <section aria-labelledby="profile-title" className="card-lift rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 id="profile-title" className="text-xl font-bold text-[#102A43]">
          My Profile
        </h1>
        {!editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="size-4" aria-hidden /> Edit email and address
          </Button>
        )}
      </div>
      {editing && <ProfileEditForm email={p.email} address={p.address} onClose={() => setEditing(false)} />}
      <dl className="mt-4 divide-y divide-slate-100">
        <Row label="Full name">{p.fullName}</Row>
        {!editing && <Row label="Email">{p.email ?? '—'}</Row>}
        <Row label="Phone">{p.phone}</Row>
        <Row label="Nationality">{p.nationality ?? '—'}</Row>
        {!editing && <Row label="Address">{p.address ? <span className="whitespace-pre-wrap">{p.address}</span> : '—'}</Row>}
        <Row label="Telegram">
          {p.telegram ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">Linked</span>
              {p.telegram.username ? `@${p.telegram.username}` : [p.telegram.firstName, p.telegram.lastName].filter(Boolean).join(' ')}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Not linked</span>
          )}
        </Row>
        <Row label="Email notifications">
          <div className="flex items-start gap-3">
            <Switch id="email-notifications" checked={p.emailNotifications} disabled={prefs.isPending} onCheckedChange={(v) => prefs.mutate(v)} aria-label="Receive email notifications" />
            <label htmlFor="email-notifications" className="text-sm text-slate-700">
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

function PortalNotFound() {
  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <EmptyState
        title="Page not found"
        action={
          <Button asChild>
            <Link to="/portal/dashboard">Go to the customer portal</Link>
          </Button>
        }
      />
    </div>
  );
}

/** Everything under /portal/*, with its own auth provider and scoped navigation. */
export default function PortalRoutes() {
  return (
    <PortalAuthProvider>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route element={<RequireCustomer />}>
          <Route index element={<Navigate to="/portal/dashboard" replace />} />
          <Route path="dashboard" element={<PortalDashboardPage />} />
          <Route path="bookings" element={<PortalBookingsPage />} />
          <Route path="bookings/:id" element={<PortalBookingDetailPage />} />
          <Route path="trips" element={<Navigate to="/portal/bookings" replace />} />
          <Route path="inquiries" element={<PortalInquiriesPage />} />
          <Route path="passengers" element={<PortalPassengersPage />} />
          <Route path="payments" element={<PortalPaymentsPage />} />
          <Route path="messages" element={<PortalMessagesPage />} />
          <Route path="messages/:id" element={<PortalMessagesPage />} />
          <Route path="support" element={<PortalSupportPage />} />
          <Route path="notifications" element={<PortalNotificationsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="*" element={<Navigate to="/portal/dashboard" replace />} />
        </Route>
        <Route path="*" element={<PortalNotFound />} />
      </Routes>
    </PortalAuthProvider>
  );
}
