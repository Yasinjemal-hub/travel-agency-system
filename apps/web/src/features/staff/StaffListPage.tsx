import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { KeyRound, Plus, RefreshCw, ShieldCheck, UserCheck, Users, UserX } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { EmptyState } from '@/components/app/States';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDateTime } from '@/lib/format';
import { can, type Role } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import Forbidden from '@/layout/Forbidden';
import { avatarTone, initials, StatusPill } from '../customers/CustomerListPage';
import { useAllStaff } from './api';
import { RolePermissions } from './RolePermissions';
import { filterStaff, ROLE_LABEL, ROLES, type StaffFilter, type StaffUser } from './staffForm';

const PAGE_SIZE = 20;
const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));
const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

export function RolePill({ role }: { role: Role }) {
  const tone =
    role === 'ADMIN'
      ? 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
      : role === 'MANAGER'
        ? 'bg-sky-50 text-sky-800 ring-sky-600/20'
        : role === 'FINANCE_OFFICER'
          ? 'bg-amber-50 text-amber-800 ring-amber-600/25'
          : 'bg-slate-100 text-slate-700 ring-slate-500/20';
  return <span className={cn('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tone)}>{ROLE_LABEL[role] ?? role}</span>;
}

export function StaffAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar className={cn('size-9', className)}>
      <AvatarFallback className="text-xs font-semibold text-white" style={{ background: avatarTone(name) }}>
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

function Person({ u, me }: { u: StaffUser; me: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <StaffAvatar name={u.name} />
      <div className="min-w-0">
        <Link to={`/staff/${u.id}`} className="block truncate font-semibold text-navy hover:underline">
          {u.name}
          {me && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}
        </Link>
        <div className="truncate text-sm text-muted-foreground">{u.email}</div>
      </div>
    </div>
  );
}

export default function StaffListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const canRead = can(user?.role, 'USERS_AUDIT', 'READ');
  const canCreate = can(user?.role, 'USERS_AUDIT', 'CREATE');
  const { data, isPending, isFetching, isError, error, refetch } = useAllStaff(canRead);

  const filter: StaffFilter = {
    q: sp.get('q') ?? undefined,
    role: (sp.get('role') as Role | null) ?? undefined,
    status: (sp.get('status') as StaffFilter['status'] | null) ?? undefined,
  };
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const filtered = useMemo(() => filterStaff(data ?? [], filter), [data, filter.q, filter.role, filter.status]);
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const hasFilters = !!(filter.q || filter.role || filter.status);

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };

  if (!canRead) return <Forbidden message="Staff management is restricted to administrators and managers. You are not allowed to open it." />;

  const all = data ?? [];
  const columns: ColumnDef<StaffUser>[] = [
    { id: 'name', header: 'Staff member', cell: ({ row }) => <Person u={row.original} me={row.original.id === user?.id} /> },
    { id: 'role', header: 'Role', cell: ({ row }) => <RolePill role={row.original.role} /> },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill active={row.original.isActive} />
          {row.original.mustChangePassword && row.original.isActive && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/25 ring-inset">
              <KeyRound className="size-3" aria-hidden /> Temporary password
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'lastLogin',
      header: 'Last sign-in',
      cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.lastLoginAt ? formatDateTime(row.original.lastLoginAt) : 'Never'}</span>,
    },
    { id: 'createdAt', header: 'Added', cell: ({ row }) => <span className="text-sm text-muted-foreground">{formatDateTime(row.original.createdAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle={canCreate ? 'Accounts for everyone who works in the agency: roles, access and passwords.' : 'Everyone who works in the agency and what their role can do. Read-only for your role.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Staff' }]}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh staff" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={() => navigate('/staff/new')}>
                <Plus className="size-4" /> Add staff member
              </Button>
            )}
          </>
        }
      />

      <section aria-label="Staff statistics" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Staff accounts" value={data ? all.length.toLocaleString() : undefined} icon={<Users className="size-5" />} />
        <StatCard label="Active" value={data ? all.filter((u) => u.isActive).length.toLocaleString() : undefined} tone="success" icon={<UserCheck className="size-5" />} />
        <StatCard label="Inactive" value={data ? all.filter((u) => !u.isActive).length.toLocaleString() : undefined} tone="sky" icon={<UserX className="size-5" />} />
        <StatCard label="Administrators" value={data ? all.filter((u) => u.role === 'ADMIN').length.toLocaleString() : undefined} tone="accent" icon={<ShieldCheck className="size-5" />} />
      </section>

      <Tabs defaultValue="people">
        <TabsList className="mb-4">
          <TabsTrigger value="people">Staff members</TabsTrigger>
          <TabsTrigger value="roles">Role permissions</TabsTrigger>
        </TabsList>

        <TabsContent value="people">
          <FilterBar
            search={{ value: filter.q ?? '', onChange: (q) => set({ q: q || undefined }), placeholder: 'Search staff by name or email' }}
            onClear={() => setSp(new URLSearchParams(), { replace: true })}
            canClear={hasFilters}
          >
            <FilterSelect label="Role" value={filter.role} options={ROLE_OPTIONS} anyLabel="All roles" onChange={(v) => set({ role: v })} />
            <FilterSelect label="Status" value={filter.status} options={STATUS_OPTIONS} anyLabel="All statuses" onChange={(v) => set({ status: v })} />
          </FilterBar>

          <DataTable<StaffUser>
            label="Staff"
            columns={columns}
            data={data ? rows : undefined}
            total={filtered.length}
            page={page}
            pageSize={PAGE_SIZE}
            pageSizes={[PAGE_SIZE]}
            sorting={[]}
            onChange={(q) => set({ page: q.page && q.page > 1 ? String(q.page) : undefined })}
            loading={isPending || isFetching}
            error={isError ? error : undefined}
            onRetry={() => refetch()}
            getRowHref={(u) => `/staff/${u.id}`}
            empty={
              <EmptyState
                title={hasFilters ? 'No staff match these filters' : 'No staff accounts yet'}
                action={
                  hasFilters ? (
                    <Button variant="outline" onClick={() => setSp(new URLSearchParams(), { replace: true })}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            }
            mobileCard={(u) => (
              <div className="flex items-start justify-between gap-3">
                <Person u={u} me={u.id === user?.id} />
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <RolePill role={u.role} />
                  <StatusPill active={u.isActive} />
                </div>
              </div>
            )}
          />
        </TabsContent>

        <TabsContent value="roles">
          <RolePermissions />
        </TabsContent>
      </Tabs>
    </>
  );
}
