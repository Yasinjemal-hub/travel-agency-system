import type { ReactNode } from 'react';
import { EmptyState, ErrorState } from '@/components/app/States';

/** Consistent empty state for profile tabs. */
export default function ModuleEmpty({ title, description, extra }: { title: string; description: string; extra?: ReactNode }) {
  return <EmptyState title={title} description={description} action={extra} />;
}

export function QueryError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <ErrorState title={message} onRetry={onRetry} />;
}

export interface MiniColumn<T> {
  header: string;
  cell: (r: T) => ReactNode;
  className?: string;
}

/** A small, fully loaded table for profile tabs; scrolls sideways inside itself on narrow screens. */
export function MiniTable<T extends { id: string }>({ rows, columns, label, footnote }: { rows: T[]; columns: MiniColumn<T>[]; label: string; footnote?: ReactNode }) {
  return (
    <>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label={label} className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-muted/60 text-xs tracking-wide text-muted-foreground uppercase">
            <tr>
              {columns.map((c) => (
                <th key={c.header} scope="col" className={`px-3 py-2.5 font-semibold ${c.className ?? ''}`}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-muted/40">
                {columns.map((c) => (
                  <td key={c.header} className={`px-3 py-2.5 align-middle ${c.className ?? ''}`}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footnote && <p className="mt-3 text-sm text-muted-foreground">{footnote}</p>}
    </>
  );
}
