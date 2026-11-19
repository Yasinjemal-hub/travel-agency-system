import { describe, expect, it } from 'vitest';
import { pickerParams } from './CustomerPicker';

describe('pickerParams (customer selection pickers)', () => {
  it('always excludes deactivated customers', () => {
    for (const term of ['', 'abe', '  0911  ']) expect(pickerParams(term).isActive).toBe('true');
  });

  it('trims the term, omits it when empty, and keeps the result list short', () => {
    expect(pickerParams('  0911  ')).toMatchObject({ q: '0911', pageSize: 10 });
    expect(pickerParams('   ').q).toBeUndefined();
  });
});
