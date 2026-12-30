import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { PageHeader } from '@/components/app/PageHeader';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ExportDropdown } from './ExportDropdown';
import { formatMoney } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';
import { toRevenueReport } from './adapters';

interface RevenueReportItem {
  period: string; // e.g. "2026-11" or "2026-11-27"
  currency: string;
  salesCount: number;
  totalSalesAmount: string;
  refundedAmount: string;
  netCollectedAmount: string;
  outstandingAmount: string;
}

interface RevenueReportResponse {
  items: RevenueReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function RevenueReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('period:desc');
  const [currency, setCurrency] = useState<string>('ETB');
  const [interval, setInterval] = useState<'month' | 'day'>('month');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    sort,
    currency,
    interval,
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<RevenueReportResponse>({
    queryKey: ['reports', 'revenue', queryParams],
    queryFn: () => apiFetch<any>('/reports/revenue', { query: queryParams }).then((r) => toRevenueReport(r, page, pageSize)),
  });

  const columns: ColumnDef<RevenueReportItem>[] = [
    {
      id: 'period',
      header: interval === 'month' ? 'Month' : 'Date',
      accessorKey: 'period',
      enableSorting: true,
      cell: ({ row }) => <span className="font-semibold text-foreground">{row.original.period}</span>,
    },
    {
      id: 'currency',
      header: 'Currency',
      accessorKey: 'currency',
      enableSorting: false,
      cell: ({ row }) => <span className="rounded bg-muted px-2 py-0.5 text-xs font-bold">{row.original.currency}</span>,
    },
    {
      id: 'salesCount',
      header: 'Bookings',
      accessorKey: 'salesCount',
      enableSorting: true,
      cell: ({ row }) => <span className="tabular-nums font-medium">{row.original.salesCount}</span>,
    },
    {
      id: 'totalSalesAmount',
      header: 'Gross Sales',
      accessorKey: 'totalSalesAmount',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-navy">
          {formatMoney(row.original.totalSalesAmount, row.original.currency)}
        </span>
      ),
    },
    {
      id: 'refundedAmount',
      header: 'Refunded',
      accessorKey: 'refundedAmount',
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) => <span className="font-bold tabular-nums text-destructive">{formatMoney(row.original.refundedAmount, row.original.currency)}</span>,
    },
    {
      id: 'netCollectedAmount',
      header: 'Net Collected',
      accessorKey: 'netCollectedAmount',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-success">
          {formatMoney(row.original.netCollectedAmount, row.original.currency)}
        </span>
      ),
    },
    {
      id: 'outstandingAmount',
      header: 'Outstanding Balance',
      accessorKey: 'outstandingAmount',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-warning">
          {formatMoney(row.original.outstandingAmount, row.original.currency)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Revenue & Cash Flow Reports"
        subtitle="Periodic gross revenue, verified collection totals, and outstanding client balances by currency."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Revenue Reports' }]}
        actions={<ExportDropdown reportType="revenue" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        onClear={() => {
          setInterval('month');
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(startDate || endDate || interval !== 'month')}
      >
        <Select
          value={interval}
          onValueChange={(val: 'month' | 'day') => {
            setInterval(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-32 text-xs">
            <SelectValue placeholder="Interval" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">Monthly</SelectItem>
            <SelectItem value="day">Daily</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={currency}
          onValueChange={(val) => {
            setCurrency(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-28 text-xs font-semibold">
            <SelectValue placeholder="Currency" />
          </SelectTrigger>
          <SelectContent>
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

      <DataTable<RevenueReportItem>
        label="Revenue Reports Table"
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
        empty={<div>No revenue records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>{item.period}</span>
              <span className="text-navy">{formatMoney(item.totalSalesAmount, item.currency)}</span>
            </div>
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Collected: {formatMoney(item.netCollectedAmount, item.currency)}</span>
              <span>Due: {formatMoney(item.outstandingAmount, item.currency)}</span>
            </div>
            <div className="text-muted-foreground">Refunded: {formatMoney(item.refundedAmount, item.currency)}</div>
          </div>
        )}
      />
    </div>
  );
}
