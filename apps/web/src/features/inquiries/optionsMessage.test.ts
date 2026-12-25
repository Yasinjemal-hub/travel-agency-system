import { describe, expect, it } from 'vitest';
import { optionsNotice, optionsOnTheWay } from './optionsMessage';

const inq = (status: string, message: { status: string; failureKind?: string | null } | null) => ({ status, optionsMessage: message && { failureKind: null, createdAt: '', sentAt: null, ...message } }) as any;

describe('options message on an inquiry (INQ-05, table 3.2a)', () => {
  it('waits while the message is on its way', () => {
    expect(optionsOnTheWay(inq('PRICE_CONFIRMED', { status: 'QUEUED' }))).toBe(true);
    expect(optionsNotice(inq('PRICE_CONFIRMED', { status: 'SENDING' }))).toMatchObject({ tone: 'waiting' });
  });
  it.each(['FAILED', 'SKIPPED'])('%s: says the customer does not have the options', (status) => {
    expect(optionsNotice(inq('PRICE_CONFIRMED', { status, failureKind: 'CHAT_NOT_ACTIVE' }))).toMatchObject({ tone: 'problem' });
    expect(optionsOnTheWay(inq('PRICE_CONFIRMED', { status }))).toBe(false);
  });
  it('is silent when sent, never sent, or no longer relevant', () => {
    expect(optionsNotice(inq('RESPONSE_SENT', { status: 'SENT' }))).toBeNull();
    expect(optionsNotice(inq('PRICE_CONFIRMED', null))).toBeNull();
    expect(optionsNotice(inq('CANCELLED', { status: 'FAILED' }))).toBeNull();
  });
});
