import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  DollarSign,
  RotateCw,
  TrendingDown,
} from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import Forbidden from '@/layout/Forbidden';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { AreaLineChart } from '@/components/charts/AreaLineChart';
import { BarChart } from '@/components/charts/BarChart';
import { ChartCard } from '@/components/charts/ChartCard';
import { DonutChart } from '@/components/charts/DonutChart';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { StatusBadge } from '@/components/app/StatusBadge';
import { formatMoney, formatDateTime } from '@/lib/format';
import { PAYMENT_METHOD_LABEL, PAYMENT_STATUS, type PaymentStatus } from '@/lib/workflow';
import { apiFetch } from '@/lib/api';
import { toPaymentReport } from '../reports/adapters';
import {
  fetchDashboardAnalytics,
  fetchPaymentMethodTotals,
  type CurrencyFinancialMetrics,
  type DashboardAnalyticsResponse,
} from './analyticsApi';
import dayjs from 'dayjs';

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
}

export default function FinancialAnalyticsPage() {
  const { user } = useAuth();
  const allowedRoles = ['ADMIN', 'MANAGER', 'FINANCE_OFFICER'];

  const [activeCurrency, setActiveCurrency] = useState<string>('ETB');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  // 1. Fetch Dashboard Analytics (Financials & Monthly trends). Every currency at once: asking for one currency would
  // leave the others out of the answer, and out of the currency tabs.
  const {
    data: dashboardData,
    isLoading: isFinancialsLoading,
    isRefetching,
    error: financialsError,
    refetch,
  } = useQuery<DashboardAnalyticsResponse>({
    queryKey: ['analytics', 'financials', { startDate, endDate }],
    queryFn: () => fetchDashboardAnalytics({ startDate, endDate }),
    enabled: !!user && allowedRoles.includes(user.role),
  });

  // 2. Fetch Recent Reconciled Transactions
  const { data: recentPayments, isLoading: isPaymentsLoading } = useQuery<PaymentReportResponse>({
    queryKey: ['reports', 'payments', 'recent', { currency: activeCurrency }],
    queryFn: () =>
      apiFetch<any>('/reports/payments', {
        query: { page: 1, pageSize: 8, currency: activeCurrency },
      }).then((r): PaymentReportResponse => toPaymentReport(r, 8)),
    enabled: !!user && allowedRoles.includes(user.role),
  });

  // 3. Collected money per payment method: the dashboard answer has no such split, the payment report does.
  const methodTotals = useQuery({
    queryKey: ['reports', 'payments', 'by-method', { startDate, endDate, currency: activeCurrency }],
    queryFn: ({ signal }) => fetchPaymentMethodTotals({ startDate, endDate, currency: activeCurrency }, signal),
    enabled: !!user && allowedRoles.includes(user.role),
  });

  // Guard against unauthorized roles
  if (user && !allowedRoles.includes(user.role)) {
    return <Forbidden message="Financial analytics is restricted to Managers, Finance Officers, and Administrators." />;
  }

  const financials = dashboardData?.financials ?? {};
  // The chosen currency keeps its tab even when the period has no sales in it.
  const availableCurrencies = Object.keys(financials).length > 0 ? [...new Set([...Object.keys(financials), activeCurrency])].sort() : ['ETB', 'USD', 'EUR', 'GBP'];

  // Current selected currency metrics
  const activeMetrics: CurrencyFinancialMetrics | null = financials[activeCurrency] ?? null;
  const currencyCode = activeCurrency;

  // Presets
  const setQuickRange = (preset: string) => {
    const today = dayjs();
    if (preset === 'all') {
      setStartDate(undefined);
      setEndDate(undefined);
    } else if (preset === 'this-month') {
      setStartDate(today.startOf('month').format('YYYY-MM-DD'));
      setEndDate(today.endOf('month').format('YYYY-MM-DD'));
    } else if (preset === 'last-30') {
      setStartDate(today.subtract(30, 'day').format('YYYY-MM-DD'));
      setEndDate(today.format('YYYY-MM-DD'));
    } else if (preset === 'this-year') {
      setStartDate(today.startOf('year').format('YYYY-MM-DD'));
      setEndDate(today.endOf('year').format('YYYY-MM-DD'));
    }
  };

  // Payment Settlement Status Donut
  const settlementDistribution = useMemo(() => {
    if (!activeMetrics) return [];
    return [
      {
        label: 'Fully Paid',
        value: activeMetrics.fullyPaidCount,
        color: '#16A34A',
        formattedValue: `${activeMetrics.fullyPaidCount} (${formatMoney(activeMetrics.fullyPaidAmountDue, currencyCode)})`,
      },
      {
        label: 'Partially Paid',
        value: activeMetrics.partiallyPaidCount,
        color: '#D97706',
        formattedValue: `${activeMetrics.partiallyPaidCount} (${formatMoney(activeMetrics.partiallyPaidOutstanding, currencyCode)} due)`,
      },
      {
        label: 'Unpaid',
        value: activeMetrics.unpaidCount,
        color: '#DC2626',
        formattedValue: `${activeMetrics.unpaidCount} (${formatMoney(activeMetrics.unpaidAmountDue, currencyCode)})`,
      },
      {
        label: 'Cancelled or refunded',
        value: activeMetrics.cancelledCount,
        color: '#94A3B8',
        formattedValue: `${activeMetrics.cancelledCount} (${formatMoney(activeMetrics.cancelledAmountDue, currencyCode)})`,
      },
    ].filter((s) => s.value > 0);
  }, [activeMetrics, currencyCode]);

  // Payment Methods Breakdown
  const paymentMethodsList = useMemo(() => {
    const colors = ['#1769AA', '#2563EB', '#38BDF8', '#10B981', '#F59E0B', '#8B5CF6'];
    return (methodTotals.data ?? []).map((m, i) => ({
      label: PAYMENT_METHOD_LABEL[m.method],
      value: parseFloat(m.gross),
      formattedValue: formatMoney(m.gross, currencyCode),
      subLabel: `Net: ${formatMoney(m.net, currencyCode)}`,
      color: colors[i % colors.length],
    }));
  }, [methodTotals.data, currencyCode]);

  // Monthly Revenue Trend
  const monthlyRevenueData = useMemo(() => {
    if (!dashboardData?.monthlySales) return [];
    return dashboardData.monthlySales
      .filter((m) => m.currency === currencyCode)
      .map((m) => ({
        label: m.month,
        value: parseFloat(m.totalAmountDue || '0'),
        formattedValue: formatMoney(m.totalAmountDue, m.currency),
      }));
  }, [dashboardData?.monthlySales, currencyCode]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial Analytics"
        subtitle="Cash flow reconciliation, multi-currency revenue totals, payment statuses, and settlement balances."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Analytics', to: '/analytics' }, { label: 'Financial Analytics' }]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetch();
              methodTotals.refetch();
            }}
            disabled={isFinancialsLoading || isRefetching}
            className="gap-2"
          >
            <RotateCw className={`size-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {/* Currency Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 shadow-card">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Currency Portfolio:</span>
          <Tabs value={activeCurrency} onValueChange={setActiveCurrency}>
            <TabsList className="h-auto! max-w-full flex-wrap justify-start bg-muted/60">
              {availableCurrencies.map((c) => {
                const count = financials[c]?.totalSalesCount ?? 0;
                return (
                  <TabsTrigger key={c} value={c} className="gap-1.5 text-xs font-semibold">
                    <span>{c}</span>
                    <span className="rounded-full bg-background px-1.5 py-0.2 text-[10px] text-muted-foreground">
                      {count}
                    </span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>

        {/* Date Filter Toolbar */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select defaultValue="all" onValueChange={setQuickRange}>
            <SelectTrigger className="h-9 w-32 text-xs">
              <SelectValue placeholder="Period" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Time</SelectItem>
              <SelectItem value="this-month">This Month</SelectItem>
              <SelectItem value="last-30">Last 30 Days</SelectItem>
              <SelectItem value="this-year">This Year</SelectItem>
            </SelectContent>
          </Select>
          {/* On phones From and To each take a line: side by side they are wider than a 320 px screen. */}
          <div className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 text-xs text-muted-foreground sm:flex sm:w-auto">
            <span>From:</span>
            <DatePicker value={startDate} onChange={setStartDate} aria-label="Start date" />
            <span>To:</span>
            <DatePicker value={endDate} min={startDate} onChange={setEndDate} aria-label="End date" />
          </div>
        </div>
      </div>

      {/* 7 Reconciled Financial KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={`Total Sales Value (${currencyCode})`}
          value={isFinancialsLoading ? undefined : activeMetrics ? formatMoney(activeMetrics.validSalesAmount, currencyCode) : '–'}
          hint={activeMetrics ? `${activeMetrics.validSalesCount} valid / confirmed sales` : undefined}
          icon={<DollarSign className="size-5" />}
          tone="primary"
        />
        <StatCard
          label={`Collected Payments (${currencyCode})`}
          value={isFinancialsLoading ? undefined : activeMetrics ? formatMoney(activeMetrics.grossCollectedAmount, currencyCode) : '–'}
          hint={activeMetrics ? `Net: ${formatMoney(activeMetrics.netCollectedAmount, currencyCode)}` : undefined}
          icon={<CheckCircle2 className="size-5" />}
          tone="success"
        />
        <StatCard
          label={`Outstanding Balance (${currencyCode})`}
          value={isFinancialsLoading ? undefined : activeMetrics ? formatMoney(activeMetrics.totalOutstandingAmount, currencyCode) : '–'}
          hint="Uncollected from active sales"
          icon={<Clock className="size-5" />}
          tone="warning"
        />
        <StatCard
          label={`Total Refunded (${currencyCode})`}
          value={isFinancialsLoading ? undefined : activeMetrics ? formatMoney(activeMetrics.totalRefundedAmount, currencyCode) : '–'}
          hint={activeMetrics ? `${activeMetrics.totalRefundRowsCount} processed refunds` : undefined}
          icon={<TrendingDown className="size-5" />}
          tone="warning"
        />
      </div>

      {/* Settlement Breakdown Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Fully Paid Bookings</span>
            <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-bold text-success">
              {activeMetrics?.fullyPaidCount ?? 0}
            </span>
          </div>
          <div className="mt-2 text-xl font-bold tabular-nums text-navy">
            {activeMetrics ? formatMoney(activeMetrics.fullyPaidAmountDue, currencyCode) : '–'}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">100% settled with zero balance due</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Partially Paid Bookings</span>
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-warning">
              {activeMetrics?.partiallyPaidCount ?? 0}
            </span>
          </div>
          <div className="mt-2 text-xl font-bold tabular-nums text-navy">
            {activeMetrics ? formatMoney(activeMetrics.partiallyPaidOutstanding, currencyCode) : '–'}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Remaining balance due from deposits</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Unpaid Bookings</span>
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-destructive">
              {activeMetrics?.unpaidCount ?? 0}
            </span>
          </div>
          <div className="mt-2 text-xl font-bold tabular-nums text-navy">
            {activeMetrics ? formatMoney(activeMetrics.unpaidAmountDue, currencyCode) : '–'}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Zero payments recorded against booking</p>
        </div>
      </div>

      {/* Charts Grid: Row 1 */}
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Sales Settlement Distribution"
          subtitle={`Sales categorized by payment completion (${currencyCode})`}
          loading={isFinancialsLoading}
          error={financialsError}
          onRetry={() => refetch()}
          empty={settlementDistribution.length === 0}
        >
          <DonutChart
            data={settlementDistribution}
            size={180}
            centerLabel="Bookings"
            centerValue={settlementDistribution.reduce((a, b) => a + b.value, 0).toString()}
          />
        </ChartCard>

        <ChartCard
          title="Payment Method Distribution"
          subtitle={`${startDate || endDate ? 'Payments received in the chosen dates' : 'Gross collected volume'} by channel (${currencyCode})`}
          loading={methodTotals.isLoading}
          error={methodTotals.error}
          onRetry={() => methodTotals.refetch()}
          empty={paymentMethodsList.length === 0}
        >
          <BarChart
            data={paymentMethodsList}
            horizontal
            barColor="#1769AA"
          />
        </ChartCard>
      </div>

      {/* Monthly Revenue Trend */}
      <ChartCard
        title="Monthly Revenue Trend"
        subtitle={`Historical confirmed booking totals (${currencyCode})`}
        loading={isFinancialsLoading}
        error={financialsError}
        onRetry={() => refetch()}
        empty={monthlyRevenueData.length === 0}
      >
        <AreaLineChart
          data={monthlyRevenueData}
          height={260}
          color="#1769AA"
          seriesLabel="Revenue"
          valuePrefix={`${currencyCode} `}
        />
      </ChartCard>

      {/* Reconciled Financial Transactions Table */}
      <div className="rounded-xl border bg-card shadow-card">
        <div className="flex items-center justify-between border-b p-4">
          <div>
            <h3 className="text-base font-semibold text-navy">Recent Financial Transactions</h3>
            <p className="text-xs text-muted-foreground">Latest verified receipts, refunds, and adjustments for {currencyCode}</p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/reports/payments" className="gap-1 text-xs">
              View all payments
              <ArrowUpRight className="size-3.5" />
            </Link>
          </Button>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50 text-xs hover:bg-slate-50">
                <TableHead className="text-xs font-semibold uppercase">Payment Ref</TableHead>
                <TableHead className="text-xs font-semibold uppercase">Sale</TableHead>
                <TableHead className="text-xs font-semibold uppercase">Customer</TableHead>
                <TableHead className="text-xs font-semibold uppercase">Method</TableHead>
                <TableHead className="text-xs font-semibold uppercase">Date</TableHead>
                <TableHead className="text-xs font-semibold uppercase">Status</TableHead>
                <TableHead className="text-right text-xs font-semibold uppercase">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_tr:nth-child(even)]:bg-slate-50/60">
              {isPaymentsLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={7} className="h-10 animate-pulse bg-muted/20" />
                  </TableRow>
                ))
              ) : recentPayments?.items && recentPayments.items.length > 0 ? (
                recentPayments.items.map((p) => {
                  const isRefund = p.isRefund;
                  return (
                    <TableRow key={p.id} className="hover:bg-muted/30">
                      <TableCell className="font-semibold text-foreground">
                        {p.paymentReference}
                      </TableCell>
                      <TableCell>
                        {p.saleId ? (
                          <Link to={`/sales/${p.saleId}`} className="font-medium text-primary hover:underline">
                            {p.saleReference}
                          </Link>
                        ) : (
                          <span className="font-medium text-muted-foreground">{p.saleReference}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{p.customerName}</TableCell>
                      <TableCell>
                        <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                          {p.method.replace('_', ' ')}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(p.paidAt)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge value={p.status} table={PAYMENT_STATUS} />
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        <span className={isRefund ? 'text-destructive' : 'text-success'}>
                          {isRefund ? '' : '+'}
                          {formatMoney(p.amount, p.currency)}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-xs text-muted-foreground">
                    No payment transactions recorded for {currencyCode}.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
