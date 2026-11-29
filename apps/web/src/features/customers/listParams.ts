import { eatDayEnd, eatDayStart } from '../../lib/format';
import type { CustomerListParams, SortField } from './types';

/** Must stay within the backend allowlist (CUSTOMER_SORT_FIELDS in customer.dto.ts). */
export const SORT_FIELDS: readonly SortField[] = ['createdAt', 'updatedAt', 'fullName', 'email', 'phone'];
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;
export const DEFAULT_SORT = { field: 'createdAt' as SortField, order: 'desc' as 'asc' | 'desc' };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Account-agent filter: "me", "unassigned" or a user id (UUID). */
const AGENT_RE = /^(me|unassigned|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const triState = (v: string | null) => (v === 'true' || v === 'false' ? v : undefined);

/** URL → validated list params. Anything invalid is dropped so we never send a request the API would reject. */
export function parseListParams(sp: URLSearchParams): CustomerListParams {
  const page = Number(sp.get('page'));
  const pageSize = Number(sp.get('pageSize'));
  const [field, dir] = (sp.get('sort') ?? '').split(':');
  const sortOk = (SORT_FIELDS as readonly string[]).includes(field) && (dir === undefined || dir === 'asc' || dir === 'desc');
  const q = (sp.get('q') ?? '').trim().slice(0, 100);
  const from = sp.get('createdFrom') ?? '';
  const to = sp.get('createdTo') ?? '';
  return {
    q: q || undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) && pageSize !== DEFAULT_PAGE_SIZE ? pageSize : undefined,
    sort: sortOk ? `${field}:${dir ?? 'asc'}` : undefined,
    hasTelegram: triState(sp.get('hasTelegram')),
    hasUpcomingTravel: triState(sp.get('hasUpcomingTravel')),
    isActive: triState(sp.get('isActive')),
    nationality: (sp.get('nationality') ?? '').trim().slice(0, 100) || undefined,
    customerType: sp.get('customerType') === 'VIP' || sp.get('customerType') === 'REGULAR' ? (sp.get('customerType') as 'VIP' | 'REGULAR') : undefined,
    createdFrom: DATE_RE.test(from) ? from : undefined,
    createdTo: DATE_RE.test(to) ? to : undefined,
    assignedAgentId: AGENT_RE.test(sp.get('assignedAgentId') ?? '') ? (sp.get('assignedAgentId') as string) : undefined,
  };
}

/** Params → URL (defaults omitted so URLs stay short and shareable). */
export function toSearchParams(p: CustomerListParams): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v !== undefined && v !== '') sp.set(k, String(v));
  }
  return sp;
}

export function hasActiveFilters(p: CustomerListParams): boolean {
  return !!(p.q || p.hasTelegram || p.hasUpcomingTravel || p.isActive || p.nationality || p.customerType || p.createdFrom || p.createdTo || p.assignedAgentId);
}

/** `sort` param → antd column sort state; unsorted means the server default (newest first). */
export function currentSort(sort: string | undefined): { field: SortField; order: 'asc' | 'desc' } {
  if (!sort) return DEFAULT_SORT;
  const [field, dir] = sort.split(':');
  return { field: field as SortField, order: dir === 'desc' ? 'desc' : 'asc' };
}

/**
 * URL params → what the API receives. The pickers choose East Africa Time calendar days, so the date
 * range is sent as full timestamps with the +03:00 offset (a bare date would mean UTC midnight).
 */
export function toApiParams(p: CustomerListParams): CustomerListParams {
  return {
    ...p,
    createdFrom: p.createdFrom ? eatDayStart(p.createdFrom) : undefined,
    createdTo: p.createdTo ? eatDayEnd(p.createdTo) : undefined,
  };
}
