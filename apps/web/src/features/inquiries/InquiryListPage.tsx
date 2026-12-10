import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { AlarmClock, Loader2, Plus, RefreshCw, UserPlus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { errorText } from '@/lib/errors';
import { formatCalendarDate, formatDate, formatDateTime } from '@/lib/format';
import { fromSortParam, readListQuery, writeListQuery } from '@/lib/listQuery';
import { SALES_ROLES, can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { INQUIRY_STATUS, isInquiryOpen, type InquiryStatus } from '@/lib/workflow';
import { Field, StaffCombobox, useStaff } from '../shared/records';
import { travellers, useAssignInquiry, useInquiries, type InquiryListItem, type InquiryListParams } from './api';

const PAGE_SIZE = 20;
const KEYS = ['q', 'status', 'assignedTo', 'followUpDue', 'overdue', 'awaiting', 'createdFrom', 'createdTo', 'sort', 'page', 'pageSize'] as const;
const STATUS_OPTIONS = (Object.keys(INQUIRY_STATUS) as InquiryStatus[]).map((s) => ({ value: s, label: INQUIRY_STATUS[s].label }));

function FollowUp({ i }: { i: InquiryListItem }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-sm">
      {i.nextFollowUpAt ? formatDateTime(i.nextFollowUpAt) : <span className="text-muted-foreground">—</span>}
      {i.isFollowUpDue && (
        <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-800 ring-1 ring-orange-600/25 ring-inset">
          <AlarmClock className="size-3" aria-hidden /> Due
        </span>
      )}
      {i.isOverdue && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-600/20 ring-inset">Overdue</span>}
    </span>
  );
}

/** Admins and managers assign or reassign an open inquiry to an agent straight from the list. */
function AssignDialog({ inq, onClose }: { inq: InquiryListItem; onClose: () => void }) {
  const assign = useAssignInquiry(inq.id);
  const [choice, setChoice] = useState<string | undefined>(inq.assignedTo ?? undefined);
  const save = async () => {
    if (!choice) return;
    try {
      await assign.mutateAsync(choice);
      toast.success(`${inq.reference} assigned`);
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not assign the inquiry.'));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{inq.assignedTo ? 'Reassign' : 'Assign'} {inq.reference}</DialogTitle>
          <DialogDescription>
            {inq.customer.fullName} · {route(inq)}
            {inq.agent ? ` · currently ${inq.agent.name}` : ' · currently unassigned'}
          </DialogDescription>
        </DialogHeader>
        <Field label="Assign to">{(fid) => <StaffCombobox id={fid} roles={SALES_ROLES} value={choice} onChange={setChoice} allowClear={false} />}</Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!choice || choice === inq.assignedTo || assign.isPending} onClick={save}>
            {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const route = (i: InquiryListItem) => `${i.origin} → ${i.destination}${i.tripType === 'RETURN' ? ` → ${i.origin}` : ''}`;
const dates = (i: InquiryListItem) => `${formatCalendarDate(i.travelDate)}${i.returnDate ? ` – ${formatCalendarDate(i.returnDate)}` : ''}`;

export default function InquiryListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readListQuery<InquiryListParams>(sp, KEYS, ['page', 'pageSize']), [sp]);
  const canCreate = can(user?.role, 'INQUIRIES', 'CREATE');
  const isAgent = user?.role === 'SALES_AGENT';
  const pageSize = params.pageSize ?? PAGE_SIZE;
  const { data, isPending, isFetching, isError, error, refetch } = useInquiries({ ...params, pageSize });
  // Admins and managers may assign anyone (they can list staff); agents only pick up work on the detail page.
  const { allowed: canAssign, staff: agents } = useStaff(SALES_ROLES);
  const [assigning, setAssigning] = useState<InquiryListItem | null>(null);

  const update = (patch: Partial<InquiryListParams>, resetPage = true) =>
    setSp(writeListQuery({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });
  const filtered = !!(params.q || params.status || params.assignedTo || params.followUpDue || params.overdue || params.awaiting || params.createdFrom || params.createdTo);
  const followUpView = params.overdue ? 'overdue' : params.followUpDue ? 'due' : undefined;

  const columns: ColumnDef<InquiryListItem>[] = [
    {
      id: 'createdAt',
      header: 'Inquiry',
      enableSorting: true,
      cell: ({ row: { original: i } }) => (
        <div>
          <Link to={`/inquiries/${i.id}`} className="font-semibold text-primary hover:underline">
            {i.reference}
          </Link>
          <div className="text-xs text-muted-foreground">{formatDate(i.createdAt)}</div>
        </div>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row: { original: i } }) => (
        <div className="min-w-0">
          <Link to={`/customers/${i.customer.id}`} className="block max-w-56 truncate hover:underline">
            {i.customer.fullName}
          </Link>
          <div className="text-xs text-muted-foreground">{i.customer.phone}</div>
        </div>
      ),
    },
    {
      id: 'travelDate',
      header: 'Trip',
      enableSorting: true,
      cell: ({ row: { original: i } }) => (
        <div>
          <div className="font-medium">{route(i)}</div>
          <div className="text-xs text-muted-foreground">
            {dates(i)} · {travellers(i)}
          </div>
        </div>
      ),
    },
    { id: 'status', header: 'Status', cell: ({ row: { original: i } }) => <StatusBadge value={i.status} table={INQUIRY_STATUS} /> },
    {
      id: 'agent',
      header: 'Agent',
      cell: ({ row: { original: i } }) => (
        <div className="flex flex-wrap items-center gap-2">
          {i.agent?.name ?? <span className="font-medium text-warning">Unassigned</span>}
          {canAssign && isInquiryOpen(i.status) && (
            <Button
              variant={i.assignedTo ? 'ghost' : 'outline'}
              size="sm"
              className="h-7 px-2 text-xs"
              aria-label={`${i.assignedTo ? 'Reassign' : 'Assign'} ${i.reference}`}
              onClick={() => setAssigning(i)}
            >
              <UserPlus className="size-3.5" aria-hidden /> {i.assignedTo ? 'Change' : 'Assign'}
            </Button>
          )}
        </div>
      ),
    },
    { id: 'nextFollowUpAt', header: 'Follow-up', enableSorting: true, cell: ({ row: { original: i } }) => <FollowUp i={i} /> },
    {
      id: 'options',
      header: 'Options / sale',
      meta: { align: 'center' },
      cell: ({ row: { original: i } }) =>
        i.sale ? (
          <Link to={`/sales/${i.sale.id}`} className="font-semibold text-primary hover:underline">
            {i.sale.reference}
          </Link>
        ) : (
          <span className="tabular-nums">{i._count.options}</span>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Inquiries"
        subtitle={isAgent ? 'Your inquiries and the unassigned ones you can pick up.' : 'Every travel request, from first contact to sale.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries' }]}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh inquiries" onClick={() => refetch()}>
              <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
            </Button>
            {canCreate && (
              <Button className="bg-cta text-cta-foreground hover:bg-cta/90" onClick={() => navigate('/inquiries/new')}>
                <Plus className="size-4" /> New inquiry
              </Button>
            )}
          </>
        }
      />

      <FilterBar
        search={{ value: params.q ?? '', onChange: (q) => update({ q: q || undefined }), placeholder: 'Search reference, customer name or phone' }}
        onClear={() => setSp(new URLSearchParams(), { replace: true })}
        canClear={filtered}
      >
        <FilterSelect label="Status" anyLabel="All statuses" value={params.status} options={STATUS_OPTIONS} onChange={(v) => update({ status: v as InquiryStatus | undefined })} />
        <FilterSelect
          label="Assigned to"
          anyLabel="Anyone"
          value={params.assignedTo}
          options={[
            { value: 'me', label: 'Assigned to me' },
            { value: 'unassigned', label: 'Unassigned' },
            ...(canAssign ? agents.map((a) => ({ value: a.id, label: a.name })) : []),
          ]}
          onChange={(v) => update({ assignedTo: v })}
        />
        <FilterSelect
          label="Follow-up"
          anyLabel="Any follow-up"
          value={followUpView}
          options={[
            { value: 'due', label: 'Follow-up due' },
            { value: 'overdue', label: 'Overdue' },
          ]}
          onChange={(v) => update({ followUpDue: v === 'due' ? 'true' : undefined, overdue: v === 'overdue' ? 'true' : undefined })}
        />
      </FilterBar>

      <DataTable<InquiryListItem>
        label="Inquiries"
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
        getRowHref={(i) => `/inquiries/${i.id}`}
        empty={
          <EmptyState
            title={filtered ? 'No inquiries match these filters' : 'No inquiries yet'}
            action={
              !filtered && canCreate ? (
                <Button onClick={() => navigate('/inquiries/new')}>
                  <Plus className="size-4" /> Record the first inquiry
                </Button>
              ) : undefined
            }
          />
        }
        mobileCard={(i) => (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <Link to={`/inquiries/${i.id}`} className="font-semibold text-primary">
                {i.reference}
              </Link>
              <StatusBadge value={i.status} table={INQUIRY_STATUS} />
            </div>
            <div className="truncate text-sm">{i.customer.fullName}</div>
            <div className="text-sm text-muted-foreground">
              {route(i)} · {dates(i)}
            </div>
            {(i.isFollowUpDue || i.isOverdue) && <FollowUp i={i} />}
            <div className="flex items-center justify-between gap-2 text-sm">
              {i.agent?.name ?? <span className="font-medium text-warning">Unassigned</span>}
              {canAssign && isInquiryOpen(i.status) && (
                <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setAssigning(i)}>
                  <UserPlus className="size-3.5" aria-hidden /> {i.assignedTo ? 'Change' : 'Assign'}
                </Button>
              )}
            </div>
          </div>
        )}
      />
      {assigning && <AssignDialog key={assigning.id} inq={assigning} onClose={() => setAssigning(null)} />}
    </>
  );
}
