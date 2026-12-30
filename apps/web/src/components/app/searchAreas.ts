import { can, type Area, type Role } from '@/lib/permissions';

/** Shorter terms match nearly everything. */
export const MIN_SEARCH_LENGTH = 2;

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface SearchArea {
  key: 'customers' | 'inquiries' | 'sales' | 'support';
  label: string;
  area: Area;
  /** The list endpoint the area's own page searches, so the header and the page always find the same records. */
  endpoint: string;
  /** The area's list page, which reads the term from `?q=`. */
  page: string;
  /** Start of the area's reference numbers. */
  prefix?: string;
  toResult: (row: any) => { id: string; title: string; detail: string };
}

const SEARCH_AREAS: readonly SearchArea[] = [
  { key: 'customers', label: 'Customers', area: 'CUSTOMERS', endpoint: '/customers', page: '/customers', toResult: (c) => ({ id: c.id, title: c.fullName, detail: c.phone }) },
  {
    key: 'inquiries',
    label: 'Inquiries',
    area: 'INQUIRIES',
    endpoint: '/inquiries',
    page: '/inquiries',
    prefix: 'INQ',
    toResult: (i) => ({ id: i.id, title: i.reference, detail: [i.customer?.fullName, `${i.origin} → ${i.destination}`].filter(Boolean).join(' · ') }),
  },
  {
    key: 'sales',
    label: 'Sales',
    area: 'SALES',
    endpoint: '/sales',
    page: '/sales',
    prefix: 'SAL',
    toResult: (s) => ({ id: s.id, title: s.reference, detail: [s.customer?.fullName, s.pnr].filter(Boolean).join(' · ') }),
  },
  {
    key: 'support',
    label: 'Support cases',
    area: 'SUPPORT',
    endpoint: '/support-cases',
    page: '/support',
    prefix: 'SUP',
    toResult: (c) => ({ id: c.id, title: c.caseNumber, detail: [c.subject, c.customer?.fullName].filter(Boolean).join(' · ') }),
  },
];

/** The areas a role may open. The area whose reference number is being typed comes first, so Enter goes there. */
export function searchAreas(role: Role | undefined, term: string): SearchArea[] {
  const typed = term.trim().toUpperCase();
  const first = (a: SearchArea) => (a.prefix && typed.startsWith(a.prefix) ? 0 : 1);
  return SEARCH_AREAS.filter((a) => can(role, a.area, 'READ')).sort((a, b) => first(a) - first(b));
}

export const listUrl = (a: SearchArea, term: string) => `${a.page}?q=${encodeURIComponent(term.trim())}`;
