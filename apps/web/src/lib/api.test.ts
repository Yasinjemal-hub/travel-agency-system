import { describe, expect, it } from 'vitest';
import { buildQuery } from './api';

describe('buildQuery', () => {
  it('drops empty values and encodes the rest', () => {
    expect(buildQuery({ q: 'a b', page: 2, x: undefined, y: '', z: null, f: false })).toBe('?q=a+b&page=2&f=false');
    expect(buildQuery({})).toBe('');
    expect(buildQuery()).toBe('');
  });
});
