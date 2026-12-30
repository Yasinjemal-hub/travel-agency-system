import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Eye, Loader2, Rows3, Rows4 } from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { DatePicker } from '@/components/app/DatePickers';
import { FilterSelect } from '@/components/app/FilterSelect';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import Forbidden from '@/layout/Forbidden';
import { apiBlob, apiFetch, saveBlob } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatReportValue } from '@/lib/format';
import { cn } from '@/lib/utils';
import CustomerPicker from '../customers/CustomerPicker';
import { ReceiptDialog } from '../shared/Receipts';
import { STANDARD_REPORTS } from './standardReports';

type ReportRow = Record<string, string | number | null>;

interface StandardReport {
  key: string;
  title: string;
  columns: { key: string; header: string; align?: 'right' }[];
  rows: ReportRow[];
  totals: Record<string, string | number>;
  filters: string[];
  choices?: { airlines: string[]; destinations: string[] };
}

/** The values on offer, plus the chosen one when the period no longer has it. */
const choiceOptions = (values: string[] = [], chosen?: string) => (chosen && !values.includes(chosen) ? [chosen, ...values] : values).map((v) => ({ value: v, label: v }));

const INTERVALS = [
  { value: 'day', label: 'By day' },
  { value: 'week', label: 'By week' },
  { value: 'month', label: 'By month' },
];

/** RPT-02, 04-09: the server builds rows and totals once; this table and the exports both print them (RPT-10). */
export default function StandardReportPage() {
  const { reportKey = '' } = useParams();
  return <Report key={reportKey} reportKey={reportKey} />;
}

function Report({ reportKey }: { reportKey: string }) {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [exporting, setExporting] = useState(false);
  const [receiptOf, setReceiptOf] = useState<ReportRow>();
  const def = STANDARD_REPORTS.find((r) => r.key === reportKey);
  const allowed = !!def && !!user && def.roles.includes(user.role);
  const query = {
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    interval: def?.interval ? (sp.get('interval') ?? 'day') : undefined,
    airline: def?.trip ? (sp.get('airline') ?? undefined) : undefined,
    destination: def?.trip ? (sp.get('destination') ?? undefined) : undefined,
    customerId: def?.customer ? (sp.get('customerId') ?? undefined) : undefined,
  };
  const ready = allowed && (!def?.customer || !!query.customerId);
  const report = useQuery({
    queryKey: ['reports', 'standard', reportKey, query],
    queryFn: ({ signal }) => apiFetch<StandardReport>(`/reports/${reportKey}`, { query, signal }),
    enabled: ready,
    placeholderData: keepPreviousData,
  });

  if (!def) return <EmptyState title="Report not found" />;
  if (!allowed) return <Forbidden message="Your role cannot open this report." />;

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setSp(next, { replace: true });
  };
  const download = async (format: 'xlsx' | 'pdf' | 'csv') => {
    setExporting(true);
    try {
      const { blob, fileName } = await apiBlob(`/reports/${reportKey}`, { query: { ...query, format } });
      saveBlob(blob, fileName ?? `${reportKey}.${format}`);
    } catch (e) {
      toast.error(errorText(e, 'Could not create the file.'));
    } finally {
      setExporting(false);
    }
  };
  const r = report.data;

  return (
    <>
      <PageHeader
        title={def.title}
        subtitle={def.about}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={!ready || !r || exporting || report.isFetching}>
                {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" />} Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => download('xlsx')}>Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download('pdf')}>PDF</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download('csv')}>CSV</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4 shadow-card">
        {def.customer && (
          <div className="grid w-full gap-1.5 text-sm sm:w-80">
            <label htmlFor="r-customer">Customer</label>
            <CustomerPicker id="r-customer" value={query.customerId} onChange={(v) => set({ customerId: v })} />
          </div>
        )}
        <div className="grid w-44 gap-1.5 text-sm">
          <label htmlFor="r-from">From</label>
          <DatePicker id="r-from" value={query.from} onChange={(v) => set({ from: v })} placeholder={def.ahead ? 'Today' : 'Any date'} />
        </div>
        <div className="grid w-44 gap-1.5 text-sm">
          <label htmlFor="r-to">To</label>
          <DatePicker id="r-to" value={query.to} min={query.from} onChange={(v) => set({ to: v })} placeholder={def.ahead ? '7 days later' : 'Any date'} />
        </div>
        {def.interval && (
          <div className="w-40">
            <FilterSelect label="Group by" value={query.interval} onChange={(v) => set({ interval: v })} options={INTERVALS} />
          </div>
        )}
        {def.trip && (
          <>
            <div className="w-52">
              <FilterSelect label="Airline" anyLabel="Any airline" value={query.airline} onChange={(v) => set({ airline: v })} options={choiceOptions(r?.choices?.airlines, query.airline)} />
            </div>
            <div className="w-44">
              <FilterSelect label="Destination" anyLabel="Any destination" value={query.destination} onChange={(v) => set({ destination: v })} options={choiceOptions(r?.choices?.destinations, query.destination)} />
            </div>
          </>
        )}
      </div>

      {!ready ? (
        <EmptyState title="Choose a customer" description="Their sales and payments appear here." />
      ) : report.isError ? (
        <ErrorState title="Could not load the report" error={report.error} onRetry={() => report.refetch()} />
      ) : !r ? (
        <Skeleton aria-busy className="h-72 w-full rounded-xl" />
      ) : (
        <ReportResult
          report={r}
          busy={report.isFetching}
          action={
            def.receipts
              ? (row) =>
                  Number(row.receiptCount) > 0 && (
                    <Button size="sm" variant="outline" aria-label={`View receipt of ${row.payment}`} onClick={() => setReceiptOf(row)}>
                      <Eye className="size-4" /> View
                    </Button>
                  )
              : undefined
          }
        />
      )}
      {receiptOf && <ReceiptDialog paymentId={String(receiptOf.paymentId)} title={`Receipt of ${receiptOf.payment} · ${receiptOf.customer}`} onClose={() => setReceiptOf(undefined)} />}
    </>
  );
}

type Density = 'comfortable' | 'compact';
const DENSITY_KEY = 'report-density';

/** Totals as tiles, then the rows. Values are the server's; only their display gets thousands separators. */
function ReportResult({ report: r, busy, action }: { report: StandardReport; busy: boolean; action?: (row: ReportRow) => ReactNode }) {
  const [density, setDensity] = useState<Density>(() => (localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'));
  const choose = (d: Density) => {
    setDensity(d);
    localStorage.setItem(DENSITY_KEY, d);
  };
  // A total goes in the footer only under the column it was counted from (same name); mixed-currency amounts never do.
  const footer = r.columns.map((c) => r.totals[c.header]);
  const hasFooter = footer.some((v) => v !== undefined);
  const cell = density === 'compact' ? 'px-3 py-1.5' : 'px-4 py-3';

  return (
    <div aria-busy={busy || undefined} className={cn('space-y-4 transition-opacity', busy && 'opacity-60')}>
      <dl aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
        {Object.entries(r.totals).map(([k, v]) => (
          <div key={k} className="@container rounded-xl border bg-card px-4 py-3 shadow-card">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="mt-1 text-[clamp(0.95rem,10cqi,1.25rem)] leading-tight font-semibold break-normal tabular-nums text-navy">{formatReportValue(v)}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-hidden rounded-xl border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
          <p className="text-xs text-muted-foreground">{r.filters.join(' · ')}</p>
          <div role="group" aria-label="Row height" className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
            {(
              [
                ['comfortable', 'Comfortable', Rows3],
                ['compact', 'Compact', Rows4],
              ] as const
            ).map(([d, label, Icon]) => (
              <button
                key={d}
                type="button"
                aria-pressed={density === d}
                onClick={() => choose(d)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-navy',
                  density === d && 'bg-card text-navy shadow-card',
                )}
              >
                <Icon className="size-3.5" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </div>
        {r.rows.length === 0 ? (
          <EmptyState title="Nothing in this period" description="Try a wider date range." />
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table aria-label={r.title} className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  {r.columns.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      className={cn(
                        'sticky top-0 z-10 border-b bg-slate-50/95 text-left text-xs font-semibold whitespace-nowrap text-slate-600 backdrop-blur',
                        cell,
                        c.align === 'right' && 'text-right',
                      )}
                    >
                      {c.header}
                    </th>
                  ))}
                  {action && (
                    <th scope="col" className={cn('sticky top-0 z-10 border-b bg-slate-50/95', cell)}>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row, i) => (
                  <tr key={i} className="transition-colors even:bg-slate-50/60 hover:bg-primary/[0.06]">
                    {r.columns.map((c, j) => (
                      <td
                        key={c.key}
                        className={cn(
                          'border-b border-border/70',
                          cell,
                          c.align === 'right' ? 'text-right whitespace-nowrap tabular-nums' : j === 0 ? 'font-medium whitespace-nowrap text-navy' : 'text-foreground',
                        )}
                      >
                        {c.align === 'right' ? formatReportValue(row[c.key]) : (row[c.key] ?? '')}
                      </td>
                    ))}
                    {action && <td className={cn('border-b border-border/70 text-right', cell)}>{action(row)}</td>}
                  </tr>
                ))}
              </tbody>
              {hasFooter && (
                <tfoot>
                  <tr>
                    {r.columns.map((c, j) => (
                      <td
                        key={c.key}
                        className={cn(
                          'sticky bottom-0 border-t-2 border-slate-300 bg-slate-100/95 font-semibold text-navy backdrop-blur',
                          cell,
                          c.align === 'right' && 'text-right tabular-nums',
                        )}
                      >
                        {j === 0 ? 'Total' : footer[j] !== undefined ? formatReportValue(footer[j]) : ''}
                      </td>
                    ))}
                    {action && <td className={cn('sticky bottom-0 border-t-2 border-slate-300 bg-slate-100/95', cell)} />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          {r.rows.length.toLocaleString()} {r.rows.length === 1 ? 'row' : 'rows'}
        </p>
      </div>
    </div>
  );
}
