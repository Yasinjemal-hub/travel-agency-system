import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { Eye, RotateCw } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import Forbidden from '@/layout/Forbidden';
import { PageHeader } from '@/components/app/PageHeader';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { AuditDetailDrawer, type FormattedAuditItem } from './AuditDetailDrawer';
import { formatDateTime } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';

interface AuditLogResponse {
  data: FormattedAuditItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const ENTITY_TYPES = [
  'customer',
  'inquiry',
  'sale',
  'payment',
  'support_case',
  'user',
  'auth',
  'template',
] as const;

const ACTION_TYPES = [
  'LOGIN',
  'LOGIN_FAILED',
  'LOGOUT',
  'CREATE',
  'UPDATE',
  'DELETE',
  'STATUS_CHANGE',
  'PAYMENT_RECORDED',
  'REFUND_PROCESSED',
  'EXPORT_REPORT',
] as const;

export default function AuditLogsPage() {
  const { user } = useAuth();
  const allowedRoles = ['ADMIN', 'MANAGER'];

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort] = useState<string | undefined>('createdAt:desc');
  const [q, setQ] = useState('');
  const [entityType, setEntityType] = useState<string>('all');
  const [action, setAction] = useState<string>('all');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  // Selected audit log for detail comparison drawer
  const [selectedLog, setSelectedLog] = useState<FormattedAuditItem | null>(null);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    q: q || undefined,
    entityType: entityType === 'all' ? undefined : entityType,
    action: action === 'all' ? undefined : action,
    startDate,
    endDate,
  };

  const { data, isLoading, isRefetching, error, refetch } = useQuery<AuditLogResponse>({
    queryKey: ['audit-logs', queryParams],
    queryFn: () => apiFetch<AuditLogResponse>('/audit-logs', { query: queryParams }),
    enabled: !!user && allowedRoles.includes(user.role),
  });

  // Guard against unauthorized roles
  if (user && !allowedRoles.includes(user.role)) {
    return <Forbidden message="Audit logs are restricted to Administrators and Managers." />;
  }

  const columns: ColumnDef<FormattedAuditItem>[] = [
    {
      id: 'createdAt',
      header: 'Timestamp',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="text-xs font-medium text-foreground">
          {formatDateTime(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: 'user',
      header: 'Actor',
      enableSorting: false,
      cell: ({ row }) => {
        const u = row.original.user;
        if (!u) return <span className="text-xs text-muted-foreground italic">System</span>;
        return (
          <div className="text-xs">
            <span className="font-semibold text-foreground">{u.name}</span>
            <span className="ml-1 rounded bg-muted px-1.5 py-0.2 text-[10px] text-muted-foreground">
              {u.role}
            </span>
          </div>
        );
      },
    },
    {
      id: 'action',
      header: 'Action',
      accessorKey: 'action',
      enableSorting: false,
      cell: ({ row }) => {
        const act = row.original.action;
        const isAuth = act.startsWith('LOGIN');
        const isDelete = act.includes('DELETE');
        const isMoney = act.includes('PAYMENT') || act.includes('REFUND');

        const badgeClass = isDelete
          ? 'bg-red-50 text-destructive border-red-200'
          : isMoney
          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
          : isAuth
          ? 'bg-sky-50 text-sky-800 border-sky-200'
          : 'bg-muted text-foreground border-border';

        return (
          <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}>
            {act}
          </span>
        );
      },
    },
    {
      id: 'entityType',
      header: 'Entity',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="text-xs">
          <span className="font-semibold capitalize text-foreground">{row.original.entityType}</span>
          {row.original.entityId && (
            <span className="ml-1 font-mono text-[10px] text-muted-foreground">
              #{row.original.entityId.slice(0, 8)}
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'changedFields',
      header: 'Changes',
      enableSorting: false,
      cell: ({ row }) => {
        const fields = row.original.changedFields;
        if (!fields || fields.length === 0) {
          return <span className="text-xs text-muted-foreground">–</span>;
        }
        return (
          <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
            {fields.length} field{fields.length > 1 ? 's' : ''} modified
          </span>
        );
      },
    },
    {
      id: 'ipAddress',
      header: 'IP Address',
      accessorKey: 'ipAddress',
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.ipAddress || '–'}</span>
      ),
    },
    {
      id: 'actions',
      header: 'Detail',
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-xs font-medium text-primary hover:text-primary"
          onClick={() => setSelectedLog(row.original)}
        >
          <Eye className="size-3.5" />
          <span>View</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Centralized Audit Logs"
        subtitle="Chronological audit records of all user actions, security events, and data changes with before/after diffs."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'System' }, { label: 'Audit Logs' }]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isLoading || isRefetching}
            className="gap-2 text-xs"
          >
            <RotateCw className={`size-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      <FilterBar
        search={{
          value: q,
          onChange: (val) => {
            setQ(val);
            setPage(1);
          },
          placeholder: 'Search audit action or entity…',
        }}
        onClear={() => {
          setQ('');
          setEntityType('all');
          setAction('all');
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(q || entityType !== 'all' || action !== 'all' || startDate || endDate)}
      >
        <Select
          value={entityType}
          onValueChange={(val) => {
            setEntityType(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-36 text-xs">
            <SelectValue placeholder="Entity Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Entities</SelectItem>
            {ENTITY_TYPES.map((e) => (
              <SelectItem key={e} value={e}>
                {e.replace('_', ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={action}
          onValueChange={(val) => {
            setAction(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-36 text-xs">
            <SelectValue placeholder="Action" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Actions</SelectItem>
            {ACTION_TYPES.map((a) => (
              <SelectItem key={a} value={a}>
                {a.replace('_', ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>From:</span>
          <DatePicker
            value={startDate}
            onChange={(d) => {
              setStartDate(d);
              setPage(1);
            }}
            aria-label="Start date"
          />
          <span>To:</span>
          <DatePicker
            value={endDate}
            min={startDate}
            onChange={(d) => {
              setEndDate(d);
              setPage(1);
            }}
            aria-label="End date"
          />
        </div>
      </FilterBar>

      <DataTable<FormattedAuditItem>
        label="System Audit Logs Table"
        columns={columns}
        data={data?.data}
        total={data?.total ?? 0}
        page={page}
        pageSize={pageSize}
        sorting={sorting}
        onChange={(next) => {
          if (next.page !== undefined) setPage(next.page);
          if (next.pageSize !== undefined) setPageSize(next.pageSize);
        }}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        empty={<div>No audit events found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">{item.action}</span>
              <span className="text-muted-foreground">{formatDateTime(item.createdAt)}</span>
            </div>
            <div className="text-muted-foreground">
              {item.user ? `${item.user.name} (${item.user.role})` : 'System'} on {item.entityType}
            </div>
            <div className="flex justify-end pt-1">
              <Button variant="outline" size="sm" onClick={() => setSelectedLog(item)} className="h-7 text-xs">
                View Diff
              </Button>
            </div>
          </div>
        )}
      />

      {/* Comparison Drawer */}
      <AuditDetailDrawer
        log={selectedLog}
        open={selectedLog !== null}
        onClose={() => setSelectedLog(null)}
      />
    </div>
  );
}
