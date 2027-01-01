import { describe, expect, it } from 'vitest';
import { fillBroadcast } from '../messages/delivery';
import type { AgencySettings, MessageTemplate } from './api';
import { parseCurrencies, parseHours, settingsProblem, templatesInUse } from './adminForm';

const ok = {
  agencyName: 'Yasin Travel', agencyPhone: '', agencyLogoUrl: '', defaultCurrency: 'ETB', inquiryOverdueHours: 2, supportAutoCloseDays: 7, travelCompletedAfterDays: 0,
  supportEscalationHours: { LOW: 72, MEDIUM: 24, HIGH: 8, URGENT: 2 },
} as AgencySettings;
const t = (id: string, over: Partial<MessageTemplate> = {}): MessageTemplate => ({ id, type: 'THANK_YOU', name: id, body: 'x', isActive: true, parseMode: 'HTML', updatedAt: '2026-12-01', ...over });

describe('settings form', () => {
  it('reads lists and drops repeats', () => {
    expect(parseHours('72, 24, 24')).toEqual([72, 24]);
    expect(parseHours('0')).toBeNull();
    expect(parseCurrencies('etb, USD, ETB')).toEqual(['ETB', 'USD']);
    expect(parseCurrencies('birr')).toBeNull();
  });

  it('names the field to correct', () => {
    const p = (over: Partial<AgencySettings>, hours = '24', cur = 'ETB, USD') => settingsProblem({ ...ok, ...over }, hours, cur);
    expect(p({})).toBeNull();
    expect(p({ agencyName: ' ' })).toMatch(/agency name/);
    expect(p({ defaultCurrency: 'EUR' })).toMatch(/Default currency/);
    expect(p({ inquiryOverdueHours: NaN })).toMatch(/Inquiry overdue/);
    expect(p({ supportAutoCloseDays: 1.5 })).toMatch(/whole number/);
    expect(p({}, 'soon')).toMatch(/Reminder hours/);
    const bank = { bankName: 'CBE', accountName: 'Yasin Travel', accountNumber: '1000 1234 56789', currency: 'ETB' };
    expect(p({ bankAccounts: [bank] })).toBeNull();
    expect(p({ bankAccounts: [bank, { ...bank, accountNumber: 'abc' }] })).toMatch(/Bank account 2: enter the account number/);
    expect(p({ bankAccounts: [{ ...bank, currency: 'EUR' }] })).toMatch(/Bank account 1: choose/);
  });
});

describe('templates', () => {
  it('marks the one that is really sent', () => {
    const used = templatesInUse([t('old'), t('new', { updatedAt: '2026-12-02' }), t('off', { isActive: false, updatedAt: '2026-12-03' }), t('b1', { type: 'BROADCAST' }), t('b2', { type: 'BROADCAST' })]);
    expect([...used].sort()).toEqual(['b1', 'b2', 'new']);
  });

  it('puts the announcement in its place in a broadcast template', () => {
    expect(fillBroadcast('Dear {customer_name},\n{message}\n{agency_name}', 'Offer $& today')).toBe('Dear {customer_name},\nOffer $& today\n{agency_name}');
    expect(fillBroadcast('{options}', 'x')).toBe('x');
  });
});
