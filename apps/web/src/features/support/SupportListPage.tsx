import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, RefreshCw } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatusBadge, toneClass } from '@/components/app/StatusBadge';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { CASE_PRIORITY, CASE_STATUS, type CasePriority, type CaseStatus } from '@/lib/workflow';
import { useCases, useCategories, type CaseListItem, type CaseListParams } from './api';
import { readCaseQuery, writeCaseQuery, type CaseView } from './caseForm';

const PAGE_SIZE = 20;
const VIEW_OPTIONS = [
  { value: 'true', label: 'Open cases' },
  { value: 'false', label: 'Resolved & closed' },
  { value: 'all', label: 'All cases' },
];
const STATUS_OPTIONS = (Object.keys(CASE_STATUS) as CaseStatus[]).map((s) => ({ value: s, label: CASE_STATUS[s].label }));
const PRIORITY_OPTIONS = (Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label }));

export default function SupportListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { params, view } = useMemo(() => readCaseQuery(sp), [sp]);
  const canCreate = can(user?.role, 'SUPPORT', 'CREATE');
  const categories = useCategories();
  const pageSize = params.pageSize ?? PAGE_SIZE;
  const { data, isPending, isFetching, isError, error, refetch } = useCases({ ...params, pageSize });

  const update = (patch: Partial<CaseListParams>, nextView: CaseView = view, resetPage = true) => {
    const { open: _ignored, ...rest } = { ...params, ...patch, ...(resetPage ? { page: undefined } : {}) };
    setSp(writeCaseQuery(rest, nextView), { replace: true });
  };
  const filtered = !!(params.q || params.status || params.priority || params.categoryId || params.assignedTo || params.escalated || view !== 'true');

  const columns: ColumnDef<CaseListItem>[] = [
    {
      id: 'caseNumber',
      header: 'Case',
      enableSorting: true,
      cell: ({ row: { original: c } }) => (
        <div className="max-w-80 min-w-0">
          <Link to={`/support/${c.id}`} className="font-semibold text-primary hover:underline">
            {c.caseNumber}
          </Link>
          {c.escalatedAt && <span className={cn('ml-2 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass('red'))}>Escalated</span>}
          <div className="truncate text-sm" title={c.subject}>
            {c.subject}
          </div>
        </div>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row: { original: c } }) => (
        <div className="min-w-0">
          <Link to={`/customers/${c.customer.id}`} className="block max-w-56 truncate hover:underline">
            {c.customer.fullName}
          </Link>
          {c.sale && (
            <Link to={`/sales/${c.sale.id}`} className="text-xs text-primary hover:underline">
              {c.sale.reference}
            </Link>
          )}
        </div>
      ),
    },
    { id: 'priority', header: 'Priority', enableSorting: true, cell: ({ row: { original: c } }) => <StatusBadge value={c.priority} table={CASE_PRIORITY} /> },
    { id: 'status', header: 'Status', enableSorting: true, cell: ({ row: { original: c } }) => <StatusBadge value={c.status} table={CASE_STATUS} /> },
    { id: 'category', header: 'Category', cell: ({ row: { original: c } }) => c.category?.name ?? <span className="text-muted-foreground">—</span> },
    { id: 'assignee', header: 'Assigned to', cell: ({ row: { original: c } }) => c.assignee?.name ?? <span className="font-medium text-warning">Unassigned</span> },
    { id: 'createdAt', header: 'Opened', enableSorting: true, cell: ({ row: { original: c } }) => <span className="text-sm text-muted-foreground">{formatDateTime(c.createdAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Support cases"
        subtitle="Customer problems from report to resolution."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases' }]}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh cases" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={() => navigate('/support/new')}>
                <Plus className="size-4" /> New case
              </Button>
            )}
          </>
        }
      />

      <FilterBar
        search={{ value: params.q ?? '', onChange: (q) => update({ q: q || undefined }), placeholder: 'Search case number, subject or customer' }}
        onClear={() => setSp(new URLSearchParams(), { replace: true })}
        canClear={filtered}
      >
        <FilterSelect label="Open or finished" value={view} options={VIEW_OPTIONS} onChange={(v) => update({ status: undefined }, (v ?? 'true') as CaseView)} />
        {/* A specific status may be open or finished, so choosing one shows all cases with it. */}
        <FilterSelect label="Status" anyLabel="Any status" value={params.status} options={STATUS_OPTIONS} onChange={(v) => update({ status: v as CaseStatus | undefined }, v ? 'all' : view)} />
        <FilterSelect label="Priority" anyLabel="Any priority" value={params.priority} options={PRIORITY_OPTIONS} onChange={(v) => update({ priority: v as CasePriority | undefined })} />
        <FilterSelect label="Category" anyLabel="Any category" value={params.categoryId} options={(categories.data?.data ?? []).map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => update({ categoryId: v })} />
        <FilterSelect
          label="Assigned to"
          anyLabel="Anyone"
          value={params.assignedTo}
          options={[
            { value: 'me', label: 'Assigned to me' },
            { value: 'unassigned', label: 'Unassigned' },
          ]}
          onChange={(v) => update({ assignedTo: v })}
        />
      </FilterBar>

      <DataTable<CaseListItem>
        label="Support cases"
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
            view,
            false,
          )
        }
        loading={isPending || isFetching}
        error={isError ? error : undefined}
        onRetry={() => refetch()}
        getRowHref={(c) => `/support/${c.id}`}
        empty={<EmptyState title={filtered ? 'No cases match these filters' : 'No open support cases'} />}
        mobileCard={(c) => (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <Link to={`/support/${c.id}`} className="font-semibold text-primary">
                {c.caseNumber}
              </Link>
              <StatusBadge value={c.status} table={CASE_STATUS} />
            </div>
            <div className="text-sm">{c.subject}</div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <StatusBadge value={c.priority} table={CASE_PRIORITY} />
              <span className="truncate">{c.customer.fullName}</span>
              <span>· {c.assignee?.name ?? 'Unassigned'}</span>
            </div>
          </div>
        )}
      />
    </>
  );
}
