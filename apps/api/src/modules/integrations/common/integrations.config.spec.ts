import { assertConfigForBoot, loadIntegrationsConfig, recipientAllowed } from './integrations.config';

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
    // production-style settings: outside production e-mail additionally needs an allowlist (tested below)
    const smtp = { NODE_ENV: 'production', EMAIL_DELIVERY_MODE: 'live', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_FROM: 'Yasin Travel <no-reply@example.com>', SMTP_USER: 'u', SMTP_PASSWORD: 'p' };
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

    describe('EMAIL_* names', () => {
      const email = { NODE_ENV: 'production', EMAIL_DELIVERY_MODE: 'live', EMAIL_PROVIDER: 'smtp', EMAIL_HOST: 'smtp.resend.com', EMAIL_PORT: '465', EMAIL_USERNAME: 'resend', EMAIL_PASSWORD: 're_secret', EMAIL_FROM: 'no-reply@agency.example', EMAIL_FROM_NAME: 'Yasin Travel' };
      it('enables e-mail and builds the sender from EMAIL_FROM + EMAIL_FROM_NAME', () => {
        expect(load(email).smtp).toMatchObject({ enabled: true, host: 'smtp.resend.com', port: 465, secure: true, user: 'resend', from: '"Yasin Travel" <no-reply@agency.example>' });
      });
      it('EMAIL_* wins over the older SMTP_* names', () => {
        expect(load({ ...smtp, ...email }).smtp.host).toBe('smtp.resend.com');
      });
      it('a header-injection attempt in the sender name is neutralised', () => {
        const c = load({ ...email, EMAIL_FROM_NAME: 'Agency\r\nBcc: evil@x.com"<' });
        expect(c.smtp.from).not.toMatch(/[\r\n]/);
        expect(c.smtp.from).not.toContain('<evil');
      });
      it('EMAIL_PROVIDER=off disables sending even when a host is configured; unknown providers are reported', () => {
        expect(load({ ...email, EMAIL_PROVIDER: 'off' }).smtp.enabled).toBe(false);
        const c = load({ ...email, EMAIL_PROVIDER: 'carrier-pigeon' });
        expect(c.smtp.enabled).toBe(false);
        expect(c.problems.join()).toMatch(/not supported/);
      });
      it('timeouts are configurable and bounded', () => {
        expect(load({ ...email, EMAIL_CONNECTION_TIMEOUT_MS: '8000', EMAIL_SOCKET_TIMEOUT_MS: '20000' }).smtp).toMatchObject({ connectionTimeoutMs: 8000, socketTimeoutMs: 20000 });
        expect(load({ ...email, EMAIL_CONNECTION_TIMEOUT_MS: '1' }).smtp.enabled).toBe(false);
      });
      it('never leaks the password into problems', () => {
        expect(load({ ...email, EMAIL_PORT: '99999' }).problems.join()).not.toContain('re_secret');
      });

      describe('delivery must be chosen explicitly and fails CLOSED (EMAIL_DELIVERY_MODE + NODE_ENV + EMAIL_ALLOWED_RECIPIENTS)', () => {
        const { EMAIL_DELIVERY_MODE: _m, NODE_ENV: _n, ...base } = email;
        const OWNER = 'owner@gmail.com';
        // [NODE_ENV, EMAIL_DELIVERY_MODE, EMAIL_ALLOWED_RECIPIENTS, enabled?, problem]
        it.each([
          // the only unrestricted combination: production AND live AND no allowlist
          ['production', 'live', '', true, null],
          // test mode with a valid allowlist works anywhere (dev, test, staging, unset, production)
          ['development', 'test', OWNER, true, null],
          ['test', 'test', OWNER, true, null],
          ['staging', 'test', OWNER, true, null],
          [undefined, 'test', OWNER, true, null],
          ['production', 'test', OWNER, true, null],
          // NODE_ENV alone is never enough: no / unknown mode = disabled, also in production
          ['production', undefined, '', false, /EMAIL_DELIVERY_MODE must be set/],
          ['production', 'LIVE-ish', '', false, /EMAIL_DELIVERY_MODE must be set/],
          ['development', undefined, OWNER, false, /EMAIL_DELIVERY_MODE must be set/],
          [undefined, undefined, '', false, /EMAIL_DELIVERY_MODE must be set/],
          // live outside production = disabled, whatever NODE_ENV says
          ['development', 'live', '', false, /live is only allowed with NODE_ENV=production/],
          ['test', 'live', '', false, /live is only allowed with NODE_ENV=production/],
          ['staging', 'live', '', false, /live is only allowed with NODE_ENV=production/],
          [undefined, 'live', '', false, /live is only allowed with NODE_ENV=production \(NODE_ENV is "unset"\)/],
          ['Production', 'live', '', false, /live is only allowed with NODE_ENV=production/], // exact value only
          // test mode needs a real allowlist
          ['development', 'test', '', false, /test needs EMAIL_ALLOWED_RECIPIENTS/],
          ['production', 'test', '', false, /test needs EMAIL_ALLOWED_RECIPIENTS/],
          ['development', 'test', ' , ; ', false, /test needs EMAIL_ALLOWED_RECIPIENTS/],
          ['development', 'test', 'not-an-address', false, /contains an invalid address/],
          ['development', 'test', `${OWNER}, typo@`, false, /contains an invalid address/],
          // live with an allowlist is contradictory: disabled rather than guessing
          ['production', 'live', OWNER, false, /live must not have EMAIL_ALLOWED_RECIPIENTS/],
        ] as Array<[string | undefined, string | undefined, string, boolean, RegExp | null]>)(
          'NODE_ENV=%s, EMAIL_DELIVERY_MODE=%s, allowlist="%s" -> enabled=%s',
          (nodeEnv, mode, allow, enabled, problem) => {
            const env: Record<string, string> = { ...base, EMAIL_ALLOWED_RECIPIENTS: allow };
            if (nodeEnv !== undefined) env.NODE_ENV = nodeEnv;
            if (mode !== undefined) env.EMAIL_DELIVERY_MODE = mode;
            const c = load(env);
            expect(c.smtp.enabled).toBe(enabled);
            if (problem) expect(c.problems.join(' | ')).toMatch(problem);
            else expect(c.problems).toEqual([]);
            // the settings are kept when disabled (so they can be checked), and the password never leaks into problems
            expect(c.smtp.host).toBe('smtp.resend.com');
            expect(c.problems.join()).not.toContain('re_secret');
            // whenever e-mail is on outside the one live combination, the allowlist restricts it
            if (enabled && !(nodeEnv === 'production' && mode === 'live')) expect(recipientAllowed(c.smtp, 'customer@real.example')).toBe(false);
          },
        );

        it('production starts with wrong e-mail settings, but e-mail is off and the reason is reported', () => {
          for (const wrong of [{}, { EMAIL_DELIVERY_MODE: 'live', EMAIL_ALLOWED_RECIPIENTS: OWNER }, { EMAIL_DELIVERY_MODE: 'live', EMAIL_PROVIDER: 'resend' }, { EMAIL_DELIVERY_MODE: 'live', EMAIL_FROM: '' }, { EMAIL_DELIVERY_MODE: 'test' }]) {
            const env = { ...base, NODE_ENV: 'production', ...wrong } as unknown as NodeJS.ProcessEnv;
            const c = loadIntegrationsConfig(env);
            expect(() => assertConfigForBoot(c, env)).not.toThrow();
            expect(c.smtp.enabled).toBe(false);
            expect(c.problems.length).toBeGreaterThan(0);
          }
        });
        it('a wrong Telegram setting still stops production, also next to a wrong e-mail setting', () => {
          const env = { ...base, NODE_ENV: 'production', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook' } as unknown as NodeJS.ProcessEnv;
          expect(() => assertConfigForBoot(loadIntegrationsConfig(env), env)).toThrow(/Telegram/);
        });
        it('quotes and spaces copied into a hosting dashboard are ignored', () => {
          const c = load({ NODE_ENV: 'production', EMAIL_PROVIDER: ' Resend ', RESEND_API_KEY: '"re_abcdefgh12345"', EMAIL_FROM: "'no-reply@agency.example' ", EMAIL_DELIVERY_MODE: '"live"' });
          expect(c.problems).toEqual([]);
          expect(c.smtp).toMatchObject({ enabled: true, provider: 'resend', apiKey: 're_abcdefgh12345', from: 'no-reply@agency.example' });
        });
        it('development with the same mistake only warns (the API starts with e-mail off)', () => {
          const env = { ...base, NODE_ENV: 'development', EMAIL_DELIVERY_MODE: 'live' } as unknown as NodeJS.ProcessEnv;
          expect(() => assertConfigForBoot(loadIntegrationsConfig(env), env)).not.toThrow();
          expect(loadIntegrationsConfig(env).smtp.enabled).toBe(false);
        });
        it('switching NODE_ENV to production does NOT lift test mode: the allowlist still applies', () => {
          const c = load({ ...base, NODE_ENV: 'production', EMAIL_DELIVERY_MODE: 'test', EMAIL_ALLOWED_RECIPIENTS: OWNER });
          expect(c.smtp).toMatchObject({ enabled: true, deliveryMode: 'test', allowedRecipients: [OWNER] });
          expect(recipientAllowed(c.smtp, 'customer@real.example')).toBe(false);
        });
      });

      describe('test mode (EMAIL_ALLOWED_RECIPIENTS)', () => {
        const testMode = { ...email, NODE_ENV: 'development', EMAIL_DELIVERY_MODE: 'test' };
        it('live delivery has no allowlist: every recipient is allowed', () => {
          const c = load(email).smtp;
          expect(c).toMatchObject({ enabled: true, deliveryMode: 'live', allowedRecipients: [] });
          expect(recipientAllowed(c, 'anyone@customer.example')).toBe(true);
        });
        it('only the listed addresses are allowed: whole address, case-insensitive, trimmed; comma / space / semicolon separated', () => {
          const c = load({ ...testMode, EMAIL_ALLOWED_RECIPIENTS: ' Owner@Gmail.com, second@agency.example;third@agency.example ' }).smtp;
          expect(c.enabled).toBe(true);
          expect(c.allowedRecipients).toEqual(['owner@gmail.com', 'second@agency.example', 'third@agency.example']);
          expect(recipientAllowed(c, 'OWNER@gmail.com ')).toBe(true);
          expect(recipientAllowed(c, 'customer@gmail.com')).toBe(false);
          expect(recipientAllowed(c, 'xowner@gmail.com')).toBe(false); // no partial / suffix matches
          expect(recipientAllowed(c, 'owner@gmail.com.evil.example')).toBe(false);
          expect(recipientAllowed(c, null)).toBe(false);
        });
        it('an invalid entry is reported (without echoing it), disables e-mail and never widens the list', () => {
          const c = load({ ...testMode, EMAIL_ALLOWED_RECIPIENTS: 'owner@gmail.com, not-an-address' });
          expect(c.smtp.enabled).toBe(false);
          expect(c.problems.join()).toMatch(/EMAIL_ALLOWED_RECIPIENTS has 1 invalid/);
          expect(c.problems.join()).not.toContain('not-an-address');
          expect(recipientAllowed(c.smtp, 'someone@else.example')).toBe(false);
        });
      });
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
