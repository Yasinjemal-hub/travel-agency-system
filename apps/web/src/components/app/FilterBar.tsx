import { useEffect, useState, type ReactNode } from 'react';
import { FilterX, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Search box (debounced 350 ms) plus any filter controls, with "Clear filters". Wraps on narrow screens; filters
 * take their full width on phones.
 */
export function FilterBar({
  search,
  children,
  onClear,
  canClear,
}: {
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
  children?: ReactNode;
  onClear: () => void;
  canClear: boolean;
}) {
  const [text, setText] = useState(search?.value ?? '');
  useEffect(() => setText(search?.value ?? ''), [search?.value]);
  useEffect(() => {
    if (!search) return;
    const t = setTimeout(() => text.trim() !== search.value && search.onChange(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  return (
    <div role="search" className="mb-4 flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-card md:flex-row md:flex-wrap md:items-center">
      {search && (
        <div className="relative md:min-w-64 md:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={search.placeholder} aria-label={search.placeholder} maxLength={100} className="pl-9" />
        </div>
      )}
      {children && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:flex md:flex-wrap md:items-center [&>*]:md:w-44">{children}</div>}
      <Button
        variant="ghost"
        size="sm"
        disabled={!canClear}
        onClick={() => {
          setText('');
          onClear();
        }}
        className="md:ml-auto"
      >
        <FilterX className="size-4" aria-hidden /> Clear filters
      </Button>
    </div>
  );
}
