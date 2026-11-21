import { assertConfigForBoot, loadIntegrationsConfig } from './integrations.config';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const SECRET = 'a-very-long-webhook-secret-123';
const load = (env: Record<string, string>) => loadIntegrationsConfig(env as NodeJS.ProcessEnv);

describe('integration configuration (validated once, in one place)', () => {
  it('nothing configured: both channels are off and there are no problems', () => {
    const c = load({});
    expect(c.telegram.enabled).toBe(false);
    expect(c.telegram.mode).toBe('off');
    expect(c.smtp.enabled).toBe(false);
    expect(c.problems).toEqual([]);
  });

  it('a token alone does NOT start Telegram: the mode must be chosen explicitly (a real token in .env cannot start consuming a live bot by accident)', () => {
    const c = load({ TELEGRAM_BOT_TOKEN: TOKEN });
    expect(c.telegram.enabled).toBe(false);
    expect(c.telegram.mode).toBe('off');
  });

  it('polling mode (local development) needs only the token', () => {
    const c = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'polling' });
    expect(c.telegram).toMatchObject({ enabled: true, mode: 'polling', token: TOKEN });
    expect(c.problems).toEqual([]);
  });

  it('polling mode starts even with a placeholder / short webhook secret and URL left in .env (they matter only in webhook mode)', () => {
    const c = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'polling', TELEGRAM_WEBHOOK_SECRET: 'change-me', TELEGRAM_WEBHOOK_URL: 'http://not-https' });
    expect(c.problems).toEqual([]);
    expect(c.telegram).toMatchObject({ enabled: true, mode: 'polling', token: TOKEN });
    expect(c.telegram.webhookSecret).toBeUndefined(); // not carried over, so the webhook guard stays closed
  });

  it('webhook mode (production) needs the secret and an https URL', () => {
    const ok = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_WEBHOOK_URL: 'https://crm.example.com/api/v1/integrations/telegram/webhook' });
    expect(ok.telegram).toMatchObject({ enabled: true, mode: 'webhook' });
    expect(ok.problems).toEqual([]);

    const noSecret = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_URL: 'https://x.example.com/hook' });
    expect(noSecret.telegram.enabled).toBe(false);
    expect(noSecret.problems.join()).toMatch(/webhook mode needs/);

    const http = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_WEBHOOK_URL: 'http://x.example.com/hook' });
    expect(http.telegram.enabled).toBe(false);
    expect(http.problems.join()).toMatch(/https/);
  });

  it('rejects a malformed token, a short or illegal webhook secret, an unknown mode', () => {
    expect(load({ TELEGRAM_BOT_TOKEN: 'not-a-token-at-all-really-long', TELEGRAM_MODE: 'polling' }).problems.join()).toMatch(/token/i);
    expect(load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 'short', TELEGRAM_WEBHOOK_URL: 'https://x.example.com/h' }).telegram.enabled).toBe(false);
    expect(load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 'has spaces and symbols !!!!!!!!', TELEGRAM_WEBHOOK_URL: 'https://x.example.com/h' }).telegram.enabled).toBe(false);
    expect(load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'carrier-pigeon' }).telegram.enabled).toBe(false);
  });

  it('problem messages never contain the token or the secret', () => {
    const c = load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 'bad secret!', TELEGRAM_WEBHOOK_URL: 'http://x' });
    const text = c.problems.join('\n');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('bad secret!');
  });

  describe('SMTP', () => {
    const smtp = { SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_FROM: 'Sky Link <no-reply@example.com>', SMTP_USER: 'u', SMTP_PASSWORD: 'p' };
    it('a complete configuration enables e-mail; port 465 implies TLS', () => {
      expect(load(smtp).smtp).toMatchObject({ enabled: true, host: 'smtp.example.com', port: 587, secure: false });
      expect(load({ ...smtp, SMTP_PORT: '465' }).smtp.secure).toBe(true);
    });
    it('needs a sender address', () => {
      const { SMTP_FROM: _omit, ...noFrom } = smtp;
      const c = load(noFrom);
      expect(c.smtp.enabled).toBe(false);
      expect(c.problems.join()).toMatch(/SMTP/);
    });
    it('user and password come together', () => {
      const c = load({ ...smtp, SMTP_PASSWORD: '' });
      expect(c.smtp.enabled).toBe(false);
      expect(c.problems.join()).toMatch(/together/);
    });
    it('never leaks the password into problems', () => {
      const c = load({ ...smtp, SMTP_PORT: '99999', SMTP_PASSWORD: 'super-secret-pw' });
      expect(c.problems.join()).not.toContain('super-secret-pw');
    });
  });

  describe('production boot', () => {
    it('refuses to start with a half-configured integration', () => {
      const env = { NODE_ENV: 'production', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook' } as unknown as NodeJS.ProcessEnv;
      expect(() => assertConfigForBoot(loadIntegrationsConfig(env), env)).toThrow(/Invalid integration configuration/);
    });
    it('development only warns', () => {
      const env = { NODE_ENV: 'development', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook' } as unknown as NodeJS.ProcessEnv;
      expect(() => assertConfigForBoot(loadIntegrationsConfig(env), env)).not.toThrow();
    });
    it('a clean production configuration boots', () => {
      const env = { NODE_ENV: 'production' } as unknown as NodeJS.ProcessEnv;
      expect(() => assertConfigForBoot(loadIntegrationsConfig(env), env)).not.toThrow();
    });
  });
});
