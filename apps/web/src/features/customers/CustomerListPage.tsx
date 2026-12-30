import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Crown, Eye, Pencil, Phone, Plus, RefreshCw, Send, Trash2, UserCheck, UserPlus, Users } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { DataTable } from '@/components/app/DataTable';
import { DatePicker } from '@/components/app/DatePickers';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { EmptyState } from '@/components/app/States';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { errorText } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { CUSTOMER_AGENT_ROLES, canCustomers, isManagerial } from '@/lib/permissions';
import { useStaff } from '../shared/records';
import { cn } from '@/lib/utils';
import { useCustomerStats, useCustomers, useDeleteCustomer } from './api';
import { currentSort, DEFAULT_PAGE_SIZE, hasActiveFilters, PAGE_SIZES, parseListParams, toSearchParams } from './listParams';
import type { CustomerListItem, CustomerListParams } from './types';

const ANY = '__any';
const STATUS = [
  { value: ANY, label: 'All statuses' },
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
];
const TYPE = [
  { value: ANY, label: 'All types' },
  { value: 'VIP', label: 'VIP' },
  { value: 'REGULAR', label: 'Regular' },
];
const TELEGRAM = [
  { value: ANY, label: 'Telegram: any' },
  { value: 'true', label: 'Linked' },
  { value: 'false', label: 'Not linked' },
];
const TRAVEL = [
  { value: ANY, label: 'Travel: any' },
  { value: 'true', label: 'Has upcoming trip' },
  { value: 'false', label: 'No upcoming trip' },
];

// Muted, brand-consistent avatar tones (not a rainbow).
const AVATAR_TONES = ['#123b72', '#1d5a9e', '#0e7490', '#4c5d7a', '#9a3412', '#3f6b5a'];
export const avatarTone = (name: string) => AVATAR_TONES[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length];
export const initials = (name: string) => {
  const p = name.trim().split(/\s+/);
  return (p.length >= 2 ? `${p[0][0]}${p[1][0]}` : name.slice(0, 2)).toUpperCase();
};
const shortId = (id: string) => `CUS-${id.slice(0, 6).toUpperCase()}`;

export function StatusPill({ active }: { active: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', active ? 'bg-green-50 text-green-700 ring-green-600/20' : 'bg-slate-100 text-slate-600 ring-slate-500/20')}>
      <span className={cn('size-1.5 rounded-full', active ? 'bg-green-600' : 'bg-slate-400')} aria-hidden />
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}

function TypePill({ type }: { type: CustomerListItem['customerType'] }) {
  return type === 'VIP' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-800 ring-1 ring-orange-600/25 ring-inset">
      <Crown className="size-3" aria-hidden /> VIP
    </span>
  ) : (
    <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-500/20 ring-inset">Regular</span>
  );
}

function Person({ c }: { c: CustomerListItem }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-9">
        <AvatarFallback className="text-xs font-semibold text-white" style={{ background: avatarTone(c.fullName) }}>
          {initials(c.fullName)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <Link to={`/customers/${c.id}`} className="block truncate font-semibold text-navy hover:underline">
          {c.fullName}
        </Link>
        <div className="text-xs text-muted-foreground">{shortId(c.id)}</div>
      </div>
    </div>
  );
}

/** Row delete: administrators only; a customer with sales cannot be deleted (the API refuses it too). */
function RowDelete({ c }: { c: CustomerListItem }) {
  const del = useDeleteCustomer(c.id);
  const confirm = useConfirm();
  const hasSales = c._count.sales > 0;
  const run = async () => {
    const yes = await confirm({
      title: `Permanently delete ${c.fullName}?`,
      description: 'This also removes their inquiries, support cases, notifications and Telegram link. It cannot be undone. Deactivate instead if you only want to hide them.',
      confirmText: 'Delete permanently',
      destructive: true,
    });
    if (!yes) return;
    try {
      await del.mutateAsync();
      toast.success('Customer deleted');
    } catch (e) {
      toast.error(errorText(e, 'Could not delete this customer.'));
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Button variant="ghost" size="icon" className="size-8 text-destructive hover:text-destructive" disabled={hasSales || del.isPending} aria-label={`Delete ${c.fullName}`} onClick={run}>
            <Trash2 className="size-4" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{hasSales ? 'Has sales: deactivate instead of deleting' : 'Delete'}</TooltipContent>
    </Tooltip>
  );
}

export default function CustomerListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const canCreate = canCustomers(user?.role, 'CREATE');
  const canUpdate = canCustomers(user?.role, 'UPDATE');
  const canDelete = canCustomers(user?.role, 'DELETE');

  const { data, isPending, isFetching, isError, error, refetch } = useCustomers(params);
  // Admins and managers can filter by any agent (they can list staff); everyone else gets "mine" / "unassigned".
  const { staff: agents } = useStaff(isManagerial(user?.role) ? CUSTOMER_AGENT_ROLES : []);
  const agentOptions = [
    { value: ANY, label: 'All agents' },
    { value: 'me', label: 'Assigned to me' },
    { value: 'unassigned', label: 'Unassigned' },
    ...agents.map((a) => ({ value: a.id, label: a.name })),
  ];
  const stats = useCustomerStats();
  const s = stats.data;

  const update = (patch: Partial<CustomerListParams>, resetPage = true) =>
    setSearchParams(toSearchParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });
  const sort = currentSort(params.sort);
  const filtered = hasActiveFilters(params);

  const columns: ColumnDef<CustomerListItem>[] = [
    { id: 'fullName', header: 'Customer', enableSorting: true, cell: ({ row }) => <Person c={row.original} /> },
    {
      id: 'phone',
      header: 'Contact',
      enableSorting: true,
      cell: ({ row }) => (
        <div className="leading-snug">
          <div className="flex items-center gap-1.5 font-medium">
            <Phone className="size-3.5 text-muted-foreground" aria-hidden /> {row.original.phone}
          </div>
          <div className="max-w-56 truncate text-sm text-muted-foreground">{row.original.email ?? '–'}</div>
        </div>
      ),
    },
    { id: 'nationality', header: 'Country', enableSorting: false, cell: ({ row }) => row.original.nationality ?? <span className="text-muted-foreground">–</span> },
    { id: 'type', header: 'Type', enableSorting: false, cell: ({ row }) => <TypePill type={row.original.customerType} /> },
    {
      id: 'agent',
      header: 'Agent',
      enableSorting: false,
      cell: ({ row }) => {
        const a = row.original.assignedAgent;
        if (!a) return <span className="text-sm text-muted-foreground">Unassigned</span>;
        return <span className="text-sm font-medium">{a.id === user?.id ? 'You' : a.name}</span>;
      },
    },
    { id: 'bookings', header: 'Bookings', enableSorting: false, meta: { align: 'center' }, cell: ({ row }) => <span className="font-semibold tabular-nums">{row.original._count.sales}</span> },
    {
      id: 'telegram',
      header: 'Telegram',
      enableSorting: false,
      cell: ({ row }) => {
        const active = row.original.telegramChats.find((t) => t.status === 'active');
        return active ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 ring-1 ring-sky-600/20 ring-inset">
            <Send className="size-3" aria-hidden /> {active.username ? `@${active.username}` : 'Linked'}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Not linked</span>
        );
      },
    },
    { id: 'createdAt', header: 'Registered', enableSorting: true, cell: ({ row }) => <span className="text-sm text-muted-foreground">{formatDate(row.original.createdAt)}</span> },
    { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill active={row.original.isActive} /> },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) => {
        const c = row.original;
        return (
          <div className="inline-flex items-center gap-0.5">
            <Button asChild variant="ghost" size="icon" className="size-8" aria-label={`View ${c.fullName}`}>
              <Link to={`/customers/${c.id}`}>
                <Eye className="size-4" />
              </Link>
            </Button>
            {canUpdate && (
              <Button asChild variant="ghost" size="icon" className="size-8" aria-label={`Edit ${c.fullName}`}>
                <Link to={`/customers/${c.id}/edit`}>
                  <Pencil className="size-4" />
                </Link>
              </Button>
            )}
            {canDelete && <RowDelete c={c} />}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle="Everyone you serve, their trips and their Telegram channel, in one place."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Customers' }]}
        actions={
          <>
            <Button
              variant="outline"
              size="icon"
              aria-label="Refresh customers"
              onClick={() => {
                refetch();
                stats.refetch();
              }}
            >
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={() => navigate('/customers/new')}>
                <Plus className="size-4" /> Add customer
              </Button>
            )}
          </>
        }
      />

      <section aria-label="Customer statistics" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total customers" value={s?.total.toLocaleString()} icon={<Users className="size-5" />} />
        <StatCard label="Active customers" value={s?.active.toLocaleString()} tone="success" icon={<UserCheck className="size-5" />} />
        <StatCard label="New this month" value={s?.newThisMonth.toLocaleString()} tone="sky" icon={<UserPlus className="size-5" />} />
        <StatCard label="VIP customers" value={s?.vip.toLocaleString()} hint={s ? `${s.vipMinSales}+ bookings` : undefined} tone="accent" icon={<Crown className="size-5" />} />
      </section>
      {stats.isError && <p className="mb-4 text-sm text-warning">Statistics are unavailable right now.</p>}

      <FilterBar
        search={{ value: params.q ?? '', onChange: (q) => update({ q: q || undefined }), placeholder: 'Search name, phone, email, passport or Telegram' }}
        onClear={() => setSearchParams(new URLSearchParams(), { replace: true })}
        canClear={filtered || !!params.sort}
      >
        <FilterSelect label="Status" value={params.isActive} options={STATUS} onChange={(v) => update({ isActive: v as CustomerListParams['isActive'] })} />
        <FilterSelect label="Customer type" value={params.customerType} options={TYPE} onChange={(v) => update({ customerType: v as CustomerListParams['customerType'] })} />
        <FilterSelect label="Account agent" value={params.assignedAgentId} options={agentOptions} onChange={(v) => update({ assignedAgentId: v })} />
        <CountryFilter value={params.nationality} onChange={(v) => update({ nationality: v })} />
        <FilterSelect label="Telegram" value={params.hasTelegram} options={TELEGRAM} onChange={(v) => update({ hasTelegram: v as CustomerListParams['hasTelegram'] })} />
        <FilterSelect label="Upcoming travel" value={params.hasUpcomingTravel} options={TRAVEL} onChange={(v) => update({ hasUpcomingTravel: v as CustomerListParams['hasUpcomingTravel'] })} />
        <DatePicker id="created-from" placeholder="Registered from" value={params.createdFrom} onChange={(v) => update({ createdFrom: v })} />
        <DatePicker id="created-to" placeholder="Registered to" value={params.createdTo} min={params.createdFrom} onChange={(v) => update({ createdTo: v })} />
      </FilterBar>

      <DataTable<CustomerListItem>
        label="Customers"
        columns={columns}
        data={data?.data}
        total={data?.total ?? 0}
        page={data?.page ?? params.page ?? 1}
        pageSize={params.pageSize ?? DEFAULT_PAGE_SIZE}
        pageSizes={PAGE_SIZES}
        sorting={[{ id: sort.field, desc: sort.order === 'desc' }]}
        onChange={(q) =>
          update(
            {
              ...(q.sort !== undefined ? { sort: q.sort } : {}),
              ...(q.pageSize !== undefined ? { pageSize: q.pageSize === DEFAULT_PAGE_SIZE ? undefined : q.pageSize } : {}),
              page: q.page && q.page > 1 ? q.page : undefined,
            },
            false,
          )
        }
        loading={isPending || isFetching}
        error={isError ? error : undefined}
        onRetry={() => refetch()}
        getRowHref={(c) => `/customers/${c.id}`}
        empty={
          filtered ? (
            <EmptyState
              title="No customers match these filters"
              description="Try a different search or clear the filters."
              action={
                <Button variant="outline" onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No customers yet"
              action={
                canCreate && (
                  <Button onClick={() => navigate('/customers/new')}>
                    <Plus className="size-4" /> Add the first customer
                  </Button>
                )
              }
            />
          )
        }
        mobileCard={(c) => (
          <div className="flex items-start justify-between gap-3">
            <Person c={c} />
            <div className="flex shrink-0 flex-col items-end gap-1">
              <StatusPill active={c.isActive} />
              <span className="text-xs text-muted-foreground">{c.phone}</span>
            </div>
          </div>
        )}
      />
    </>
  );
}

/** Country is free text: typed, then sent after a pause (like the search box). */
function CountryFilter({ value, onChange }: { value?: string; onChange: (v?: string) => void }) {
  return (
    <Input
      aria-label="Country"
      placeholder="Country"
      defaultValue={value ?? ''}
      key={value ?? ''}
      maxLength={100}
      onBlur={(e) => e.target.value.trim() !== (value ?? '') && onChange(e.target.value.trim() || undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
