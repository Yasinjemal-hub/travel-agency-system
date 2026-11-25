import { describe, expect, it } from 'vitest';
import { fromSortParam, readListQuery, toSortParam, writeListQuery } from './listQuery';

describe('list query helpers', () => {
  it('turns table sorting into the API sort parameter and back', () => {
    expect(toSortParam([{ id: 'createdAt', desc: true }])).toBe('createdAt:desc');
    expect(toSortParam([])).toBeUndefined();
    expect(fromSortParam('travelDate:asc')).toEqual([{ id: 'travelDate', desc: false }]);
    expect(fromSortParam(undefined, 'createdAt:desc')).toEqual([{ id: 'createdAt', desc: true }]);
    expect(fromSortParam(undefined)).toEqual([]);
  });

  it('writes only the values that are set', () => {
    expect(writeListQuery({ q: '', page: undefined, status: 'NEW' }).toString()).toBe('status=NEW');
  });

  it('reads the listed keys from the URL, numbers as numbers', () => {
    const q = readListQuery<{ q?: string; page?: number; status?: string }>(new URLSearchParams('q=abebe&page=3&junk=1'), ['q', 'page', 'status'], ['page']);
    expect(q).toEqual({ q: 'abebe', page: 3 });
  });
});
