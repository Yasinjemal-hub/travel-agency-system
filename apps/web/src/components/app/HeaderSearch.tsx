import { useEffect, useState } from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { useQueries } from '@tanstack/react-query';
import { ArrowRight, Loader2, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { apiFetch } from '@/lib/api';
import { OFFLINE_TEXT } from '@/lib/lookup';
import { listUrl, MIN_SEARCH_LENGTH, searchAreas } from './searchAreas';

const PER_AREA = 5;

/**
 * The search field in the header: looks in every area the role may open and shows the first matches. Enter opens the
 * highlighted one; before the results arrive it opens the list page filtered by the term, so Enter always does something.
 */
export function HeaderSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('');

  const typed = text.trim();
  useEffect(() => {
    const t = setTimeout(() => setTerm(typed), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const longEnough = typed.length >= MIN_SEARCH_LENGTH;
  const areas = searchAreas(user?.role, typed);
  const queries = useQueries({
    queries: areas.map((a) => ({
      queryKey: [a.key, 'header-search', term],
      queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch<{ data: unknown[]; total: number }>(a.endpoint, { query: { q: term, page: 1, pageSize: PER_AREA }, signal }),
      enabled: open && term.length >= MIN_SEARCH_LENGTH,
    })),
  });

  const current = term === typed;
  const groups = areas.map((area, i) => ({ area, query: queries[i], results: current ? (queries[i].data?.data ?? []).map(area.toResult) : [] }));
  const offline = current && queries.some((q) => q.isPaused);
  const loading = !offline && (!current || queries.some((q) => q.isFetching));
  const failed = current ? groups.filter((g) => g.query.isError).map((g) => g.area.label.toLowerCase()) : [];
  const nothing = !loading && !offline && !failed.length && groups.every((g) => !g.results.length);

  // Highlight the best match as soon as there is one; until then the first "search in ..." line.
  const firstResult = groups.find((g) => g.results.length);
  const best = firstResult ? `${firstResult.area.key}:${firstResult.results[0].id}` : areas[0] ? `all:${areas[0].key}` : '';
  useEffect(() => setActive(best), [best, typed]);

  const go = (to: string) => {
    setOpen(false);
    setText('');
    navigate(to);
  };

  return (
    <CommandPrimitive
      shouldFilter={false}
      label="Search"
      value={active}
      onValueChange={setActive}
      className="relative w-full max-w-xs sm:max-w-sm"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" aria-hidden />
      <CommandPrimitive.Input
        value={text}
        onValueChange={(v) => {
          setText(v);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search..."
        maxLength={100}
        className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-800 outline-none placeholder:text-slate-600 focus-visible:border-ring focus-visible:bg-white focus-visible:ring-[3px] focus-visible:ring-[#0284C7]/50 sm:text-sm"
      />
      {open && longEnough && (
        <div
          // Keeps the focus in the field, so a click on a result is not lost to the blur above.
          onMouseDown={(e) => e.preventDefault()}
          className="fixed inset-x-4 top-[60px] z-50 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-1 sm:w-[26rem]"
        >
          <div role="status" className="px-3 text-sm text-muted-foreground [&>p]:py-2.5">
            {loading && (
              <p className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Searching…
              </p>
            )}
            {offline && <p>{OFFLINE_TEXT}</p>}
            {failed.length > 0 && <p>Could not search {failed.join(', ')}. Please try again.</p>}
            {nothing && <p>No matches for “{typed}”.</p>}
          </div>
          <CommandList className="max-h-[min(24rem,70vh)]">
            {groups
              .filter((g) => g.results.length)
              .map(({ area, results }) => (
                <CommandGroup key={area.key} heading={area.label}>
                  {results.map((r) => (
                    <CommandItem key={r.id} value={`${area.key}:${r.id}`} onSelect={() => go(`${area.page}/${r.id}`)}>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{r.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">{r.detail}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            <CommandGroup heading="Open the full list">
              {areas.map((a) => (
                <CommandItem key={a.key} value={`all:${a.key}`} onSelect={() => go(listUrl(a, typed))}>
                  <ArrowRight className="size-4" aria-hidden />
                  <span className="truncate">
                    {a.label} matching “{typed}”
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </div>
      )}
    </CommandPrimitive>
  );
}
