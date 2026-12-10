import { describe, expect, it } from 'vitest';
import { niceMax } from './AreaLineChart';

describe('niceMax', () => {
  it('rounds the axis top up to a round number', () => {
    expect([niceMax(0), niceMax(7), niceMax(23), niceMax(180), niceMax(4100)]).toEqual([1, 10, 25, 200, 5000]);
  });
});
