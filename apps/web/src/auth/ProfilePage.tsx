import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/app/PageHeader';
import { ErrorState } from '@/components/app/States';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PERMISSIONS, type Area, type Role } from '@/lib/permissions';

interface Me {
  id: string;
  name: string;
  email: string;
  role: Role;
  lastLoginAt: string | null;
  createdAt: string;
}

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrator',
  MANAGER: 'Manager',
  SALES_AGENT: 'Sales agent',
  SUPPORT_AGENT: 'Support agent',
  FINANCE_OFFICER: 'Finance officer',
};
const AREA_LABEL: Partial<Record<Area, string>> = {
  CUSTOMERS: 'Customers',
  INQUIRIES: 'Inquiries',
  SALES: 'Sales',
  PAYMENTS: 'Payments',
  SUPPORT: 'Support cases',
  CONVERSATIONS: 'Agent inbox',
};
const ACTION_LABEL: Record<string, string> = { CREATE: 'create', READ: 'view', UPDATE: 'edit', DELETE: 'delete' };
const initials = (name = '') => (name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('') || '?').toUpperCase();

/** Your own account, read-only (there is no "edit my profile" endpoint); password change is linked. */
export default function ProfilePage() {
  const { data: me, isPending, isError, error, refetch } = useQuery({ queryKey: ['auth', 'me'], queryFn: ({ signal }) => apiFetch<Me>('/auth/me', { signal }) });

  return (
    <>
      <PageHeader
        title="My profile"
        subtitle="Your account and what your role allows. Ask an administrator to change your name, e-mail or role."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'My profile' }]}
        actions={
          <Button asChild variant="outline">
            <Link to="/change-password">
              <KeyRound className="size-4" /> Change password
            </Link>
          </Button>
        }
      />
      {isError ? (
        <div className="rounded-xl border bg-card shadow-card">
          <ErrorState title="Could not load your profile" error={error} onRetry={() => refetch()} />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
          <section aria-busy={isPending || undefined} className="rounded-xl border bg-card p-6 shadow-card">
            {isPending || !me ? (
              <div className="space-y-3">
                <Skeleton className="size-16 rounded-full" />
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-56" />
              </div>
            ) : (
              <>
                <Avatar className="size-16">
                  <AvatarFallback className="bg-primary text-lg font-semibold text-primary-foreground">{initials(me.name)}</AvatarFallback>
                </Avatar>
                <h2 className="mt-4 text-xl font-semibold text-navy">{me.name}</h2>
                <dl className="mt-4 grid gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Email</dt>
                    <dd className="font-medium break-all">{me.email}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Role</dt>
                    <dd className="font-medium">{ROLE_LABEL[me.role] ?? me.role}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Last sign-in</dt>
                    <dd className="font-medium">{formatDateTime(me.lastLoginAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Account created</dt>
                    <dd className="font-medium">{formatDateTime(me.createdAt)}</dd>
                  </div>
                </dl>
              </>
            )}
          </section>
          <section className="rounded-xl border bg-card p-6 shadow-card">
            <h2 className="text-lg font-semibold text-navy">What you can do</h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">Set by your role. The system checks every action, whatever the screen shows.</p>
            {me && (
              <ul className="divide-y">
                {(Object.keys(AREA_LABEL) as Area[]).map((area) => {
                  const actions = PERMISSIONS[me.role][area].filter((a) => a in ACTION_LABEL);
                  return (
                    <li key={area} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <span className="font-medium">{AREA_LABEL[area]}</span>
                      <span className="text-sm text-muted-foreground">{actions.length ? actions.map((a) => ACTION_LABEL[a]).join(', ') : 'no access'}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
