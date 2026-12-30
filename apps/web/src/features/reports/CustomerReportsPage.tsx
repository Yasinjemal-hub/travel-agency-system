import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/app/PageHeader';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ExportDropdown } from './ExportDropdown';
import { formatMoney, formatDate } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';
import { toCustomerReport } from './adapters';

interface CustomerReportItem {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status: string;
  salesCount: number;
  totalSpent: string;
  currency: string;
  lastBookingDate: string | null;
  createdAt: string;
}

interface CustomerReportResponse {
  items: CustomerReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function CustomerReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('totalSpent:desc');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    sort,
    q: q || undefined,
    status: status === 'all' ? undefined : status,
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<CustomerReportResponse>({
    queryKey: ['reports', 'customers', queryParams],
    queryFn: () => apiFetch<any>('/reports/customers', { query: queryParams }).then((r): CustomerReportResponse => toCustomerReport(r, pageSize)),
  });

  const columns: ColumnDef<CustomerReportItem>[] = [
    {
      id: 'name',
      header: 'Customer',
      enableSorting: true,
      cell: ({ row }) => (
        <Link to={`/customers/${row.original.id}`} className="font-semibold text-primary hover:underline">
          {row.original.name}
        </Link>
      ),
    },
    {
      id: 'phone',
      header: 'Phone',
      accessorKey: 'phone',
      enableSorting: false,
    },
    {
      id: 'email',
      header: 'Email',
      accessorKey: 'email',
      enableSorting: false,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.email || '–'}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => (
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
            row.original.status === 'active' ? 'bg-green-50 text-success' : 'bg-muted text-muted-foreground'
          }`}
        >
          {row.original.status}
        </span>
      ),
    },
    {
      id: 'salesCount',
      header: 'Bookings',
      accessorKey: 'salesCount',
      enableSorting: true,
      cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.salesCount}</span>,
    },
    {
      id: 'totalSpent',
      header: 'Total Spending',
      accessorKey: 'totalSpent',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-navy">
          {formatMoney(row.original.totalSpent, row.original.currency)}
        </span>
      ),
    },
    {
      id: 'lastBookingDate',
      header: 'Last Booking',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.lastBookingDate ? formatDate(row.original.lastBookingDate) : 'Never'}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Spending Reports"
        subtitle="Customer acquisition, spending volume, booking counts, and lifetime value."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Customer Reports' }]}
        actions={<ExportDropdown reportType="customers" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        search={{
          value: q,
          onChange: (val) => {
            setQ(val);
            setPage(1);
          },
          placeholder: 'Search customer name, phone, or email…',
        }}
        onClear={() => {
          setQ('');
          setStatus('all');
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(q || status !== 'all' || startDate || endDate)}
      >
        <Select
          value={status}
          onValueChange={(val) => {
            setStatus(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-32 text-xs">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground md:w-auto!">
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

      <DataTable<CustomerReportItem>
        label="Customer Reports Table"
        columns={columns}
        data={data?.items}
        total={data?.total ?? 0}
        page={page}
        pageSize={pageSize}
        sorting={sorting}
        onChange={(next) => {
          if (next.page !== undefined) setPage(next.page);
          if (next.pageSize !== undefined) setPageSize(next.pageSize);
          if (next.sort !== undefined) setSort(next.sort);
        }}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        empty={<div>No customer spending records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <Link to={`/customers/${item.id}`} className="font-semibold text-primary">
              {item.name}
            </Link>
            <div className="text-muted-foreground">{item.phone}</div>
            <div className="flex items-center justify-between pt-1 font-bold">
              <span>{item.salesCount} bookings</span>
              <span className="text-navy">{formatMoney(item.totalSpent, item.currency)}</span>
            </div>
          </div>
        )}
      />
    </div>
  );
}
