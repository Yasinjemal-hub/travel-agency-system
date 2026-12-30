import { describe, expect, it } from 'vitest';
import { fitLabel } from './BarChart';

describe('fitLabel', () => {
  it('keeps a name that fits and cuts one that would run into the next bar', () => {
    expect(fitLabel('Hana Tesfaye', 120)).toBe('Hana Tesfaye');
    const cut = fitLabel('Selamawit Bekele Woldemariam', 58);
    expect(cut).toBe('Selamawi…');
    expect(cut.length * 6).toBeLessThanOrEqual(58);
  });
});
