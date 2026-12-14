import { describe, expect, it } from 'vitest';
import { eatDayEnd, eatDayStart, formatCalendarDate, formatDate, formatDateTime, formatReportValue, formatSignedMoney } from './format';

describe('SRS date/time formatting (DD/MM/YYYY, 24h, EAT)', () => {
  it('converts UTC timestamps to East Africa Time (UTC+3)', () => {
    expect(formatDateTime('2026-11-18T19:31:00.000Z')).toBe('18/11/2026 22:31');
    // 22:30 UTC is already the next day in Addis Ababa
    expect(formatDate('2026-12-31T22:30:00.000Z')).toBe('01/01/2027');
    expect(formatDateTime('2026-01-01T21:00:00.000Z')).toBe('02/01/2026 00:00');
  });

  it('uses 24-hour time', () => {
    expect(formatDateTime('2026-06-01T12:05:00.000Z')).toBe('01/06/2026 15:05');
    expect(formatDateTime('2026-06-01T00:00:00.000Z')).toBe('01/06/2026 03:00');
  });

  it('does not shift calendar dates by time zone', () => {
    expect(formatCalendarDate('1990-05-15T00:00:00.000Z')).toBe('15/05/1990');
    expect(formatCalendarDate('1990-05-15')).toBe('15/05/1990');
  });

  it('degrades to a dash for missing or invalid values', () => {
    for (const v of [null, undefined, '', 'not a date']) expect(formatDate(v as any)).toBe('—');
    expect(formatDateTime(null)).toBe('—');
    expect(formatCalendarDate(null)).toBe('—');
  });

  it('turns a picked EAT day into an inclusive UTC range', () => {
    expect(new Date(eatDayStart('2026-01-01')).toISOString()).toBe('2025-12-31T21:00:00.000Z');
    expect(new Date(eatDayEnd('2026-01-31')).toISOString()).toBe('2026-01-31T20:59:59.999Z');
  });
});

describe('formatMoney', () => {
  it('formats decimal strings with two decimals and the currency', async () => {
    const { formatMoney } = await import('./format');
    expect(formatMoney('83000', 'ETB')).toBe('83,000.00 ETB');
    expect(formatMoney('0.5', 'USD')).toBe('0.50 USD');
    expect(formatMoney(1234.567)).toBe('1,234.57');
    expect(formatMoney(null, 'ETB')).toBe('—');
    expect(formatMoney('abc', 'ETB')).toBe('—');
  });
});

describe('24-hour time typed by hand (SRS UI rules)', () => {
  it('reads 24-hour times, with or without the colon', async () => {
    const { parseTime24 } = await import('./format');
    expect(['08:15', '8:15', '0815', '815', ' 20:05 ', '00:00', '23:59'].map(parseTime24)).toEqual(['08:15', '08:15', '08:15', '08:15', '20:05', '00:00', '23:59']);
  });
  it('refuses anything that is not a time', async () => {
    const { parseTime24 } = await import('./format');
    for (const v of ['', '24:00', '12:60', '8', '08:1', '8:15 PM', 'abc', '12345']) expect(parseTime24(v)).toBeUndefined();
  });
});

describe('EAT date-time conversion (independent of the browser time zone)', () => {
  it('a time picked in Addis Ababa is sent as the right UTC instant', async () => {
    const { eatLocalToIso } = await import('./format');
    expect(eatLocalToIso('2026-12-24', '08:00')).toBe('2026-12-24T05:00:00.000Z');
    expect(eatLocalToIso('2026-12-25', '00:30')).toBe('2026-12-24T21:30:00.000Z');
  });

  it('a stored instant is shown as the Addis Ababa day and time', async () => {
    const { isoToEatParts } = await import('./format');
    expect(isoToEatParts('2026-12-24T21:30:00.000Z')).toEqual({ date: '2026-12-25', time: '00:30' });
    expect(isoToEatParts('2026-12-24T05:00:00.000Z')).toEqual({ date: '2026-12-24', time: '08:00' });
  });
});

describe('formatReportValue', () => {
  it('adds thousands separators and keeps the decimals the server sent', () => {
    expect(formatReportValue('19788000.00')).toBe('19,788,000.00');
    expect(formatReportValue(21903)).toBe('21,903');
    expect(formatReportValue('-1250.5')).toBe('-1,250.5');
    expect(formatReportValue('999')).toBe('999');
  });

  it('leaves anything that is not a plain number alone', () => {
    expect(formatReportValue('09/12/2025')).toBe('09/12/2025');
    expect(formatReportValue('12.5%')).toBe('12.5%');
    expect(formatReportValue('ET 302')).toBe('ET 302');
    expect(formatReportValue(null)).toBe('');
  });
});

describe('signed payment amounts (SAL-04: the API sends refunds as negative entries)', () => {
  it('shows a refund with exactly one minus sign', () => {
    expect(formatSignedMoney('-5000.00', 'ETB')).toBe('−5,000.00 ETB');
    expect(formatSignedMoney('-5000.00', 'ETB', { plus: true })).toBe('−5,000.00 ETB');
  });

  it('shows a payment plain, or with one plus sign when asked', () => {
    expect(formatSignedMoney('20000.00', 'ETB')).toBe('20,000.00 ETB');
    expect(formatSignedMoney('20000.00', 'ETB', { plus: true })).toBe('+20,000.00 ETB');
  });

  it('never signs zero or a missing amount', () => {
    expect(formatSignedMoney('0.00', 'ETB', { plus: true })).toBe('0.00 ETB');
    expect(formatSignedMoney(null, 'ETB', { plus: true })).toBe('—');
  });
});
