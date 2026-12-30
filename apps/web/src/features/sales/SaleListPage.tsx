import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, RefreshCw, Wallet } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { DatePicker } from '@/components/app/DatePickers';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatCalendarDate, formatMoney, isoToEatParts } from '@/lib/format';
import { fromSortParam, readListQuery, writeListQuery } from '@/lib/listQuery';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { useSales, type SaleListItem, type SaleListParams } from './api';

const PAGE_SIZE = 20;
const KEYS = ['q', 'status', 'salesAgentId', 'saleDateFrom', 'saleDateTo', 'issuedFrom', 'issuedTo', 'confirmed', 'sort', 'page', 'pageSize'] as const;
const STATUS_OPTIONS = (Object.keys(TICKET_STATUS) as TicketStatus[]).map((s) => ({ value: s, label: TICKET_STATUS[s].label }));

function PaymentDue({ s }: { s: SaleListItem }) {
  if (!s.paymentDueDate) return <span className="text-muted-foreground">—</span>;
  const today = isoToEatParts(new Date().toISOString()).date;
  const late = s.paymentDueDate.slice(0, 10) < today && (s.ticketStatus === 'RESERVED' || s.ticketStatus === 'PAYMENT_PENDING');
  return (
    <span className={cn(late && 'font-semibold text-destructive')}>
      {formatCalendarDate(s.paymentDueDate)}
      {late ? ' · overdue' : ''}
    </span>
  );
}

export default function SaleListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readListQuery<SaleListParams>(sp, KEYS, ['page', 'pageSize']), [sp]);
  const canCreate = can(user?.role, 'SALES', 'CREATE');
  const isAgent = user?.role === 'SALES_AGENT';
  const pageSize = params.pageSize ?? PAGE_SIZE;
  const { data, isPending, isFetching, isError, error, refetch } = useSales({ ...params, pageSize });

  const update = (patch: Partial<SaleListParams>, resetPage = true) =>
    setSp(writeListQuery({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });
  const filtered = !!(params.q || params.status || params.salesAgentId || params.saleDateFrom || params.saleDateTo || params.issuedFrom || params.issuedTo || params.confirmed);

  const columns: ColumnDef<SaleListItem>[] = [
    {
      id: 'saleDate',
      header: 'Sale',
      enableSorting: true,
      cell: ({ row: { original: s } }) => (
        <div>
          <Link to={`/sales/${s.id}`} className="font-semibold text-primary hover:underline">
            {s.reference}
          </Link>
          <div className="text-xs text-muted-foreground">
            {formatCalendarDate(s.saleDate)}
            {s.pnr ? ` · PNR ${s.pnr}` : ''}
          </div>
        </div>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row: { original: s } }) => (
        <div className="min-w-0">
          <Link to={`/customers/${s.customer.id}`} className="block max-w-56 truncate hover:underline">
            {s.customer.fullName}
          </Link>
          <div className="text-xs text-muted-foreground">{s.customer.phone}</div>
        </div>
      ),
    },
    { id: 'status', header: 'Status', cell: ({ row: { original: s } }) => <StatusBadge value={s.ticketStatus} table={TICKET_STATUS} /> },
    {
      id: 'amountDue',
      header: 'Amount due',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row: { original: s } }) => <span className="font-semibold tabular-nums">{formatMoney(s.amountDue, s.currency)}</span>,
    },
    { id: 'paymentDueDate', header: 'Payment due', cell: ({ row: { original: s } }) => <PaymentDue s={s} /> },
    { id: 'agent', header: 'Agent', cell: ({ row: { original: s } }) => s.salesAgent?.name ?? <span className="text-muted-foreground">—</span> },
    { id: 'pax', header: 'Pax', meta: { align: 'center' }, cell: ({ row: { original: s } }) => <span className="tabular-nums">{s._count.passengers}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Sales"
        subtitle={isAgent ? 'Your bookings and what is still owed on them.' : 'Bookings, their payment status and what is still owed.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales' }]}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh sales" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={() => navigate('/sales/new')}>
                    <Plus className="size-4" /> New sale
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="max-w-64">For a booking that did not start as an inquiry. Most sales are created from an inquiry.</TooltipContent>
              </Tooltip>
            )}
          </>
        }
      />

      {!!data?.totalsByCurrency?.length && (
        <section aria-label="Totals" className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {data.totalsByCurrency.map((t) => (
            <StatCard
              key={t.currency}
              label={`${filtered ? 'Matching sales' : 'All sales'} in ${t.currency}`}
              value={formatMoney(t.amountDue, t.currency)}
              hint={`${t.count} sale${t.count === 1 ? '' : 's'} · amount due before payments`}
              icon={<Wallet className="size-5" />}
            />
          ))}
        </section>
      )}

      <FilterBar
        search={{ value: params.q ?? '', onChange: (q) => update({ q: q || undefined }), placeholder: 'Search reference, PNR, customer name or phone' }}
        onClear={() => setSp(new URLSearchParams(), { replace: true })}
        canClear={filtered}
      >
        <FilterSelect label="Status" anyLabel="All statuses" value={params.status} options={STATUS_OPTIONS} onChange={(v) => update({ status: v as TicketStatus | undefined })} />
        {!isAgent && <FilterSelect label="Sales agent" anyLabel="Any agent" value={params.salesAgentId} options={[{ value: 'me', label: 'My sales' }]} onChange={(v) => update({ salesAgentId: v })} />}
        <DatePicker id="sold-from" placeholder="Sold from" value={params.saleDateFrom} onChange={(v) => update({ saleDateFrom: v })} />
        <DatePicker id="sold-to" placeholder="Sold to" value={params.saleDateTo} min={params.saleDateFrom} onChange={(v) => update({ saleDateTo: v })} />
      </FilterBar>

      <DataTable<SaleListItem>
        label="Sales"
        columns={columns}
        data={data?.data}
        total={data?.total ?? 0}
        page={data?.page ?? 1}
        pageSize={pageSize}
        sorting={fromSortParam(params.sort, 'createdAt:desc')}
        onChange={(q) =>
          update(
            {
              ...(q.sort !== undefined ? { sort: q.sort } : {}),
              ...(q.pageSize ? { pageSize: q.pageSize === PAGE_SIZE ? undefined : q.pageSize } : {}),
              page: q.page && q.page > 1 ? q.page : undefined,
            },
            false,
          )
        }
        loading={isPending || isFetching}
        error={isError ? error : undefined}
        onRetry={() => refetch()}
        getRowHref={(s) => `/sales/${s.id}`}
        empty={<EmptyState title={filtered ? 'No sales match these filters' : 'No sales yet'} description={filtered ? undefined : 'Convert an inquiry to create one.'} />}
        mobileCard={(s) => (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <Link to={`/sales/${s.id}`} className="font-semibold text-primary">
                {s.reference}
              </Link>
              <StatusBadge value={s.ticketStatus} table={TICKET_STATUS} />
            </div>
            <div className="truncate text-sm">{s.customer.fullName}</div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold tabular-nums">{formatMoney(s.amountDue, s.currency)}</span>
              <span className="text-muted-foreground">
                Due <PaymentDue s={s} />
              </span>
            </div>
          </div>
        )}
      />
    </>
  );
}
