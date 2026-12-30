import { loadIntegrationsConfig } from '../common/integrations.config';
import { ProviderRegistry } from '../common/provider-registry';
import { ResendTransport } from './resend.transport';
import { SmtpProvider } from './smtp.provider';

const env = { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_secret_key', EMAIL_FROM: 'no-reply@agency.example', EMAIL_FROM_NAME: 'Yasin Travel', EMAIL_DELIVERY_MODE: 'test', EMAIL_ALLOWED_RECIPIENTS: 'owner@example.com' };
const load = (over: Record<string, string> = {}) => loadIntegrationsConfig({ ...env, ...over } as unknown as NodeJS.ProcessEnv);
const setup = (status: number, body: unknown) => {
  const calls: Array<{ url: string; init: any }> = [];
  const http: any = async (url: string, init: any) => (calls.push({ url, init }), new Response(JSON.stringify(body), { status }));
  const provider = new SmtpProvider({ smtp: load().smtp } as any, new ProviderRegistry(), (c) => new ResendTransport(c, http));
  return { calls, provider };
};
const msg = (address = 'owner@example.com') => ({ deliveryId: 'd-1', channel: 'EMAIL' as const, address, title: 'Hello', body: 'Text', format: 'text' as const });

describe('Resend (EMAIL_PROVIDER=resend)', () => {
  it('needs no SMTP host; an old EMAIL_HOST is ignored', () => {
    const c = load({ EMAIL_HOST: 'smtp.com', EMAIL_USERNAME: 'x' });
    expect(c.problems).toEqual([]);
    expect(c.smtp).toMatchObject({ enabled: true, provider: 'resend', apiKey: 're_test_secret_key', from: '"Yasin Travel" <no-reply@agency.example>' });
  });

  it('without a key it stays off and says so, without printing the value; the delivery mode rules still apply', () => {
    for (const bad of [{ RESEND_API_KEY: '' }, { RESEND_API_KEY: 'wrong-value' }]) {
      const c = load(bad);
      expect(c.smtp.enabled).toBe(false);
      expect(c.problems.join()).toMatch(/RESEND_API_KEY/);
      expect(c.problems.join()).not.toContain('wrong-value');
    }
    expect(load({ EMAIL_DELIVERY_MODE: 'live' }).smtp.enabled).toBe(false);
  });

  it('a key alone changes nothing: SMTP settings keep working until EMAIL_PROVIDER says resend', () => {
    expect(load({ EMAIL_PROVIDER: '', EMAIL_HOST: 'smtp.example.com' }).smtp).toMatchObject({ enabled: true, provider: 'smtp', host: 'smtp.example.com' });
  });

  it('sends over HTTPS with the same idempotency key every time', async () => {
    const { calls, provider } = setup(200, { id: 'resend-id' });
    expect(provider.name).toBe('resend');
    expect(await provider.send(msg())).toEqual({ providerMessageId: 'resend-id' });
    await provider.send(msg());
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ from: '"Yasin Travel" <no-reply@agency.example>', to: ['owner@example.com'], subject: 'Hello', text: 'Text' });
    expect(calls.map((c) => c.init.headers['Idempotency-Key'])).toEqual(['d-1@agency.example', 'd-1@agency.example']);
  });

  it('test mode still blocks everyone outside the allowlist, before any request', async () => {
    const { calls, provider } = setup(200, {});
    await expect(provider.send(msg('customer@example.com'))).rejects.toMatchObject({ code: 'TEST_MODE_RECIPIENT_BLOCKED' });
    expect(calls).toEqual([]);
  });

  it.each([
    [401, { name: 'validation_error', message: 'API key is invalid' }, 'PERMANENT', 'EAUTH'],
    [403, { name: 'validation_error', message: 'The gmail.com domain is not verified.' }, 'PERMANENT', 'SENDER_DOMAIN_NOT_VERIFIED'],
    [403, { name: 'validation_error', message: 'You can only send testing emails to your own email address (a@b.co). To send to others, verify a domain.' }, 'PERMANENT', 'RESEND_TEST_SENDER_ONLY'],
    [422, { name: 'validation_error', message: 'Invalid `to` field.' }, 'RECIPIENT_UNREACHABLE', 'BAD_ADDRESS'],
    [429, { name: 'rate_limit_exceeded' }, 'TRANSIENT', 'rate_limit_exceeded'],
    [500, {}, 'TRANSIENT', '500'],
  ])('%i %j is %s %s, and the text (it can hold an address) is not repeated', async (status, body, kind, code) => {
    const e: any = await setup(status, body).provider.send(msg()).catch((x) => x);
    expect(e).toMatchObject({ kind, code });
    expect(e.message).not.toContain('a@b.co');
  });

  it('health: the sender domain must be verified; a sending-only key is accepted', async () => {
    expect(await setup(200, { data: [{ name: 'agency.example', status: 'verified' }] }).provider.health()).toEqual({ ok: true });
    expect(await setup(401, { name: 'restricted_api_key' }).provider.health()).toEqual({ ok: true });
    expect(await setup(200, { data: [{ name: 'agency.example', status: 'pending' }] }).provider.health()).toMatchObject({ ok: false, detail: expect.stringContaining('not verified') });
  });
});
