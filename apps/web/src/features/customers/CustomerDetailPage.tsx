import { AlertTriangle, CalendarDays, CreditCard, History, Inbox, LifeBuoy, Mail, MessageSquare, Phone, Plane, Receipt, Send, UserRound } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useCustomer } from './api';
import { avatarTone, initials } from './CustomerListPage';
import AccountAgent from './profile/AccountAgent';
import CustomerActions from './profile/CustomerActions';
import OverviewTab from './profile/OverviewTab';
import { formatAmount, paymentLines, totalSpentByCurrency } from './profile/paymentSummary';
import { InquiriesTab, PaymentsTab, SalesTab, SupportTab } from './profile/RecordTabs';
import TelegramTab from './profile/TelegramTab';
import TimelineTab from './profile/TimelineTab';
import TravelTab from './profile/TravelTab';

export const PROFILE_TABS = ['overview', 'inquiries', 'sales', 'payments', 'travel', 'support', 'telegram', 'timeline'] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export const parseTab = (v: string | null): ProfileTab => ((PROFILE_TABS as readonly string[]).includes(v ?? '') ? (v as ProfileTab) : 'overview');

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get('tab'));
  const { data: c, isPending, isError, error, refetch } = useCustomer(id);

  if (isPending)
    return (
      <div aria-busy className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  if (isError) {
    const status = (error as ApiError).status;
    const notFound = status === 404 || status === 400;
    return (
      <div className="rounded-xl border bg-card shadow-card">
        {notFound ? (
          <EmptyState
            title="Customer not found"
            description="This customer does not exist or has been removed."
            action={
              <Button asChild>
                <Link to="/customers">Back to customers</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState title="Could not load the customer profile" error={error} onRetry={() => refetch()} />
        )}
      </div>
    );
  }

  const payments = paymentLines(c);
  const spent = totalSpentByCurrency(payments);
  const tabs: { key: ProfileTab; label: string; icon: typeof UserRound; count?: number; content: React.ReactNode }[] = [
    { key: 'overview', label: 'Overview', icon: UserRound, content: <OverviewTab c={c} /> },
    { key: 'inquiries', label: 'Inquiries', icon: Plane, count: c.inquiries.length, content: <InquiriesTab c={c} /> },
    { key: 'sales', label: 'Bookings & sales', icon: Receipt, count: c.sales.length, content: <SalesTab c={c} /> },
    { key: 'payments', label: 'Payments', icon: CreditCard, count: payments.length, content: <PaymentsTab c={c} /> },
    { key: 'travel', label: 'Flight history', icon: CalendarDays, content: <TravelTab customerId={c.id} /> },
    { key: 'support', label: 'Support cases', icon: LifeBuoy, count: c.supportCases.length, content: <SupportTab c={c} /> },
    { key: 'telegram', label: 'Telegram messages', icon: MessageSquare, content: <TelegramTab c={c} /> },
    { key: 'timeline', label: 'Audit timeline', icon: History, content: <TimelineTab customerId={c.id} /> },
  ];

  return (
    <>
      <PageHeader title={c.fullName} crumbs={[{ label: 'Home', to: '/' }, { label: 'Customers', to: '/customers' }, { label: c.fullName }]} actions={<CustomerActions c={c} />} />

      <section className="card-lift mb-6 flex flex-col gap-4 rounded-xl border bg-card p-5 shadow-card sm:flex-row sm:items-center">
        <Avatar className="size-14">
          <AvatarFallback className="text-lg font-semibold text-white" style={{ background: avatarTone(c.fullName) }}>
            {initials(c.fullName)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                c.isActive ? 'bg-green-50 text-green-700 ring-green-600/20' : 'bg-slate-100 text-slate-600 ring-slate-500/20',
              )}
            >
              <span className={cn('size-1.5 rounded-full', c.isActive ? 'bg-green-600' : 'bg-slate-400')} aria-hidden />
              {c.isActive ? 'Active client' : 'Deactivated'}
            </span>
            {c.telegramStatus.isLinked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 ring-1 ring-sky-600/20 ring-inset">
                <Send className="size-3" aria-hidden /> Telegram{c.telegramStatus.username ? ` @${c.telegramStatus.username}` : ' linked'}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Phone className="size-4 text-primary" aria-hidden /> {c.phone}
            </span>
            {c.email && (
              <span className="inline-flex min-w-0 items-center gap-1.5 break-all">
                <Mail className="size-4 shrink-0 text-primary" aria-hidden /> {c.email}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-4" aria-hidden /> Customer since {formatDate(c.createdAt)}
            </span>
          </div>
          <div className="mt-2">
            <AccountAgent c={c} />
          </div>
        </div>
      </section>

      <section aria-label="Customer summary" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total spent" value={spent.length ? spent.map((t) => formatAmount(t.amount, t.currency)).join(' · ') : undefined} hint="Confirmed payments only" tone="success" icon={<CreditCard className="size-5" />} />
        <StatCard label="Bookings" value={c.sales.length} icon={<Receipt className="size-5" />} />
        <StatCard label="Payments" value={payments.length} tone="sky" icon={<CreditCard className="size-5" />} />
        <StatCard label="Inquiries · support cases" value={`${c.inquiries.length} · ${c.supportCases.length}`} tone="accent" icon={<Inbox className="size-5" />} />
      </section>

      {!c.isActive && (
        <div role="status" className="mb-6 flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <div>
            <p className="font-semibold">This customer is deactivated</p>
            <p>They are hidden from customer pickers and new sales, but their history, tickets and messages are kept. Use “Reactivate customer” under More actions to restore them.</p>
          </div>
        </div>
      )}

      <Tabs value={tab} onValueChange={(k) => setSearchParams(k === 'overview' ? {} : { tab: k }, { replace: true })} className="rounded-xl border bg-card p-3 shadow-card sm:p-5">
        <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] md:[mask-image:none]">
          <TabsList className="h-auto w-max flex-nowrap">
            {tabs.map((t) => (
              <TabsTrigger key={t.key} value={t.key} className="gap-1.5 px-3 py-1.5">
                <t.icon className="size-4" aria-hidden />
                {t.label}
                {!!t.count && <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{t.count}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="pt-4">
            {t.content}
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}
