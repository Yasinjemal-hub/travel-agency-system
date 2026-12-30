import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  DollarSign,
  Plane,
  Receipt,
  RotateCw,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import Forbidden from '@/layout/Forbidden';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { BarChart } from '@/components/charts/BarChart';
import { ChartCard } from '@/components/charts/ChartCard';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/app/DatePickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/format';
import { apiFetch } from '@/lib/api';
import { toAgentReport } from '../reports/adapters';
import dayjs from 'dayjs';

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
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB'] as const;

export default function SalesPerformancePage() {
  const { user } = useAuth();
  const allowedRoles = ['ADMIN', 'MANAGER', 'SALES_AGENT'];
  const isAgent = user?.role === 'SALES_AGENT';

  const [currency, setCurrency] = useState<string>('ETB');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('all');
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);

  // Fetch Agent Performance Report from reports API
  const {
    data: reportData,
    isLoading,
    isRefetching,
    error,
    refetch,
  } = useQuery<AgentReportResponse>({
    queryKey: [
      'reports',
      'agents',
      {
        currency,
        salesAgentId: isAgent ? user?.id : selectedAgentId === 'all' ? undefined : selectedAgentId,
        startDate,
        endDate,
      },
    ],
    queryFn: () =>
      apiFetch<any>('/reports/agents', {
        query: {
          currency,
          salesAgentId: isAgent ? user?.id : selectedAgentId === 'all' ? undefined : selectedAgentId,
          startDate,
          endDate,
          page: 1,
          pageSize: 50,
        },
      }).then((r): AgentReportResponse => toAgentReport(r, 50)),
    enabled: !!user && allowedRoles.includes(user.role),
  });

  // Guard against unauthorized roles
  if (user && !allowedRoles.includes(user.role)) {
    return <Forbidden message="Sales performance analytics is restricted to Sales Agents, Managers, and Administrators." />;
  }

  // Quick Date Presets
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

  const agents = reportData?.items ?? [];

  // If viewing as agent or filtered to one agent, find that record
  const currentAgentRecord = useMemo(() => {
    if (isAgent) {
      return agents.find((a) => a.agentId === user?.id) || agents[0] || null;
    }
    if (selectedAgentId !== 'all') {
      return agents.find((a) => a.agentId === selectedAgentId) || null;
    }
    return null;
  }, [agents, isAgent, user?.id, selectedAgentId]);

  // Aggregate Totals across current view
  const totals = useMemo(() => {
    let salesCount = 0;
    let totalRevenue = 0;
    let inquiriesAssigned = 0;
    let inquiriesConverted = 0;

    for (const a of agents) {
      salesCount += a.salesCount;
      totalRevenue += parseFloat(a.totalSalesAmount || '0');
      inquiriesAssigned += a.inquiriesAssigned;
      inquiriesConverted += a.inquiriesConverted;
    }

    const avgConversion = inquiriesAssigned > 0 ? (inquiriesConverted / inquiriesAssigned) * 100 : 0;
    const avgDeal = salesCount > 0 ? totalRevenue / salesCount : 0;

    return {
      salesCount,
      totalRevenue,
      inquiriesAssigned,
      inquiriesConverted,
      avgConversion,
      avgDeal,
    };
  }, [agents]);

  // 1. Chart: Revenue by Agent
  const revenueByAgentData = useMemo(() => {
    return agents.slice(0, 8).map((a) => ({
      label: a.agentName,
      value: parseFloat(a.totalSalesAmount || '0'),
      formattedValue: formatMoney(a.totalSalesAmount, a.currency),
      subLabel: `${a.salesCount} bookings closed`,
      color: '#1769AA',
    }));
  }, [agents]);

  // 2. Chart: Conversion Rate by Agent
  const conversionByAgentData = useMemo(() => {
    return agents.slice(0, 8).map((a) => ({
      label: a.agentName,
      value: a.conversionRatePercent,
      formattedValue: `${a.conversionRatePercent.toFixed(1)}%`,
      subLabel: `${a.inquiriesConverted} of ${a.inquiriesAssigned} converted`,
    }));
  }, [agents]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAgent ? 'My Sales Performance' : 'Sales Agent Performance & Leaderboard'}
        subtitle={
          isAgent
            ? 'Track your booking conversions, closed revenue, active inquiries, and personal deal metrics.'
            : 'Agency sales team productivity, conversion benchmarks, revenue leaderboards, and booking targets.'
        }
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Analytics', to: '/analytics' }, { label: 'Sales Performance' }]}
        actions={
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
        }
      />

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 shadow-card">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* Agent Filter (Admin / Manager only) */}
          {!isAgent && (
            <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
              <SelectTrigger className="h-9 w-44 text-xs">
                <SelectValue placeholder="All Agents" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Agents ({agents.length})</SelectItem>
                {agents.map((a) => (
                  <SelectItem key={a.agentId} value={a.agentId}>
                    {a.agentName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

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

      {/* 5 Core Sales KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label={isAgent || currentAgentRecord ? 'Total Bookings' : 'Total Bookings Closed'}
          value={
            isLoading
              ? undefined
              : currentAgentRecord
              ? currentAgentRecord.salesCount.toLocaleString()
              : totals.salesCount.toLocaleString()
          }
          hint={isAgent ? 'Your confirmed sales' : 'Team closed sales'}
          icon={<Receipt className="size-5" />}
          tone="accent"
        />
        <StatCard
          label={isAgent || currentAgentRecord ? 'Revenue Closed' : 'Total Sales Value'}
          value={
            isLoading
              ? undefined
              : currentAgentRecord
              ? formatMoney(currentAgentRecord.totalSalesAmount, currency)
              : formatMoney(totals.totalRevenue, currency)
          }
          hint={`Currency: ${currency}`}
          icon={<DollarSign className="size-5" />}
          tone="primary"
        />
        <StatCard
          label="Conversion Rate"
          value={
            isLoading
              ? undefined
              : currentAgentRecord
              ? `${currentAgentRecord.conversionRatePercent.toFixed(1)}%`
              : `${totals.avgConversion.toFixed(1)}%`
          }
          hint="Inquiries to won bookings"
          icon={<TrendingUp className="size-5" />}
          tone="success"
        />
        <StatCard
          label="Inquiries Handled"
          value={
            isLoading
              ? undefined
              : currentAgentRecord
              ? currentAgentRecord.inquiriesAssigned.toLocaleString()
              : totals.inquiriesAssigned.toLocaleString()
          }
          hint={
            currentAgentRecord
              ? `${currentAgentRecord.inquiriesConverted} converted`
              : `${totals.inquiriesConverted} converted`
          }
          icon={<Plane className="size-5" />}
          tone="sky"
        />
        <StatCard
          label="Average Deal Size"
          value={
            isLoading
              ? undefined
              : currentAgentRecord
              ? formatMoney(currentAgentRecord.averageDealSize, currency)
              : formatMoney(totals.avgDeal, currency)
          }
          hint="Value per confirmed booking"
          icon={<Award className="size-5" />}
          tone="primary"
        />
      </div>

      {/* Charts Grid (Only shown when not restricted to single agent) */}
      {!isAgent && selectedAgentId === 'all' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard
            title="Sales Revenue by Agent"
            subtitle={`Ranked closed revenue for ${currency}`}
            loading={isLoading}
            error={error}
            onRetry={() => refetch()}
            empty={revenueByAgentData.length === 0}
          >
            <BarChart
              data={revenueByAgentData}
              horizontal
              barColor="#1769AA"
            />
          </ChartCard>

          <ChartCard
            title="Conversion Rate Benchmarking"
            subtitle="Percentage of assigned inquiries converted to sales"
            loading={isLoading}
            error={error}
            onRetry={() => refetch()}
            empty={conversionByAgentData.length === 0}
          >
            <BarChart
              data={conversionByAgentData}
              barColor="#1769AA"
              valueSuffix="%"
            />
          </ChartCard>
        </div>
      )}

      {/* Leaderboard Data Table */}
      <div className="rounded-xl border bg-card shadow-card">
        <div className="border-b p-4">
          <h3 className="text-base font-semibold text-navy">
            {isAgent ? 'Your Performance Details' : 'Agent Performance Leaderboard'}
          </h3>
          <p className="text-xs text-muted-foreground">
            {isAgent
              ? 'Detailed breakdown of your individual booking metrics and conversion efficiency'
              : `Ranked productivity metrics for ${currency} sales across the agency`}
          </p>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50 text-xs hover:bg-slate-50">
                {!isAgent && <TableHead className="w-16 text-center text-xs font-semibold uppercase">Rank</TableHead>}
                <TableHead className="text-xs font-semibold uppercase">Agent Name</TableHead>
                <TableHead className="text-right text-xs font-semibold uppercase">Inquiries Assigned</TableHead>
                <TableHead className="text-right text-xs font-semibold uppercase">Bookings Closed</TableHead>
                <TableHead className="w-48 text-xs font-semibold uppercase">Conversion Rate</TableHead>
                <TableHead className="text-right text-xs font-semibold uppercase">Average Deal Size</TableHead>
                <TableHead className="text-right text-xs font-semibold uppercase">Total Sales ({currency})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_tr:nth-child(even)]:bg-slate-50/60">
              {isLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={isAgent ? 6 : 7} className="h-10 animate-pulse bg-muted/20" />
                  </TableRow>
                ))
              ) : agents.length > 0 ? (
                agents.map((agent, index) => {
                  const rankBadge =
                    index === 0
                      ? 'bg-amber-100 text-amber-800'
                      : index === 1
                      ? 'bg-slate-200 text-slate-800'
                      : index === 2
                      ? 'bg-amber-50 text-amber-700'
                      : 'text-muted-foreground';

                  return (
                    <TableRow key={agent.agentId} className="hover:bg-muted/30">
                      {!isAgent && (
                        <TableCell className="text-center">
                          <span
                            className={`inline-flex size-6 items-center justify-center rounded-full text-xs font-bold ${rankBadge}`}
                          >
                            {index + 1}
                          </span>
                        </TableCell>
                      )}
                      <TableCell className="font-semibold text-foreground">
                        <div className="flex items-center gap-2">
                          <UserCheck className="size-4 text-muted-foreground" />
                          <span>{agent.agentName}</span>
                          {agent.agentId === user?.id && (
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                              You
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums text-foreground">
                        {agent.inquiriesAssigned.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-foreground">
                        {agent.salesCount.toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-medium">
                            <span className="tabular-nums text-foreground">
                              {agent.conversionRatePercent.toFixed(1)}%
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {agent.inquiriesConverted} of {agent.inquiriesAssigned}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-primary transition-all duration-300"
                              style={{ width: `${Math.min(100, Math.max(2, agent.conversionRatePercent))}%` }}
                            />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums text-muted-foreground">
                        {formatMoney(agent.averageDealSize, agent.currency)}
                      </TableCell>
                      <TableCell className="text-right font-bold tabular-nums text-navy">
                        {formatMoney(agent.totalSalesAmount, agent.currency)}
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={isAgent ? 6 : 7} className="py-8 text-center text-xs text-muted-foreground">
                    No sales performance records found for {currency}.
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
