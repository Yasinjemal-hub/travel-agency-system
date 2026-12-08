import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Forbidden from '@/layout/Forbidden';
import { apiBlob, apiFetch, saveBlob } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { cn } from '@/lib/utils';
import CustomerPicker from '../customers/CustomerPicker';
import { STANDARD_REPORTS } from './standardReports';

interface StandardReport {
  key: string;
  title: string;
  columns: { key: string; header: string; align?: 'right' }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string | number>;
  filters: string[];
}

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
  const def = STANDARD_REPORTS.find((r) => r.key === reportKey);
  const allowed = !!def && !!user && def.roles.includes(user.role);
  const query = {
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    interval: def?.interval ? (sp.get('interval') ?? 'day') : undefined,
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
          <DatePicker id="r-to" value={query.to} onChange={(v) => set({ to: v })} placeholder={def.ahead ? '7 days later' : 'Any date'} />
        </div>
        {def.interval && (
          <div className="w-40">
            <FilterSelect label="Group by" value={query.interval} onChange={(v) => set({ interval: v })} options={INTERVALS} />
          </div>
        )}
      </div>

      {!ready ? (
        <EmptyState title="Choose a customer" description="Their sales and payments appear here." />
      ) : report.isError ? (
        <ErrorState title="Could not load the report" error={report.error} onRetry={() => report.refetch()} />
      ) : !r ? (
        <Skeleton aria-busy className="h-72 w-full rounded-xl" />
      ) : (
        <div aria-busy={report.isFetching || undefined} className={cn('rounded-xl border bg-card shadow-card', report.isFetching && 'opacity-60')}>
          <dl aria-label="Totals" className="flex flex-wrap gap-x-8 gap-y-3 border-b p-4">
            {Object.entries(r.totals).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-lg font-semibold tabular-nums text-navy">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="border-b px-4 py-2 text-xs text-muted-foreground">{r.filters.join(' · ')}</p>
          {r.rows.length === 0 ? (
            <EmptyState title="Nothing in this period" />
          ) : (
            <div className="max-h-[70vh] overflow-auto">
              <Table aria-label={r.title}>
                <TableHeader>
                  <TableRow className="bg-muted/60 hover:bg-muted/60">
                    {r.columns.map((c) => (
                      <TableHead key={c.key} className={cn('whitespace-nowrap', c.align === 'right' && 'text-right')}>
                        {c.header}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.rows.map((row, i) => (
                    <TableRow key={i}>
                      {r.columns.map((c) => (
                        <TableCell key={c.key} className={cn(c.align === 'right' && 'text-right tabular-nums')}>
                          {row[c.key] ?? ''}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </>
  );
}
