import { currentCorrelationId, correlationMiddleware, isCorrelationId, withCorrelation } from '../correlation/correlation';
import { redactContext, redactSecrets, safeErrorMessage, shortHash } from './redact';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';

describe('redactSecrets', () => {
  it('removes a Telegram bot token from a URL (it is part of the path)', () => {
    const out = redactSecrets(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed`);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('AAHdqTcv');
    expect(out).toContain('/bot<redacted>/sendMessage');
  });
  it('removes a bare token', () => {
    expect(redactSecrets(`token is ${TOKEN}!`)).not.toContain(TOKEN);
  });
  it('removes bearer / basic credentials', () => {
    expect(redactSecrets('Authorization: Bearer abc.def.ghi-jkl_mno')).not.toContain('abc.def');
    expect(redactSecrets('Basic dXNlcjpwYXNzd29yZA==')).not.toContain('dXNlcjpwYXNz');
  });
  it('removes key=value secrets', () => {
    expect(redactSecrets('connect failed password=hunter2 host=x')).not.toContain('hunter2');
    expect(redactSecrets('{"api_key": "sk-123456"}')).not.toContain('sk-123456');
  });
  it('removes e-mail addresses', () => {
    expect(redactSecrets('mailbox bob@example.com unknown')).toBe('mailbox <email> unknown');
  });
  it('leaves ordinary text alone', () => {
    expect(redactSecrets('payment PAY-2026-00001 confirmed')).toBe('payment PAY-2026-00001 confirmed');
  });
});

describe('safeErrorMessage / shortHash / redactContext', () => {
  it('redacts, collapses whitespace and bounds the length', () => {
    const msg = safeErrorMessage(new Error(`boom ${TOKEN}\n\n  more`), 40);
    expect(msg).not.toContain(TOKEN);
    expect(msg.length).toBeLessThanOrEqual(40);
    expect(msg).not.toContain('\n');
  });
  it('shortHash is stable, short and not reversible to the input', () => {
    expect(shortHash('123456789')).toBe(shortHash(123456789n));
    expect(shortHash('123456789')).toHaveLength(8);
    expect(shortHash('123456789')).not.toContain('123456789');
    expect(shortHash(null)).toBe('-');
  });
  it('masks sensitive keys in a log context', () => {
    const out = redactContext({ notificationId: 'n1', body: 'secret text', email: 'a@b.com', token: 'x', channel: 'TELEGRAM', note: `see ${TOKEN}` });
    expect(out).toMatchObject({ notificationId: 'n1', body: '<redacted>', email: '<redacted>', token: '<redacted>', channel: 'TELEGRAM' });
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });
});

describe('correlation ids', () => {
  it('are available inside withCorrelation and gone outside', () => {
    expect(currentCorrelationId()).toBeUndefined();
    withCorrelation(() => expect(isCorrelationId(currentCorrelationId())).toBe(true));
    expect(currentCorrelationId()).toBeUndefined();
  });
  it('reuse a valid id and replace an invalid one', () => {
    const id = '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11';
    withCorrelation(() => expect(currentCorrelationId()).toBe(id), id);
    withCorrelation(() => expect(currentCorrelationId()).not.toBe('nope'), 'nope');
  });
  it('the middleware honours a well-formed x-request-id, replaces a malformed one, and echoes it', () => {
    const run = (header?: string) => {
      const headers: Record<string, string> = {};
      let seen: string | undefined;
      correlationMiddleware({ headers: header ? { 'x-request-id': header } : {} } as any, { setHeader: (k: string, v: string) => (headers[k] = v) } as any, () => (seen = currentCorrelationId()));
      return { seen, echoed: headers['x-request-id'] };
    };
    const good = '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11';
    expect(run(good)).toEqual({ seen: good, echoed: good });
    const bad = run('<script>alert(1)</script>');
    expect(isCorrelationId(bad.seen)).toBe(true);
    expect(bad.echoed).toBe(bad.seen);
    expect(isCorrelationId(run().seen)).toBe(true);
  });
});
