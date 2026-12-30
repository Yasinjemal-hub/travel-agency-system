import { describe, expect, it } from 'vitest';
import { lookupEmptyText, OFFLINE_TEXT } from './lookup';

describe('empty search text', () => {
  it('says "not found" only when the server answered', () => {
    expect(lookupEmptyText({ isPaused: false, isError: false }, 'No airport found')).toBe('No airport found');
    expect(lookupEmptyText({ isPaused: true, isError: false }, 'No airport found')).toBe(OFFLINE_TEXT);
    expect(lookupEmptyText({ isPaused: false, isError: true }, 'No airport found')).toMatch(/^Could not load/);
  });
});
