import { ProviderRegistry } from '../common/provider-registry';
import { classifySmtpError, MailTransport, SmtpProvider } from './smtp.provider';

const smtpCfg = { enabled: true, host: 'smtp.example.com', port: 587, secure: false, from: 'Sky Link <no-reply@skylink.example>' };
const make = (over: Partial<MailTransport> = {}, enabled = true) => {
  const sent: any[] = [];
  const transport: MailTransport = { sendMail: async (m) => (sent.push(m), { messageId: String(m.messageId) }), verify: async () => true, ...over };
  const registry = new ProviderRegistry();
  const provider = new SmtpProvider({ smtp: { ...smtpCfg, enabled } } as any, registry, () => transport);
  return { provider, sent, registry };
};
const msg = (over: Record<string, unknown> = {}) => ({ deliveryId: 'd-1', channel: 'EMAIL' as const, address: 'agent@example.com', title: 'Payment confirmed', body: 'Line 1\nLine 2', format: 'text' as const, ...over });
const failure = async (p: Promise<unknown>) => p.then(() => { throw new Error('should have failed'); }, (e: any) => e);

describe('SmtpProvider', () => {
  it('registers itself under EMAIL and reports enabled / disabled', () => {
    const { provider, registry } = make();
    provider.onModuleInit();
    expect(registry.enabled('EMAIL')).toBe(provider);
    expect(make({}, false).provider.isEnabled()).toBe(false);
  });

  it('sends a plain-text message plus an escaped HTML alternative, from the configured sender', async () => {
    const { provider, sent } = make();
    await provider.send(msg({ body: 'Total <b>5</b> & more' }));
    expect(sent[0]).toMatchObject({ from: smtpCfg.from, to: 'agent@example.com', subject: 'Payment confirmed', text: 'Total <b>5</b> & more' });
    expect(sent[0].html).toContain('Total &lt;b&gt;5&lt;/b&gt; &amp; more'); // never interpreted as markup
    expect(sent[0].html).not.toContain('<b>');
  });

  it('uses a deterministic Message-ID, so a resend after a crash can be recognised as a duplicate', async () => {
    const { provider, sent } = make();
    await provider.send(msg({ deliveryId: 'abc-123' }));
    await provider.send(msg({ deliveryId: 'abc-123' }));
    expect(sent[0].messageId).toBe('<abc-123@skylink.example>');
    expect(sent[1].messageId).toBe(sent[0].messageId);
  });

  it('carries the correlation id as a header when there is one', async () => {
    const { provider, sent } = make();
    await provider.send(msg({ correlationId: '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11' }));
    expect(sent[0].headers).toEqual({ 'X-Correlation-Id': '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11' });
  });

  it('header injection: CR/LF in the subject or address never reach the transport', async () => {
    const { provider, sent } = make();
    await provider.send(msg({ title: 'Hello\r\nBcc: attacker@evil.com' }));
    expect(sent[0].subject).not.toMatch(/[\r\n]/);
    const bad = await failure(provider.send(msg({ address: 'victim@example.com\r\nBcc: attacker@evil.com' })));
    expect(bad.kind).toBe('RECIPIENT_UNREACHABLE');
    expect(sent).toHaveLength(1);
  });

  it.each(['', 'no-at-sign', 'a@b', 'a b@example.com', '<a@example.com>', 'a@example.com, b@example.com'])('refuses the invalid address "%s" without sending', async (address) => {
    const { provider, sent } = make();
    const e = await failure(provider.send(msg({ address })));
    expect(e.kind).toBe('RECIPIENT_UNREACHABLE');
    expect(sent).toHaveLength(0);
  });

  it('a PERMANENT error (not a retry loop) when used while not configured', async () => {
    expect(await failure(make({}, false).provider.send(msg()))).toMatchObject({ kind: 'PERMANENT', code: 'NOT_CONFIGURED' });
  });

  it('health: ok when the server answers, a classified message when it does not', async () => {
    expect((await make().provider.health()).ok).toBe(true);
    const down = await make({ verify: async () => Promise.reject(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })) }).provider.health();
    expect(down.ok).toBe(false);
    expect(down.detail).toMatch(/smtp send failed/);
  });
});

describe('SMTP error classification', () => {
  it.each([
    [{ code: 'EAUTH', responseCode: 535 }, 'PERMANENT'], // wrong credentials: an operator must fix it
    [{ responseCode: 550 }, 'RECIPIENT_UNREACHABLE'], // mailbox unavailable
    [{ responseCode: 553 }, 'RECIPIENT_UNREACHABLE'],
    [{ code: 'EENVELOPE' }, 'RECIPIENT_UNREACHABLE'],
    [{ responseCode: 421 }, 'TRANSIENT'], // service not available
    [{ responseCode: 451 }, 'TRANSIENT'], // local error: try later
    [{ responseCode: 554 }, 'RECIPIENT_UNREACHABLE'],
    [{ responseCode: 500 }, 'PERMANENT'],
    [{ code: 'ETIMEDOUT' }, 'TRANSIENT'],
    [{ code: 'ECONNECTION' }, 'TRANSIENT'],
    [{ code: 'ESOCKET' }, 'TRANSIENT'],
    [new Error('anything else'), 'TRANSIENT'],
  ])('%j -> %s', (err, kind) => {
    expect(classifySmtpError(err).kind).toBe(kind);
  });

  it('never repeats the server\'s text (it can echo addresses or credentials)', () => {
    const e = classifySmtpError({ responseCode: 550, message: '550 5.1.1 <victim@example.com> user unknown; password=hunter2' });
    expect(e.message).not.toContain('victim@example.com');
    expect(e.message).not.toContain('hunter2');
  });
});
