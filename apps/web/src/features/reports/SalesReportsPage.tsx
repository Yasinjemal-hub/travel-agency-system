import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/app/PageHeader';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StatusBadge } from '@/components/app/StatusBadge';
import { ExportDropdown } from './ExportDropdown';
import { TICKET_STATUS, type TicketStatus } from '@/lib/workflow';
import { formatMoney, formatDate } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';
import { toSalesReport } from './adapters';

interface SalesReportItem {
  id: string;
  reference: string;
  customerId: string;
  customerName: string;
  salesAgentId: string | null;
  salesAgentName: string | null;
  amountDue: string;
  currency: string;
  ticketStatus: TicketStatus;
  saleDate: string;
  createdAt: string;
}

interface SalesReportResponse {
  items: SalesReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function SalesReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('saleDate:desc');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [currency, setCurrency] = useState<string>('all');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    sort,
    q: q || undefined,
    status: status === 'all' ? undefined : (status as TicketStatus),
    currency: currency === 'all' ? undefined : currency,
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<SalesReportResponse>({
    queryKey: ['reports', 'sales', queryParams],
    queryFn: () => apiFetch<any>('/reports/sales', { query: queryParams }).then((r): SalesReportResponse => toSalesReport(r, pageSize)),
  });

  const columns: ColumnDef<SalesReportItem>[] = [
    {
      id: 'reference',
      header: 'Sale Ref',
      enableSorting: true,
      cell: ({ row }) => (
        <Link to={`/sales/${row.original.id}`} className="font-semibold text-primary hover:underline">
          {row.original.reference}
        </Link>
      ),
    },
    {
      id: 'customerName',
      header: 'Customer',
      enableSorting: false,
      cell: ({ row }) => (
        <Link to={`/customers/${row.original.customerId}`} className="hover:underline">
          {row.original.customerName}
        </Link>
      ),
    },
    {
      id: 'salesAgentName',
      header: 'Sales Agent',
      accessorKey: 'salesAgentName',
      enableSorting: false,
      cell: ({ row }) => <span>{row.original.salesAgentName || 'Unassigned'}</span>,
    },
    {
      id: 'ticketStatus',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => <StatusBadge value={row.original.ticketStatus} table={TICKET_STATUS} />,
    },
    {
      id: 'amountDue',
      header: 'Amount Due',
      accessorKey: 'amountDue',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-navy">
          {formatMoney(row.original.amountDue, row.original.currency)}
        </span>
      ),
    },
    {
      id: 'saleDate',
      header: 'Booking Date',
      enableSorting: true,
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{formatDate(row.original.saleDate)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales & Booking Reports"
        subtitle="Comprehensive register of travel sales, booking values, fulfillment statuses, and agents."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Sales Reports' }]}
        actions={<ExportDropdown reportType="sales" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        search={{
          value: q,
          onChange: (val) => {
            setQ(val);
            setPage(1);
          },
          placeholder: 'Search sale reference or customer name…',
        }}
        onClear={() => {
          setQ('');
          setStatus('all');
          setCurrency('all');
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(q || status !== 'all' || currency !== 'all' || startDate || endDate)}
      >
        <Select
          value={status}
          onValueChange={(val) => {
            setStatus(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-40 text-xs">
            <SelectValue placeholder="Ticket Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {Object.keys(TICKET_STATUS).map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={currency}
          onValueChange={(val) => {
            setCurrency(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-28 text-xs">
            <SelectValue placeholder="Currency" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Currencies</SelectItem>
            {CURRENCIES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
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

      <DataTable<SalesReportItem>
        label="Sales Reports Table"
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
        empty={<div>No sales records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <Link to={`/sales/${item.id}`} className="font-semibold text-primary">
                {item.reference}
              </Link>
              <StatusBadge value={item.ticketStatus} table={TICKET_STATUS} />
            </div>
            <div className="text-foreground">{item.customerName}</div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-muted-foreground">{formatDate(item.saleDate)}</span>
              <span className="font-bold tabular-nums text-navy">{formatMoney(item.amountDue, item.currency)}</span>
            </div>
          </div>
        )}
      />
    </div>
  );
}
