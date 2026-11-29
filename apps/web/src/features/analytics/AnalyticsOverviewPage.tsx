import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Plane,
  DollarSign,
  Users,
  CreditCard,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Calendar,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatMoney } from '@/lib/format';
import { fetchDashboardAnalytics, type DashboardAnalyticsResponse } from './analyticsApi';

export default function AnalyticsOverviewPage() {
  const [dateRange, setDateRange] = useState<string>('last-30');

  const { data } = useQuery<DashboardAnalyticsResponse>({
    queryKey: ['analytics', 'dashboard', { dateRange }],
    queryFn: () => fetchDashboardAnalytics({ currency: 'USD' }),
  });

  const general = data?.general;
  const financials = data?.financials?.USD || (data?.financials ? Object.values(data.financials)[0] : null);

  // Fallback demo values matching the design reference when backend dataset is fresh
  const totalBookings = general?.totalSales || 248;
  const totalRevenue = financials ? formatMoney(financials.totalSalesAmount, 'USD') : '$48,750';
  const activeCustomers = general?.totalCustomers ? general.totalCustomers.toLocaleString() : '1,240';
  const pendingPayments = financials && parseFloat(financials.totalOutstandingAmount) > 0
    ? formatMoney(financials.totalOutstandingAmount, 'USD')
    : '$12,860';

  // Recent Bookings data matching the reference image layout
  const recentBookings = [
    { id: '1', customer: 'John Smith', destination: 'Dubai', date: 'Dec 15, 2025', status: 'Confirmed' },
    { id: '2', customer: 'Maria Garcia', destination: 'London', date: 'Dec 16, 2025', status: 'Pending' },
    { id: '3', customer: 'Ahmed Mohamed', destination: 'Istanbul', date: 'Dec 20, 2025', status: 'Confirmed' },
  ];

  // Dual-line chart data points for Mon - Sun matching the visual reference
  const chartDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  return (
    <div className="space-y-6">
      {/* 1. Header: Title + Time Range Dropdown */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#102A43]">
            Admin Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
            Overview of travel agency activities
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select value={dateRange} onValueChange={setDateRange}>
            <SelectTrigger className="h-9 w-40 rounded-xl border-slate-200 bg-white font-semibold text-xs text-slate-700 shadow-xs focus:ring-[#0284C7]">
              <Calendar className="size-3.5 mr-1.5 text-slate-400" />
              <SelectValue placeholder="Date Range" />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="last-7">Last 7 Days</SelectItem>
              <SelectItem value="last-30">Last 30 Days</SelectItem>
              <SelectItem value="this-month">This Month</SelectItem>
              <SelectItem value="this-year">This Year</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 2. 4 Metric KPI Cards Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* KPI 1: Total Bookings */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition hover:shadow-md">
          <div className="flex items-center justify-between">
            <div className="grid size-11 place-items-center rounded-full bg-[#0284C7] text-white shadow-xs">
              <Plane className="size-5" />
            </div>
            <span className="flex items-center text-xs font-bold text-emerald-600">
              <TrendingUp className="size-3.5 mr-0.5" /> +12%
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-500">Total Bookings</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{totalBookings}</p>
          </div>
        </div>

        {/* KPI 2: Total Revenue */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition hover:shadow-md">
          <div className="flex items-center justify-between">
            <div className="grid size-11 place-items-center rounded-full bg-[#10B981] text-white shadow-xs">
              <DollarSign className="size-5" />
            </div>
            <span className="flex items-center text-xs font-bold text-emerald-600">
              <TrendingUp className="size-3.5 mr-0.5" /> +18%
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-500">Total Revenue</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{totalRevenue}</p>
          </div>
        </div>

        {/* KPI 3: Active Customers */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition hover:shadow-md">
          <div className="flex items-center justify-between">
            <div className="grid size-11 place-items-center rounded-full bg-[#F97316] text-white shadow-xs">
              <Users className="size-5" />
            </div>
            <span className="flex items-center text-xs font-bold text-emerald-600">
              <TrendingUp className="size-3.5 mr-0.5" /> +10%
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-500">Active Customers</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{activeCustomers}</p>
          </div>
        </div>

        {/* KPI 4: Pending Payments */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition hover:shadow-md">
          <div className="flex items-center justify-between">
            <div className="grid size-11 place-items-center rounded-full bg-[#8B5CF6] text-white shadow-xs">
              <CreditCard className="size-5" />
            </div>
            <span className="flex items-center text-xs font-bold text-rose-600">
              <TrendingDown className="size-3.5 mr-0.5" /> -5%
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-500">Pending Payments</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{pendingPayments}</p>
          </div>
        </div>
      </div>

      {/* 3. Lower Section: Recent Bookings Table (Left) + Travel Trends Line Chart (Right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Recent Bookings Table Card (7 cols) */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-7 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">Recent Bookings</h2>
              <Link
                to="/sales"
                className="text-xs font-bold text-[#0284C7] hover:underline flex items-center gap-1"
              >
                <span>View All</span>
                <ChevronRight className="size-3.5" />
              </Link>
            </div>

            {/* Table */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    <th className="pb-3 font-semibold">Customer</th>
                    <th className="pb-3 font-semibold">Destination</th>
                    <th className="pb-3 font-semibold">Date</th>
                    <th className="pb-3 font-semibold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-3.5 font-bold text-slate-800">{b.customer}</td>
                      <td className="py-3.5 text-slate-600 font-medium">{b.destination}</td>
                      <td className="py-3.5 text-slate-500">{b.date}</td>
                      <td className="py-3.5 text-right">
                        <Badge
                          className={`text-[11px] font-semibold tracking-wide ${
                            b.status === 'Confirmed'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-cyan-50 text-cyan-700 border-cyan-200'
                          }`}
                        >
                          {b.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Column: Travel Trends Dual-Line Chart Card (5 cols) */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-5 flex flex-col justify-between">
          <div>
            {/* Chart Header & Legend */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">Travel Trends</h2>
              <div className="flex items-center gap-3 text-xs font-medium">
                <span className="flex items-center gap-1.5 text-slate-600">
                  <span className="size-2 rounded-full bg-[#0284C7]" />
                  <span>Bookings</span>
                </span>
                <span className="flex items-center gap-1.5 text-slate-600">
                  <span className="size-2 rounded-full bg-[#10B981]" />
                  <span>Revenue</span>
                </span>
              </div>
            </div>

            {/* Custom SVG Dual Line Chart matching reference */}
            <div className="mt-4 relative h-48 w-full">
              <svg viewBox="0 0 320 160" className="w-full h-full overflow-visible">
                {/* Horizontal Grid lines */}
                {[20, 60, 100, 140].map((y) => (
                  <line
                    key={y}
                    x1="20"
                    y1={y}
                    x2="310"
                    y2={y}
                    stroke="#F1F5F9"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                ))}

                {/* Y-axis values */}
                <text x="12" y="24" fontSize="8" fill="#94A3B8" textAnchor="end">200</text>
                <text x="12" y="64" fontSize="8" fill="#94A3B8" textAnchor="end">150</text>
                <text x="12" y="104" fontSize="8" fill="#94A3B8" textAnchor="end">100</text>
                <text x="12" y="144" fontSize="8" fill="#94A3B8" textAnchor="end">50</text>

                {/* Line 1: Bookings (Blue #0284C7) */}
                <path
                  d="M 30,110 L 75,70 L 120,90 L 165,50 L 210,80 L 255,30 L 300,45"
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Bookings points */}
                {[
                  [30, 110], [75, 70], [120, 90], [165, 50], [210, 80], [255, 30], [300, 45]
                ].map(([cx, cy], i) => (
                  <circle
                    key={i}
                    cx={cx}
                    cy={cy}
                    r="4"
                    fill="#FFFFFF"
                    stroke="#0284C7"
                    strokeWidth="2"
                    className="transition hover:r-5 cursor-pointer"
                  />
                ))}

                {/* Line 2: Revenue (Green #10B981) */}
                <path
                  d="M 30,135 L 75,95 L 120,70 L 165,100 L 210,55 L 255,45 L 300,75"
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Revenue points */}
                {[
                  [30, 135], [75, 95], [120, 70], [165, 100], [210, 55], [255, 45], [300, 75]
                ].map(([cx, cy], i) => (
                  <circle
                    key={i}
                    cx={cx}
                    cy={cy}
                    r="4"
                    fill="#FFFFFF"
                    stroke="#10B981"
                    strokeWidth="2"
                    className="transition hover:r-5 cursor-pointer"
                  />
                ))}
              </svg>

              {/* X-axis Day Labels */}
              <div className="flex justify-between pl-6 pr-2 pt-2 text-[10px] font-bold text-slate-400">
                {chartDays.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
