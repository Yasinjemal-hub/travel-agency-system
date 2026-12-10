/** One sorted column, the same shape as TanStack Table's ColumnSort. */
export type SortingState = { id: string; desc: boolean }[];

/** Table sorting → the API's "field:asc|desc" parameter (one column at a time). */
export function toSortParam(s: SortingState): string | undefined {
  const first = s[0];
  return first ? `${first.id}:${first.desc ? 'desc' : 'asc'}` : undefined;
}

/** "field:asc|desc" → table sorting; falls back to `fallback` when the URL has none. */
export function fromSortParam(sort?: string, fallback?: string): SortingState {
  const v = sort || fallback;
  if (!v) return [];
  const [id, dir] = v.split(':');
  return id ? [{ id, desc: dir !== 'asc' }] : [];
}

/** Reads the given keys from the URL (others are ignored); `numeric` keys become numbers. */
export function readListQuery<T>(sp: URLSearchParams, keys: readonly (keyof T)[], numeric: readonly (keyof T)[] = []): T {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = sp.get(String(k));
    if (v === null || v === '') continue;
    if (numeric.includes(k)) {
      const n = Number(v);
      if (Number.isFinite(n)) out[String(k)] = n;
    } else out[String(k)] = v;
  }
  return out as T;
}

/** Writes a list query to the URL, leaving out empty values. */
export function writeListQuery(q: Record<string, unknown>): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  return sp;
}
