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
import { PAYMENT_STATUS, type PaymentStatus } from '@/lib/workflow';
import { formatMoney, formatDateTime } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { apiFetch } from '@/lib/api';
import { toPaymentReport } from './adapters';

interface PaymentReportItem {
  id: string;
  paymentReference: string;
  saleId?: string;
  saleReference: string;
  customerName: string;
  amount: string;
  currency: string;
  status: PaymentStatus;
  isRefund: boolean;
  method: string;
  paidAt: string;
}

interface PaymentReportResponse {
  items: PaymentReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER'] as const;
const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function PaymentReportsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<string | undefined>('paidAt:desc');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [paymentMethod, setPaymentMethod] = useState<string>('all');
  const [currency, setCurrency] = useState<string>('all');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const sorting: SortingState = fromSortParam(sort);

  const queryParams = {
    page,
    pageSize,
    sort,
    q: q || undefined,
    status: status === 'all' ? undefined : (status as PaymentStatus),
    paymentMethod: paymentMethod === 'all' ? undefined : paymentMethod,
    currency: currency === 'all' ? undefined : currency,
    startDate,
    endDate,
  };

  const { data, isLoading, error, refetch } = useQuery<PaymentReportResponse>({
    queryKey: ['reports', 'payments', queryParams],
    queryFn: () => apiFetch<any>('/reports/payments', { query: queryParams }).then((r): PaymentReportResponse => toPaymentReport(r, pageSize)),
  });

  const columns: ColumnDef<PaymentReportItem>[] = [
    {
      id: 'paymentReference',
      header: 'Payment Ref',
      enableSorting: true,
      cell: ({ row }) => <span className="font-semibold text-foreground">{row.original.paymentReference}</span>,
    },
    {
      id: 'saleReference',
      header: 'Sale Ref',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.saleId ? (
          <Link to={`/sales/${row.original.saleId}`} className="font-medium text-primary hover:underline">
            {row.original.saleReference}
          </Link>
        ) : (
          <span>{row.original.saleReference}</span>
        ),
    },
    {
      id: 'customerName',
      header: 'Customer',
      accessorKey: 'customerName',
      enableSorting: false,
    },
    {
      id: 'method',
      header: 'Method',
      enableSorting: false,
      cell: ({ row }) => (
        <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
          {row.original.method.replace('_', ' ')}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => <StatusBadge value={row.original.status} table={PAYMENT_STATUS} />,
    },
    {
      id: 'amount',
      header: 'Amount',
      accessorKey: 'amount',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => {
        const isRefund = row.original.isRefund;
        return (
          <span className={`font-bold tabular-nums ${isRefund ? 'text-destructive' : 'text-success'}`}>
            {isRefund ? '' : '+'}
            {formatMoney(row.original.amount, row.original.currency)}
          </span>
        );
      },
    },
    {
      id: 'paidAt',
      header: 'Timestamp',
      enableSorting: true,
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{formatDateTime(row.original.paidAt)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment & Settlement Reports"
        subtitle="Audit log of client transactions, confirmed payments, payment methods, and processed refunds."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Reports' }, { label: 'Payment Reports' }]}
        actions={<ExportDropdown reportType="payments" query={queryParams} disabled={isLoading} />}
      />

      <FilterBar
        search={{
          value: q,
          onChange: (val) => {
            setQ(val);
            setPage(1);
          },
          placeholder: 'Search payment ref, sale ref, customer…',
        }}
        onClear={() => {
          setQ('');
          setStatus('all');
          setPaymentMethod('all');
          setCurrency('all');
          setStartDate(undefined);
          setEndDate(undefined);
          setPage(1);
        }}
        canClear={Boolean(q || status !== 'all' || paymentMethod !== 'all' || currency !== 'all' || startDate || endDate)}
      >
        <Select
          value={status}
          onValueChange={(val) => {
            setStatus(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-36 text-xs">
            <SelectValue placeholder="Payment Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {Object.keys(PAYMENT_STATUS).map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={paymentMethod}
          onValueChange={(val) => {
            setPaymentMethod(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-36 text-xs">
            <SelectValue placeholder="Method" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Methods</SelectItem>
            {METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {m.replace('_', ' ')}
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

      <DataTable<PaymentReportItem>
        label="Payment Reports Table"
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
        empty={<div>No payment records found matching filters.</div>}
        mobileCard={(item) => (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">{item.paymentReference}</span>
              <StatusBadge value={item.status} table={PAYMENT_STATUS} />
            </div>
            <div className="text-muted-foreground">{item.customerName}</div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-muted-foreground">{item.method.replace('_', ' ')}</span>
              <span className={`font-bold tabular-nums ${item.isRefund ? 'text-destructive' : 'text-success'}`}>
                {item.isRefund ? '' : '+'}
                {formatMoney(item.amount, item.currency)}
              </span>
            </div>
          </div>
        )}
      />
    </div>
  );
}
