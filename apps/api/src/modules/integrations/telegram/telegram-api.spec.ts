import { FetchLike } from '../common/http';
import { ProviderError } from '../common/provider-error';
import { ProviderRegistry } from '../common/provider-registry';
import { classifyTelegramError, TelegramApi } from './telegram-api';
import { TelegramProvider, TELEGRAM_MAX_TEXT, truncateForTelegram } from './telegram.provider';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const cfg = { token: TOKEN, apiBase: 'https://api.telegram.org' };
const reply = (status: number, body: unknown): ReturnType<FetchLike> => Promise.resolve({ status, ok: status >= 200 && status < 300, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

const apiWith = (fn: FetchLike) => new TelegramApi(cfg, fn);
const failure = async (p: Promise<unknown>) => p.then(() => { throw new Error('should have failed'); }, (e) => e as ProviderError);

describe('Telegram API error classification', () => {
  it('429 -> RATE_LIMITED with the provider retry_after', async () => {
    const e = await failure(apiWith(() => reply(429, { ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } })).sendMessage('1', 'x'));
    expect(e).toMatchObject({ kind: 'RATE_LIMITED', retryAfterMs: 7000 });
  });

  it.each([
    [403, 'Forbidden: bot was blocked by the user'],
    [403, 'Forbidden: user is deactivated'],
    [400, 'Bad Request: chat not found'],
    [400, 'Bad Request: have no rights to send a message'],
  ])('%s "%s" -> RECIPIENT_UNREACHABLE (never retried)', async (code, description) => {
    const e = await failure(apiWith(() => reply(code, { ok: false, error_code: code, description })).sendMessage('1', 'x'));
    expect(e.kind).toBe('RECIPIENT_UNREACHABLE');
    expect(e.isFinal).toBe(true);
  });

  it('401 (revoked token) and 404 -> PERMANENT; 409 (webhook/polling clash) -> PERMANENT; other 400 -> PERMANENT', async () => {
    for (const [status, description] of [[401, 'Unauthorized'], [404, 'Not Found'], [409, 'Conflict: terminated by other getUpdates request'], [400, 'Bad Request: message is too long']] as const) {
      const e = await failure(apiWith(() => reply(status, { ok: false, error_code: status, description })).sendMessage('1', 'x'));
      expect([status, e.kind]).toEqual([status, 'PERMANENT']);
    }
  });

  it('5xx -> TRANSIENT', async () => {
    const e = await failure(apiWith(() => reply(502, { ok: false, error_code: 502, description: 'Bad Gateway' })).sendMessage('1', 'x'));
    expect(e.kind).toBe('TRANSIENT');
  });

  it('an unreadable response (a proxy error page) is TRANSIENT on 5xx and PERMANENT on 4xx', async () => {
    expect((await failure(apiWith(() => reply(503, '<html>Service Unavailable</html>')).sendMessage('1', 'x'))).kind).toBe('TRANSIENT');
    expect((await failure(apiWith(() => reply(400, 'garbage')).sendMessage('1', 'x'))).kind).toBe('PERMANENT');
  });

  it('a network failure and a timeout are TRANSIENT', async () => {
    const net = await failure(apiWith(() => Promise.reject(new Error('ECONNRESET'))).sendMessage('1', 'x'));
    expect(net).toMatchObject({ kind: 'TRANSIENT', code: 'NETWORK' });
    const slow = new TelegramApi(cfg, (_u, init) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
    const timeout = await failure(slow.call('sendMessage', {}, 20));
    expect(timeout).toMatchObject({ kind: 'TRANSIENT', code: 'TIMEOUT' });
  });

  it('the bot token never appears in any error, whatever went wrong', async () => {
    const cases: FetchLike[] = [
      () => reply(403, { ok: false, error_code: 403, description: `blocked ${TOKEN}` }),
      () => reply(500, `oops ${TOKEN}`),
      () => Promise.reject(new Error(`getaddrinfo ENOTFOUND https://api.telegram.org/bot${TOKEN}/sendMessage`)),
    ];
    for (const c of cases) {
      const e = await failure(apiWith(c).sendMessage('1', 'x'));
      expect(e.message).not.toContain(TOKEN);
      expect(e.message).not.toContain('AAHdqTcv');
    }
  });

  it('classifyTelegramError is usable on its own', () => {
    expect(classifyTelegramError('sendMessage', 500, null).kind).toBe('TRANSIENT');
  });
});

describe('Telegram API calls', () => {
  it('posts JSON to the token URL and returns the result', async () => {
    let url = '';
    let body: any;
    const api = apiWith((u, init) => {
      url = u;
      body = JSON.parse(init.body!);
      return reply(200, { ok: true, result: { message_id: 4242 } });
    });
    const sent = await api.sendMessage('777', 'hello');
    expect(sent.message_id).toBe(4242);
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(body).toMatchObject({ chat_id: '777', text: 'hello', disable_web_page_preview: true });
    expect(body.parse_mode).toBeUndefined(); // plain text unless asked
  });

  it('webhook registration carries the secret token and only the update types we handle', async () => {
    let body: any;
    await apiWith((_u, init) => {
      body = JSON.parse(init.body!);
      return reply(200, { ok: true, result: true });
    }).setWebhook('https://x.example.com/hook', 'secret-secret-secret');
    expect(body).toMatchObject({ url: 'https://x.example.com/hook', secret_token: 'secret-secret-secret', allowed_updates: ['message', 'my_chat_member', 'callback_query'] });
  });

  it('downloads a file by its id; a failure never shows the address, which holds the token', async () => {
    const urls: string[] = [];
    const api = (status: number) => apiWith(((u: string) => {
      urls.push(u);
      return u.includes('/file/') ? { status, ok: status === 200, headers: { get: () => null }, text: async () => '', arrayBuffer: async () => new Uint8Array([1, 2]).buffer } : reply(200, { ok: true, result: { file_path: 'photos/1.jpg' } });
    }) as any);
    expect([...(await api(200).downloadFile('f'))]).toEqual([1, 2]);
    expect(urls[1]).toMatch(/\/file\/bot[^/]+\/photos\/1\.jpg$/);
    for (const [status, kind] of [[404, 'PERMANENT'], [502, 'TRANSIENT']] as const) {
      const e: any = await api(status).downloadFile('f').catch((x) => x);
      expect(e.kind).toBe(kind);
      expect(e.message).not.toMatch(/bot|photos/);
    }
  });

  it('long polling asks for the same update types, or tapped buttons would never arrive', async () => {
    let body: any;
    await apiWith((_u, init) => {
      body = JSON.parse(init.body!);
      return reply(200, { ok: true, result: [] });
    }).getUpdates(undefined, 1);
    expect(body.allowed_updates).toEqual(['message', 'my_chat_member', 'callback_query']);
  });
});

describe('TelegramProvider', () => {
  const make = (enabled = true, fn: FetchLike = () => reply(200, { ok: true, result: { message_id: 9 } })) => {
    const registry = new ProviderRegistry();
    const config: any = { telegram: { enabled, mode: enabled ? 'polling' : 'off', token: TOKEN, apiBase: cfg.apiBase, botUsername: 'bot' } };
    const p = new TelegramProvider(config, registry);
    (p as any).api = new TelegramApi(cfg, fn);
    return { p, registry };
  };

  it('registers itself and reports whether it is enabled', () => {
    const { p, registry } = make();
    p.onModuleInit();
    expect(registry.get('TELEGRAM')).toBe(p);
    expect(registry.enabled('TELEGRAM')).toBe(p);
    expect(make(false).p.isEnabled()).toBe(false);
  });

  it('sends the title and body; the provider message id comes back as a string', async () => {
    const { p } = make();
    expect(await p.send({ deliveryId: 'd1', channel: 'TELEGRAM', address: '123', title: 'Title', body: 'Body', format: 'text' })).toEqual({ providerMessageId: '9' });
  });

  it('shows one button per row; a message without buttons is sent exactly as before', async () => {
    const bodies: any[] = [];
    const { p } = make(true, (_u, init) => {
      bodies.push(JSON.parse(init.body!));
      return reply(200, { ok: true, result: { message_id: 9 } });
    });
    const m = { deliveryId: 'd1', channel: 'TELEGRAM' as const, address: '123', body: 'Body', format: 'text' as const };
    await p.send({ ...m, buttons: [{ text: 'A', data: 'a' }, { text: 'B', data: 'b' }] });
    await p.send(m);
    expect(bodies[0].reply_markup).toEqual({ inline_keyboard: [[{ text: 'A', callback_data: 'a' }], [{ text: 'B', callback_data: 'b' }]] });
    expect(bodies[1]).toEqual({ chat_id: '123', text: 'Body', disable_web_page_preview: true });
  });

  it('truncates text to Telegram\'s 4096-character limit', () => {
    expect(truncateForTelegram('a'.repeat(5000))).toHaveLength(TELEGRAM_MAX_TEXT);
    expect(truncateForTelegram('short')).toBe('short');
  });

  it('refuses a bad chat id without calling Telegram', async () => {
    const fn = jest.fn();
    const { p } = make(true, fn as any);
    const e = await failure(p.send({ deliveryId: 'd', channel: 'TELEGRAM', address: '12; DROP', body: 'x', format: 'text' }));
    expect(e.kind).toBe('RECIPIENT_UNREACHABLE');
    expect(fn).not.toHaveBeenCalled();
  });

  it('is a PERMANENT error (not a retry loop) when used while not configured', async () => {
    const e = await failure(make(false).p.send({ deliveryId: 'd', channel: 'TELEGRAM', address: '1', body: 'x', format: 'text' }));
    expect(e).toMatchObject({ kind: 'PERMANENT', code: 'NOT_CONFIGURED' });
  });
});
