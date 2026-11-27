import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  DollarSign,
  HelpCircle,
  Plane,
  Receipt,
  RotateCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { AreaLineChart } from '@/components/charts/AreaLineChart';
import { BarChart } from '@/components/charts/BarChart';
import { ChartCard } from '@/components/charts/ChartCard';
import { DonutChart } from '@/components/charts/DonutChart';
import { FunnelChart, type FunnelStage } from '@/components/charts/FunnelChart';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatMoney } from '@/lib/format';
import { fetchDashboardAnalytics, type DashboardAnalyticsResponse } from './analyticsApi';
import dayjs from 'dayjs';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function AnalyticsOverviewPage() {
  const [currency, setCurrency] = useState<string>('USD');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  const {
    data,
    isLoading,
    isRefetching,
    error,
    refetch,
  } = useQuery<DashboardAnalyticsResponse>({
    queryKey: ['analytics', 'dashboard', { startDate, endDate, currency }],
    queryFn: () => fetchDashboardAnalytics({ startDate, endDate, currency }),
  });

  // Handle Quick Presets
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

  const general = data?.general;
  // Get active currency financial metrics, fallback to first available currency or empty
  const activeCurrencyFin = useMemo(() => {
    if (!data?.financials) return null;
    return data.financials[currency] ?? Object.values(data.financials)[0] ?? null;
  }, [data?.financials, currency]);

  // Formatted KPI numbers
  const totalRevenue = activeCurrencyFin ? formatMoney(activeCurrencyFin.totalSalesAmount, activeCurrencyFin.currency) : '–';
  const collectedPayments = activeCurrencyFin ? formatMoney(activeCurrencyFin.grossCollectedAmount, activeCurrencyFin.currency) : '–';
  const outstandingBalances = activeCurrencyFin ? formatMoney(activeCurrencyFin.totalOutstandingAmount, activeCurrencyFin.currency) : '–';
  const conversionRate = general ? `${general.conversionRatePercent.toFixed(1)}%` : '–';
  const pendingCases = data?.pendingSupport?.totalPendingCases ?? 0;

  // 1. Monthly Revenue Chart Data
  const monthlyRevenueData = useMemo(() => {
    if (!data?.monthlySales || data.monthlySales.length === 0) return [];
    return data.monthlySales.map((m) => {
      const amt = parseFloat(m.totalAmountDue || '0');
      return {
        label: m.month,
        value: amt,
        formattedValue: formatMoney(m.totalAmountDue, m.currency),
      };
    });
  }, [data?.monthlySales]);

  // 2. Monthly Sales Count Chart Data
  const monthlySalesCountData = useMemo(() => {
    if (!data?.monthlySales || data.monthlySales.length === 0) return [];
    return data.monthlySales.map((m) => ({
      label: m.month,
      value: m.salesCount,
      formattedValue: `${m.salesCount} bookings`,
      color: '#2563EB',
    }));
  }, [data?.monthlySales]);

  // 3. Inquiry Funnel Data
  const funnelStages: FunnelStage[] = useMemo(() => {
    const conversions = data?.inquiryConversions;
    if (!conversions) return [];
    const total = conversions.totalInquiries;
    const byStatus = conversions.byStatus || {};

    const quoted = (byStatus['QUOTED'] || 0) + (byStatus['BOOKED'] || 0) + (byStatus['WON'] || 0);
    const booked = (byStatus['BOOKED'] || 0) + (byStatus['WON'] || 0);
    const won = conversions.convertedInquiries || byStatus['WON'] || 0;

    return [
      { label: 'Total Inquiries', count: total, color: '#102A43', description: 'All logged inquiries' },
      { label: 'Quoted', count: quoted, color: '#1769AA', description: 'Options delivered' },
      { label: 'Booked / In Progress', count: booked, color: '#38BDF8', description: 'Sale pending' },
      { label: 'Won / Converted', count: won, color: '#16A34A', description: 'Successful booking' },
    ];
  }, [data?.inquiryConversions]);

  // 4. Payment Status Distribution Data
  const paymentStatusData = useMemo(() => {
    if (!activeCurrencyFin) return [];
    const fullyPaid = activeCurrencyFin.fullyPaidCount;
    const partiallyPaid = activeCurrencyFin.partiallyPaidCount;
    const unpaid = activeCurrencyFin.unpaidCount;
    const cancelled = activeCurrencyFin.cancelledCount;

    return [
      { label: 'Fully Paid', value: fullyPaid, color: '#16A34A', formattedValue: `${fullyPaid} sales` },
      { label: 'Partially Paid', value: partiallyPaid, color: '#D97706', formattedValue: `${partiallyPaid} sales` },
      { label: 'Unpaid', value: unpaid, color: '#DC2626', formattedValue: `${unpaid} sales` },
      { label: 'Cancelled', value: cancelled, color: '#94A3B8', formattedValue: `${cancelled} sales` },
    ].filter((s) => s.value > 0);
  }, [activeCurrencyFin]);

  // 5. Payment Methods Share Data
  const paymentMethodsData = useMemo(() => {
    if (!activeCurrencyFin?.paymentMethods) return [];
    const colors = ['#1769AA', '#2563EB', '#38BDF8', '#10B981', '#F59E0B', '#8B5CF6'];
    const entries = Object.entries(activeCurrencyFin.paymentMethods);
    return entries.map(([method, stats], idx) => {
      const net = parseFloat(stats.netAmount || '0');
      return {
        label: method.replace('_', ' '),
        value: Math.max(0, net),
        formattedValue: formatMoney(stats.netAmount, activeCurrencyFin.currency),
        color: colors[idx % colors.length],
      };
    }).filter((m) => m.value > 0);
  }, [activeCurrencyFin]);

  // 6. Agent Performance Leaderboard Data
  const agentPerformanceData = useMemo(() => {
    if (!data?.agentPerformance || data.agentPerformance.length === 0) return [];
    return data.agentPerformance.slice(0, 5).map((agent) => ({
      label: agent.agentName,
      value: parseFloat(agent.totalSalesAmount || '0'),
      formattedValue: `${formatMoney(agent.totalSalesAmount, agent.currency)} (${agent.salesCount} sales)`,
      subLabel: `Conv. rate: ${agent.conversionRatePercent.toFixed(1)}% | Inquiries: ${agent.inquiriesAssigned}`,
      color: '#1769AA',
    }));
  }, [data?.agentPerformance]);

  // Support cases distribution
  const supportPriorityBreakdown = useMemo(() => {
    const priority = data?.pendingSupport?.byPriority;
    if (!priority) return [];
    const colors: Record<string, string> = {
      URGENT: '#DC2626',
      HIGH: '#EA580C',
      MEDIUM: '#D97706',
      LOW: '#16A34A',
    };
    return Object.entries(priority).map(([p, count]) => ({
      label: p,
      value: count,
      color: colors[p] || '#64748B',
      formattedValue: `${count} cases`,
    }));
  }, [data?.pendingSupport]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics Overview"
        subtitle="Real-time agency operations, conversion funnel, revenue trends, and performance metrics."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Analytics' }, { label: 'Overview' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isLoading || isRefetching}
              className="gap-2"
            >
              <RotateCw className={`size-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <Select defaultValue="all" onValueChange={setQuickRange}>
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue placeholder="Period preset" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Time</SelectItem>
              <SelectItem value="this-month">This Month</SelectItem>
              <SelectItem value="last-30">Last 30 Days</SelectItem>
              <SelectItem value="this-year">This Year</SelectItem>
            </SelectContent>
          </Select>

          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>From:</span>
            <DatePicker value={startDate} onChange={setStartDate} aria-label="Start date" />
            <span>To:</span>
            <DatePicker value={endDate} onChange={setEndDate} aria-label="End date" />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Currency:</span>
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger className="h-9 w-24 text-xs font-semibold">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 8 Primary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Customers"
          value={isLoading ? undefined : general?.totalCustomers.toLocaleString()}
          hint="Registered clients"
          icon={<Users className="size-5" />}
          tone="primary"
        />
        <StatCard
          label="Total Inquiries"
          value={isLoading ? undefined : general?.totalInquiries.toLocaleString()}
          hint="Travel requests"
          icon={<Plane className="size-5" />}
          tone="sky"
        />
        <StatCard
          label="Total Bookings"
          value={isLoading ? undefined : general?.totalSales.toLocaleString()}
          hint={general ? `${general.activeSales} active / confirmed` : undefined}
          icon={<Receipt className="size-5" />}
          tone="accent"
        />
        <StatCard
          label="Conversion Rate"
          value={isLoading ? undefined : conversionRate}
          hint="Inquiries to won sales"
          icon={<TrendingUp className="size-5" />}
          tone="success"
        />
        <StatCard
          label={`Total Revenue (${currency})`}
          value={isLoading ? undefined : totalRevenue}
          hint="Gross sale value"
          icon={<DollarSign className="size-5" />}
          tone="primary"
        />
        <StatCard
          label={`Collected Payments (${currency})`}
          value={isLoading ? undefined : collectedPayments}
          hint="Settled receipts"
          icon={<CheckCircle2 className="size-5" />}
          tone="success"
        />
        <StatCard
          label={`Outstanding Balance (${currency})`}
          value={isLoading ? undefined : outstandingBalances}
          hint="Pending settlement"
          icon={<Clock className="size-5" />}
          tone="warning"
        />
        <StatCard
          label="Pending Support Cases"
          value={isLoading ? undefined : pendingCases.toLocaleString()}
          hint="Open customer issues"
          icon={<HelpCircle className="size-5" />}
          tone="warning"
        />
      </div>

      {/* Charts Grid: Row 1 - Revenue Trends & Sales Volume */}
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Monthly Revenue Trend"
          subtitle={`Aggregated confirmed sales revenue (${currency})`}
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={monthlyRevenueData.length === 0}
        >
          <AreaLineChart
            data={monthlyRevenueData}
            height={260}
            color="#1769AA"
            valuePrefix={`${currency} `}
          />
        </ChartCard>

        <ChartCard
          title="Monthly Booking Volume"
          subtitle="Number of sales closed per month"
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={monthlySalesCountData.length === 0}
        >
          <BarChart
            data={monthlySalesCountData}
            height={260}
            barColor="#2563EB"
            valueSuffix=" sales"
          />
        </ChartCard>
      </div>

      {/* Charts Grid: Row 2 - Conversion Funnel & Payment Status */}
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Inquiry Conversion Funnel"
          subtitle="Progression from logged inquiries to won bookings"
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={funnelStages.length === 0}
        >
          <FunnelChart stages={funnelStages} />
        </ChartCard>

        <ChartCard
          title="Payment Status Distribution"
          subtitle={`Breakdown of sales by settlement state (${currency})`}
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={paymentStatusData.length === 0}
        >
          <DonutChart
            data={paymentStatusData}
            size={180}
            centerLabel="Sales"
            centerValue={paymentStatusData.reduce((a, b) => a + b.value, 0).toString()}
          />
        </ChartCard>
      </div>

      {/* Charts Grid: Row 3 - Agent Performance & Revenue by Payment Method */}
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Top Sales Agents"
          subtitle={`Sales volume by agent (${currency})`}
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={agentPerformanceData.length === 0}
        >
          <BarChart
            data={agentPerformanceData}
            horizontal
            barColor="#1769AA"
          />
        </ChartCard>

        <ChartCard
          title="Revenue by Payment Method"
          subtitle={`Distribution of settled revenue (${currency})`}
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={paymentMethodsData.length === 0}
        >
          <DonutChart
            data={paymentMethodsData}
            size={180}
            centerLabel="Total Net"
            centerValue={formatMoney(
              paymentMethodsData.reduce((acc, m) => acc + m.value, 0),
              currency,
            )}
          />
        </ChartCard>
      </div>

      {/* Support Priority Backlog */}
      {data?.pendingSupport && data.pendingSupport.totalPendingCases > 0 && (
        <ChartCard
          title="Pending Support Cases by Priority"
          subtitle="Open customer support issues requiring action"
          loading={isLoading}
          error={error}
          onRetry={() => refetch()}
          empty={supportPriorityBreakdown.length === 0}
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {supportPriorityBreakdown.map((item) => (
              <div key={item.label} className="rounded-lg border bg-muted/20 p-3 text-center">
                <span className="text-xs font-semibold uppercase text-muted-foreground">{item.label}</span>
                <p className="mt-1 text-2xl font-bold" style={{ color: item.color }}>
                  {item.value}
                </p>
                <span className="text-[11px] text-muted-foreground">Cases open</span>
              </div>
            ))}
          </div>
        </ChartCard>
      )}
    </div>
  );
}
