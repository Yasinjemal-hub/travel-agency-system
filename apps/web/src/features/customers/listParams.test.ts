import { describe, expect, it } from 'vitest';
import { currentSort, hasActiveFilters, parseListParams, toApiParams, toSearchParams } from './listParams';

const parse = (qs: string) => parseListParams(new URLSearchParams(qs));

describe('parseListParams', () => {
  it('returns no params for an empty URL', () => {
    expect(Object.values(parse('')).every((v) => v === undefined)).toBe(true);
  });

  it('accepts valid values', () => {
    expect(parse('q=abe&page=3&pageSize=50&sort=fullName:desc&hasTelegram=true&hasUpcomingTravel=false&createdFrom=2026-01-01&createdTo=2026-01-31')).toEqual({
      q: 'abe', page: 3, pageSize: 50, sort: 'fullName:desc', hasTelegram: 'true', hasUpcomingTravel: 'false',
      createdFrom: '2026-01-01', createdTo: '2026-01-31',
    });
  });

  it('drops anything the API would reject', () => {
    const p = parse('page=0&pageSize=1000&sort=passwordHash:asc&hasTelegram=maybe&createdFrom=yesterday');
    expect(p.page).toBeUndefined();
    expect(p.pageSize).toBeUndefined();
    expect(p.sort).toBeUndefined();
    expect(p.hasTelegram).toBeUndefined();
    expect(p.createdFrom).toBeUndefined();
    expect(parse('page=abc').page).toBeUndefined();
    expect(parse('page=1.5').page).toBeUndefined();
  });

  it('trims and caps the search term at 100 characters', () => {
    expect(parse('q=%20%20abe%20').q).toBe('abe');
    expect(parse(`q=${'x'.repeat(150)}`).q).toHaveLength(100);
  });

  it('accepts the status filter and drops junk', () => {
    expect(parse('isActive=false').isActive).toBe('false');
    expect(parse('isActive=maybe').isActive).toBeUndefined();
  });

  it('defaults a bare sort field to ascending', () => {
    expect(parse('sort=email').sort).toBe('email:asc');
  });
});

describe('toSearchParams / helpers', () => {
  it('round-trips and omits empty values', () => {
    const p = { q: 'abe', page: 2, hasTelegram: 'true' as const };
    expect(toSearchParams(p).toString()).toBe('q=abe&page=2&hasTelegram=true');
    expect(parseListParams(toSearchParams(p))).toMatchObject(p);
  });

  it('detects active filters (sort and paging do not count)', () => {
    expect(hasActiveFilters({ page: 2, sort: 'fullName:asc' })).toBe(false);
    expect(hasActiveFilters({ hasTelegram: 'false' })).toBe(true);
    expect(hasActiveFilters({ isActive: 'false' })).toBe(true);
  });

  it('currentSort falls back to newest first', () => {
    expect(currentSort(undefined)).toEqual({ field: 'createdAt', order: 'desc' });
    expect(currentSort('phone:asc')).toEqual({ field: 'phone', order: 'asc' });
  });
});

describe('toApiParams', () => {
  it('sends the date range as East Africa Time day boundaries', () => {
    const p = toApiParams({ createdFrom: '2026-01-01', createdTo: '2026-01-31', q: 'a' });
    expect(new Date(p.createdFrom!).toISOString()).toBe('2025-12-31T21:00:00.000Z');
    expect(new Date(p.createdTo!).toISOString()).toBe('2026-01-31T20:59:59.999Z');
    expect(p.q).toBe('a');
  });
  it('leaves absent dates absent', () => {
    expect(toApiParams({})).toEqual({ createdFrom: undefined, createdTo: undefined });
  });
});
