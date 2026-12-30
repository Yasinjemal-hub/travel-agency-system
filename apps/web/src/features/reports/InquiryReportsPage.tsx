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
import { INQUIRY_STATUS, type InquiryStatus } from '@/lib/workflow';
import { formatDate } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';
import { toInquiryReport } from './adapters';

interface InquiryReportItem {
  id: string;
  reference: string;
  customerId: string;
  customerName: string;
  destination: string | null;
  status: InquiryStatus;
  salesAgentId: string | null;
  salesAgentName: string | null;
  convertedSaleId: string | null;
  convertedSaleRef: string | null;
  departureDate: string | null;
  createdAt: string;
}

interface InquiryReportResponse {
  items: InquiryReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function InquiryReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('createdAt:desc');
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
    status: status === 'all' ? undefined : (status as InquiryStatus),
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<InquiryReportResponse>({
    queryKey: ['reports', 'inquiries', queryParams],
    queryFn: () => apiFetch<any>('/reports/inquiries', { query: queryParams }).then((r): InquiryReportResponse => toInquiryReport(r, pageSize)),
  });

  const columns: ColumnDef<InquiryReportItem>[] = [
    {
      id: 'reference',
      header: 'Inquiry Ref',
      enableSorting: true,
      cell: ({ row }) => (
        <Link to={`/inquiries/${row.original.id}`} className="font-semibold text-primary hover:underline">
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
      id: 'destination',
      header: 'Destination',
      accessorKey: 'destination',
      enableSorting: false,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.destination || '–'}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => <StatusBadge value={row.original.status} table={INQUIRY_STATUS} />,
    },
    {
      id: 'salesAgentName',
      header: 'Assigned Agent',
      accessorKey: 'salesAgentName',
      enableSorting: false,
      cell: ({ row }) => <span>{row.original.salesAgentName || 'Unassigned'}</span>,
    },
    {
      id: 'convertedSaleRef',
      header: 'Converted Sale',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.convertedSaleId ? (
          <Link to={`/sales/${row.original.convertedSaleId}`} className="font-semibold text-success hover:underline">
            {row.original.convertedSaleRef}
          </Link>
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
    },
    {
      id: 'createdAt',
      header: 'Logged Date',
      enableSorting: true,
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{formatDate(row.original.createdAt)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inquiry & Conversion Reports"
        subtitle="Tracking travel inquiry volume, assigned agents, status pipelines, and converted bookings."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Inquiry Reports' }]}
        actions={<ExportDropdown reportType="inquiries" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        search={{
          value: q,
          onChange: (val) => {
            setQ(val);
            setPage(1);
          },
          placeholder: 'Search inquiry reference, customer, or destination…',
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
          <SelectTrigger className="h-9 w-40 text-xs">
            <SelectValue placeholder="Inquiry Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {Object.keys(INQUIRY_STATUS).map((s) => (
              <SelectItem key={s} value={s}>
                {s}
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

      <DataTable<InquiryReportItem>
        label="Inquiry Reports Table"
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
        empty={<div>No inquiry records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <Link to={`/inquiries/${item.id}`} className="font-semibold text-primary">
                {item.reference}
              </Link>
              <StatusBadge value={item.status} table={INQUIRY_STATUS} />
            </div>
            <div className="text-foreground">{item.customerName}</div>
            <div className="text-muted-foreground">{item.destination || 'No destination'}</div>
            {item.convertedSaleRef && (
              <div className="pt-1 text-success font-semibold">Won: {item.convertedSaleRef}</div>
            )}
          </div>
        )}
      />
    </div>
  );
}
