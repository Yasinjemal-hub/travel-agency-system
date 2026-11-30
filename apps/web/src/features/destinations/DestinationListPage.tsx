import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { MapPin, Pencil, Plus, Power, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { errorText } from '@/lib/errors';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { StatusPill } from '../customers/CustomerListPage';
import { useDestinations, useSetDestinationStatus } from './api';
import { DestinationFormDialog } from './DestinationFormDialog';
import type { Destination } from './destinationForm';

const DEFAULT_PAGE_SIZE = 25;
const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
];

function Code({ d }: { d: Destination }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-9 w-12 shrink-0 place-items-center rounded-lg bg-primary/10 font-mono text-sm font-bold tracking-wide text-primary">{d.iataCode}</span>
      <div className="min-w-0">
        <div className="truncate font-semibold text-navy">{d.name}</div>
        <div className="text-xs text-muted-foreground">{d.icaoCode ? `ICAO ${d.icaoCode}` : 'No ICAO code'}</div>
      </div>
    </div>
  );
}

function StatusToggle({ d }: { d: Destination }) {
  const set = useSetDestinationStatus();
  const confirm = useConfirm();
  const run = async () => {
    if (d.isActive) {
      const yes = await confirm({
        title: `Deactivate ${d.iataCode}?`,
        description: 'Staff can no longer pick it for new inquiries and bookings. Existing records keep it.',
        confirmText: 'Deactivate',
        destructive: true,
      });
      if (!yes) return;
    }
    try {
      await set.mutateAsync({ id: d.id, isActive: !d.isActive });
      toast.success(d.isActive ? 'Destination deactivated' : 'Destination activated', { description: `${d.iataCode} · ${d.name}` });
    } catch (e) {
      toast.error(errorText(e, 'Could not change the status.'));
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn('size-8', d.isActive ? 'text-destructive hover:text-destructive' : 'text-success hover:text-success')}
          disabled={set.isPending}
          aria-label={`${d.isActive ? 'Deactivate' : 'Activate'} ${d.name}`}
          onClick={run}
        >
          <Power className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{d.isActive ? 'Deactivate' : 'Activate'}</TooltipContent>
    </Tooltip>
  );
}

export default function DestinationListPage() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const canCreate = can(user?.role, 'AIRPORTS', 'CREATE');
  const canUpdate = can(user?.role, 'AIRPORTS', 'UPDATE');
  const [editing, setEditing] = useState<Destination | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const q = sp.get('q') ?? undefined;
  const status = sp.get('status') ?? undefined;
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const pageSize = Number(sp.get('pageSize')) || DEFAULT_PAGE_SIZE;
  // Only administrators see inactive airports; for everyone else the API returns active ones only.
  const { data, isPending, isFetching, isError, error, refetch } = useDestinations({
    page,
    pageSize,
    q,
    isActive: canUpdate && status ? status === 'true' : undefined,
  });

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };
  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const hasFilters = !!(q || status);

  const columns: ColumnDef<Destination>[] = [
    { id: 'airport', header: 'Airport', cell: ({ row }) => <Code d={row.original} /> },
    {
      id: 'place',
      header: 'City',
      cell: ({ row }) => (
        <div className="leading-snug">
          <div className="font-medium">{row.original.city}</div>
          <div className="text-sm text-muted-foreground">
            {row.original.country}
            {row.original.countryCode ? ` (${row.original.countryCode})` : ''}
          </div>
        </div>
      ),
    },
    { id: 'timezone', header: 'Time zone', cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.timezone ?? '–'}</span> },
    { id: 'status', header: 'Status', cell: ({ row }) => <StatusPill active={row.original.isActive} /> },
    ...(canUpdate
      ? [
          {
            id: 'actions',
            header: () => <span className="sr-only">Actions</span>,
            meta: { align: 'right' },
            cell: ({ row }) => (
              <div className="inline-flex items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`Edit ${row.original.name}`}
                  onClick={() => {
                    setEditing(row.original);
                    setDialogOpen(true);
                  }}
                >
                  <Pencil className="size-4" />
                </Button>
                <StatusToggle d={row.original} />
              </div>
            ),
          } satisfies ColumnDef<Destination>,
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Destinations"
        subtitle={canUpdate ? 'Airports staff choose from on inquiries and bookings. Deactivate one to stop it being offered.' : 'Airports staff choose from on inquiries and bookings. Only administrators can change this list.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Destinations' }]}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh destinations" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={openNew}>
                <Plus className="size-4" /> Add destination
              </Button>
            )}
          </>
        }
      />

      <FilterBar
        search={{ value: q ?? '', onChange: (v) => set({ q: v || undefined }), placeholder: 'Search destinations by code, name, city or country' }}
        onClear={() => setSp(new URLSearchParams(), { replace: true })}
        canClear={hasFilters}
      >
        {canUpdate && <FilterSelect label="Status" value={status} options={STATUS_OPTIONS} anyLabel="All statuses" onChange={(v) => set({ status: v })} />}
      </FilterBar>

      <DataTable<Destination>
        label="Destinations"
        columns={columns}
        data={data?.data}
        total={data?.total ?? 0}
        page={data?.page ?? page}
        pageSize={pageSize}
        pageSizes={[25, 50, 100]}
        sorting={[]}
        onChange={(c) =>
          set({
            page: c.page && c.page > 1 ? String(c.page) : undefined,
            ...(c.pageSize !== undefined ? { pageSize: c.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(c.pageSize) } : {}),
          })
        }
        loading={isPending || isFetching}
        error={isError ? error : undefined}
        onRetry={() => refetch()}
        empty={
          <EmptyState
            icon={<MapPin className="size-6" />}
            title={hasFilters ? 'No destinations match' : 'No destinations yet'}
            description={hasFilters ? 'Try another code, city or country.' : undefined}
            action={
              hasFilters ? (
                <Button variant="outline" onClick={() => setSp(new URLSearchParams(), { replace: true })}>
                  Clear filters
                </Button>
              ) : canCreate ? (
                <Button onClick={openNew}>
                  <Plus className="size-4" /> Add the first destination
                </Button>
              ) : undefined
            }
          />
        }
        mobileCard={(d) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Code d={d} />
              <p className="mt-1.5 text-sm text-muted-foreground">
                {d.city}, {d.country}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <StatusPill active={d.isActive} />
              {canUpdate && (
                <div className="flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Edit ${d.name}`}
                    onClick={() => {
                      setEditing(d);
                      setDialogOpen(true);
                    }}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <StatusToggle d={d} />
                </div>
              )}
            </div>
          </div>
        )}
      />

      {canCreate && <DestinationFormDialog open={dialogOpen} onOpenChange={setDialogOpen} destination={editing} />}
    </>
  );
}
