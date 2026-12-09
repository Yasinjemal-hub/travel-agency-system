import type { ReactNode } from 'react';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toSortParam } from '@/lib/listQuery';
import { cn } from '@/lib/utils';
import { ErrorState } from './States';

export const PAGE_SIZES = [10, 20, 50, 100] as const;

export interface DataTableProps<T> {
  columns: ColumnDef<T, any>[];
  data: T[] | undefined;
  total: number;
  page: number;
  pageSize: number;
  sorting: SortingState;
  /** Paging and sorting are done by the API: the table only reports what the user asked for. */
  onChange: (q: { page?: number; pageSize?: number; sort?: string }) => void;
  loading: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty: ReactNode;
  /** How a row looks on phones (below 768 px): a card with the few fields that matter. */
  mobileCard: (row: T) => ReactNode;
  getRowHref?: (row: T) => string;
  /** Accessible name of the table. */
  label: string;
  /** Page sizes offered (default 10 / 20 / 50 / 100). */
  pageSizes?: readonly number[];
}

/**
 * Server-side table. Desktop / tablet: a real table that scrolls sideways inside its card (never the page).
 * Phones: one card per row. Loading shows skeleton rows and marks the region aria-busy.
 */
export function DataTable<T>({ columns, data, total, page, pageSize, sorting, onChange, loading, error, onRetry, empty, mobileCard, getRowHref, label, pageSizes = PAGE_SIZES }: DataTableProps<T>) {
  const navigate = useNavigate();
  const table = useReactTable({
    data: data ?? [],
    columns,
    state: { sorting },
    manualSorting: true,
    manualPagination: true,
    enableSortingRemoval: false,
    getCoreRowModel: getCoreRowModel(),
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      onChange({ sort: toSortParam(next), page: 1 });
    },
  });
  const rows = table.getRowModel().rows;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const busy = loading && !error;

  if (error) {
    return (
      <div className="rounded-xl border bg-card shadow-card">
        <ErrorState error={error} onRetry={onRetry} />
      </div>
    );
  }

  return (
    <div aria-busy={busy || undefined} className="overflow-hidden rounded-xl border bg-card shadow-card">
      {/* Tablet and desktop */}
      <div className="hidden overflow-x-auto md:block">
        <Table aria-label={label}>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className="bg-slate-50 hover:bg-slate-50">
                {hg.headers.map((h) => {
                  // Sorting is done by the API, so a column is sortable when it says so (it needs no data accessor).
                  const sortable = h.column.columnDef.enableSorting === true || h.column.getCanSort();
                  const current = sorting.find((s) => s.id === h.column.id);
                  const dir = current ? (current.desc ? 'desc' : 'asc') : false;
                  const toggle = () => onChange({ sort: toSortParam([{ id: h.column.id, desc: dir === 'asc' }]), page: 1 });
                  const meta = h.column.columnDef.meta as { align?: 'right' | 'center'; className?: string } | undefined;
                  return (
                    <TableHead
                      key={h.id}
                      aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={cn('h-11 text-xs font-semibold whitespace-nowrap text-slate-600', meta?.align === 'right' && 'text-right', meta?.align === 'center' && 'text-center', meta?.className)}
                    >
                      {h.isPlaceholder ? null : sortable ? (
                        <button type="button" onClick={toggle} className="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-navy">
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {dir === 'asc' ? <ArrowUp className="size-3.5" /> : dir === 'desc' ? <ArrowDown className="size-3.5" /> : <ArrowUpDown className="size-3.5 opacity-40" />}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {busy && rows.length === 0
              ? Array.from({ length: 6 }, (_, i) => (
                  <TableRow key={`sk-${i}`}>
                    {columns.map((_c, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full max-w-40" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : rows.map((r) => (
                  <TableRow
                    key={r.id}
                    className={cn('even:bg-slate-50/60 hover:bg-primary/[0.06]', getRowHref && 'cursor-pointer', busy && 'opacity-60')}
                    onClick={(e) => {
                      if (!getRowHref || (e.target as HTMLElement).closest('a,button,[role=menuitem]')) return;
                      navigate(getRowHref(r.original));
                    }}
                  >
                    {r.getVisibleCells().map((c) => {
                      const meta = c.column.columnDef.meta as { align?: 'right' | 'center'; className?: string } | undefined;
                      return (
                        <TableCell key={c.id} className={cn('py-3 align-middle', meta?.align === 'right' && 'text-right tabular-nums', meta?.align === 'center' && 'text-center', meta?.className)}>
                          {flexRender(c.column.columnDef.cell, c.getContext())}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
          </TableBody>
        </Table>
      </div>

      {/* Phones */}
      <ul className="divide-y md:hidden" aria-label={label}>
        {busy && rows.length === 0
          ? Array.from({ length: 4 }, (_, i) => (
              <li key={`sk-${i}`} className="space-y-2 p-4">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </li>
            ))
          : rows.map((r) => (
              <li key={r.id} className={cn('p-4', busy && 'opacity-60')}>
                {mobileCard(r.original)}
              </li>
            ))}
      </ul>

      {!busy && rows.length === 0 && <div className="border-t md:border-t-0">{empty}</div>}

      {total > 0 && (
        <div className="flex flex-col gap-3 border-t px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>
            Showing <b className="text-foreground">{from}–{to}</b> of <b className="text-foreground">{total.toLocaleString()}</b>
          </span>
          <div className="flex items-center gap-2">
            <Select value={String(pageSize)} onValueChange={(v) => onChange({ pageSize: Number(v), page: 1 })}>
              <SelectTrigger size="sm" className="w-[110px]" aria-label="Rows per page">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizes.map((s) => (
                  <SelectItem key={s} value={String(s)}>
                    {s} / page
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="icon" className="size-8" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange({ page: page - 1 })}>
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-20 text-center tabular-nums">
              Page {page} of {pages.toLocaleString()}
            </span>
            <Button variant="outline" size="icon" className="size-8" aria-label="Next page" disabled={page >= pages} onClick={() => onChange({ page: page + 1 })}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
