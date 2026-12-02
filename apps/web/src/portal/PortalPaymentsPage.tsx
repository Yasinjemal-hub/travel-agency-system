import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Receipt,
  Search,
  Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDateTime, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { portalFetch } from './portalApi';
import type { PortalPaymentSummary } from './portalTypes';

/** Confirmed payments are green; anything still waiting (pending, awaiting confirmation) is amber; failures red. */
function PaymentStatus({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone = s === 'CONFIRMED' || s === 'VERIFIED' || s === 'COMPLETED'
    ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
    : s === 'FAILED' || s === 'REJECTED' || s === 'CANCELLED'
      ? 'bg-rose-50 text-rose-700 ring-rose-600/20'
      : 'bg-amber-50 text-amber-800 ring-amber-600/25';
  return <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold ring-1', tone)}>{s.replace(/_/g, ' ')}</span>;
}

export function PortalPaymentsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('ALL');

  const { data, isLoading, error } = useQuery({
    queryKey: ['portal', 'payments'],
    queryFn: () => portalFetch<PortalPaymentSummary>('/portal/payments'),
  });

  const payments = data?.payments ?? [];

  const filtered = payments.filter((p) => {
    const matchesSearch =
      p.paymentReference.toLowerCase().includes(search.toLowerCase()) ||
      p.booking.reference.toLowerCase().includes(search.toLowerCase()) ||
      (p.referenceNo?.toLowerCase().includes(search.toLowerCase()) ?? false);

    if (!matchesSearch) return false;
    if (methodFilter !== 'ALL' && p.method !== methodFilter) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">Payments & Invoices</h1>
        <p className="text-sm text-slate-500">Track receipts, transaction history, and settlement records for all your trips.</p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="border-slate-200 bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Settled Payments</CardTitle>
            <div className="grid size-8 place-items-center rounded-lg bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-slate-900">
              {data ? formatMoney(data.totalPaid, 'ETB') : '—'}
            </div>
            <p className="mt-1 text-xs text-slate-500">Lifetime reconciled travel funds</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-500">Receipts Issued</CardTitle>
            <div className="grid size-8 place-items-center rounded-lg bg-blue-50 text-[#1769AA]">
              <Receipt className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-slate-900">{payments.length}</div>
            <p className="mt-1 text-xs text-slate-500">Verified transaction receipts</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-500">Payment Security</CardTitle>
            <div className="grid size-8 place-items-center rounded-lg bg-sky-50 text-sky-600">
              <Wallet className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">Verified</div>
            <p className="mt-1 text-xs text-slate-500">Official agency receipts</p>
          </CardContent>
        </Card>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by receipt ref, booking ref, bank slip..."
            className="pl-9 h-9 text-sm bg-slate-50 border-slate-200"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'ALL', label: 'All Methods' },
            { id: 'BANK_TRANSFER', label: 'Bank Transfer' },
            { id: 'MOBILE_MONEY', label: 'Mobile Money' },
            { id: 'CASH', label: 'Cash' },
            { id: 'CARD', label: 'Card' },
          ].map((tab) => (
            <Button
              key={tab.id}
              variant={methodFilter === tab.id ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setMethodFilter(tab.id)}
              className={cn(
                'h-8 text-xs font-semibold rounded-lg',
                methodFilter === tab.id ? 'bg-[#1769AA] text-white' : 'text-slate-600 hover:text-slate-900'
              )}
            >
              {tab.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Transactions Table */}
      <Card className="border-slate-200 bg-white shadow-xs overflow-hidden">
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-base font-bold text-slate-900">Payment Transactions</CardTitle>
          <CardDescription className="text-xs text-slate-500">Official payment ledger records</CardDescription>
        </CardHeader>

        {isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : error ? (
          <div className="p-8 text-center text-rose-600">
            <AlertCircle className="mx-auto size-6 mb-2" />
            <p className="text-sm">Could not load payment ledger records.</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <Receipt className="mx-auto size-10 mb-2 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">No payment records found</p>
            <p className="text-xs text-slate-400 mt-1">Receipts will appear here as payments are confirmed by the finance desk.</p>
          </div>
        ) : (
          <>
          {/* Phones: one card per payment, amount and status first */}
          <ul className="divide-y divide-slate-100 md:hidden">
            {filtered.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/portal/bookings/${p.booking.id}`)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-xs font-bold text-[#1769AA]">{p.paymentReference}</span>
                    <span className="mt-0.5 block text-xs text-slate-600">
                      {p.booking.reference} · {p.method.replace(/_/g, ' ').toLowerCase()}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-400">{formatDateTime(p.paidAt)}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className={cn('text-sm font-bold', p.isRefund ? 'text-rose-600' : 'text-slate-900')}>
                      {p.isRefund ? '-' : ''}
                      {formatMoney(p.amount, p.currency)}
                    </span>
                    <PaymentStatus status={p.status} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader className="bg-slate-50/80">
                <TableRow>
                  <TableHead className="font-bold text-xs text-slate-700">Receipt Ref</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700">Booking Ref</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700">Method</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700">Date & Time</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700">Transaction ID</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700 text-right">Amount</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700 text-center">Status</TableHead>
                  <TableHead className="font-bold text-xs text-slate-700 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((p) => (
                  <TableRow key={p.id} className="hover:bg-slate-50/70">
                    <TableCell className="font-mono font-bold text-xs text-[#1769AA]">
                      {p.paymentReference}
                    </TableCell>
                    <TableCell className="font-semibold text-xs text-slate-900">
                      {p.booking.reference}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600 font-medium">
                      {p.method.replace('_', ' ')}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {formatDateTime(p.paidAt)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-slate-400">
                      {p.referenceNo ?? '—'}
                    </TableCell>
                    <TableCell className={cn('text-xs font-bold text-right', p.isRefund ? 'text-rose-600' : 'text-slate-900')}>
                      {p.isRefund ? '-' : ''}{formatMoney(p.amount, p.currency)}
                    </TableCell>
                    <TableCell className="text-center">
                      <PaymentStatus status={p.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/portal/bookings/${p.booking.id}`)}
                        className="h-7 text-xs text-[#1769AA] hover:text-[#13568c] hover:bg-blue-50"
                      >
                        <span>View Trip</span>
                        <ArrowRight className="size-3 ml-1" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          </>
        )}
      </Card>
    </div>
  );
}
export default PortalPaymentsPage;
