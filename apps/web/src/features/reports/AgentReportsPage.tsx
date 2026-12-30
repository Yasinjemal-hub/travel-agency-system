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
import { toAgentReport } from './adapters';

interface AgentReportItem {
  agentId: string;
  agentName: string;
  inquiriesAssigned: number;
  inquiriesConverted: number;
  conversionRatePercent: number;
  salesCount: number;
  totalSalesAmount: string;
  averageDealSize: string;
  currency: string;
}

interface AgentReportResponse {
  items: AgentReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function AgentReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('totalSalesAmount:desc');
  const [currency, setCurrency] = useState<string>('ETB');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    sort,
    currency,
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<AgentReportResponse>({
    queryKey: ['reports', 'agents', queryParams],
    queryFn: () => apiFetch<any>('/reports/agents', { query: queryParams }).then((r): AgentReportResponse => toAgentReport(r, pageSize)),
  });

  const columns: ColumnDef<AgentReportItem>[] = [
    {
      id: 'agentName',
      header: 'Agent Name',
      accessorKey: 'agentName',
      enableSorting: true,
      cell: ({ row }) => <span className="font-semibold text-foreground">{row.original.agentName}</span>,
    },
    {
      id: 'inquiriesAssigned',
      header: 'Assigned Inquiries',
      accessorKey: 'inquiriesAssigned',
      enableSorting: true,
      cell: ({ row }) => <span className="tabular-nums font-medium">{row.original.inquiriesAssigned}</span>,
    },
    {
      id: 'inquiriesConverted',
      header: 'Converted',
      accessorKey: 'inquiriesConverted',
      enableSorting: true,
      cell: ({ row }) => <span className="tabular-nums font-medium text-success">{row.original.inquiriesConverted}</span>,
    },
    {
      id: 'conversionRatePercent',
      header: 'Conversion Rate',
      accessorKey: 'conversionRatePercent',
      enableSorting: true,
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <span className="font-semibold tabular-nums">{row.original.conversionRatePercent.toFixed(1)}%</span>
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted/60">
            <div
              className="h-full rounded-full bg-success"
              style={{ width: `${Math.min(100, Math.max(2, row.original.conversionRatePercent))}%` }}
            />
          </div>
        </div>
      ),
    },
    {
      id: 'salesCount',
      header: 'Sales Closed',
      accessorKey: 'salesCount',
      enableSorting: true,
      cell: ({ row }) => <span className="tabular-nums font-semibold">{row.original.salesCount}</span>,
    },
    {
      id: 'averageDealSize',
      header: 'Avg Deal Size',
      accessorKey: 'averageDealSize',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-medium tabular-nums text-muted-foreground">
          {formatMoney(row.original.averageDealSize, row.original.currency)}
        </span>
      ),
    },
    {
      id: 'totalSalesAmount',
      header: 'Total Sales Revenue',
      accessorKey: 'totalSalesAmount',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-navy">
          {formatMoney(row.original.totalSalesAmount, row.original.currency)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent Performance Reports"
        subtitle="Productivity audit of assigned inquiries, conversion ratios, average booking sizes, and generated revenue."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Agent Performance' }]}
        actions={<ExportDropdown reportType="agents" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        onClear={() => {
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(startDate || endDate)}
      >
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

      <DataTable<AgentReportItem>
        label="Agent Performance Reports Table"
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
        empty={<div>No agent records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>{item.agentName}</span>
              <span className="text-navy">{formatMoney(item.totalSalesAmount, item.currency)}</span>
            </div>
            <div className="flex items-center justify-between text-muted-foreground">
              <span>{item.salesCount} bookings closed</span>
              <span className="text-success font-medium">Conv: {item.conversionRatePercent.toFixed(1)}%</span>
            </div>
          </div>
        )}
      />
    </div>
  );
}
