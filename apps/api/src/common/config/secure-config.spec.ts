import { assertSecureConfig, checkSecureConfig, parseTrustProxy } from './secure-config';

const GOOD = {
  NODE_ENV: 'production',
  JWT_SECRET: 'q8Zr3Jm9XvLk2TnB7pWc4YdFh6SgA1eUo5Ri0MbVxNzPjKtHwQy',
  DATABASE_URL: 'postgresql://agency:Xk29-vPq83Lm@db.internal:5432/agency',
  FRONTEND_URL: 'https://crm.example.com',
  JWT_ACCESS_EXPIRY: '15m',
};
const settings = (env: Record<string, string | undefined>) => checkSecureConfig(env).map((p) => p.setting);

describe('secure configuration check', () => {
  it('a sound production configuration has no problems', () => {
    expect(checkSecureConfig(GOOD)).toEqual([]);
    expect(() => assertSecureConfig(GOOD)).not.toThrow();
  });

  describe('JWT_SECRET', () => {
    it.each([
      ['missing', undefined],
      ['too short', 'abc123XYZ'],
      ['31 characters', 'q8Zr3Jm9XvLk2TnB7pWc4YdFh6SgA1e'],
      ['all one character', 'a'.repeat(64)],
      ['two characters repeated', 'ab'.repeat(40)],
      ['the compose-file placeholder', 'supersecret-jwt-key-replace-in-production-random-64-characters'],
      ['the .env.example placeholder', 'change-me-to-a-random-64-char-string'],
      ['an example value', 'my-example-jwt-key-0123456789-abcdefghijklmnop'],
    ])('rejects %s', (_n, value) => {
      expect(settings({ ...GOOD, JWT_SECRET: value })).toContain('JWT_SECRET');
    });

    it('accepts a random 64-byte secret', () => {
      expect(settings({ ...GOOD, JWT_SECRET: 'x7Kq2pLm9ZvT4nBc8WdYfHs3GjRa6EuOi1Pk5NbVtMzXwQy0AhJe2CrUgFl7DoSb' })).not.toContain('JWT_SECRET');
    });
  });

  describe('DATABASE_URL', () => {
    it.each([
      ['missing', undefined],
      ['no password', 'postgresql://agency@db:5432/agency'],
      ['the default "postgres"', 'postgresql://postgres:postgres@db:5432/agency'],
      ['the compose default', 'postgresql://postgres:postgrespassword@db:5432/agency'],
      ['a short password', 'postgresql://agency:abc123@db:5432/agency'],
      ['not a URL', 'not-a-url'],
    ])('rejects %s', (_n, value) => {
      expect(settings({ ...GOOD, DATABASE_URL: value })).toContain('DATABASE_URL');
    });

    it('handles URL-encoded passwords', () => {
      expect(settings({ ...GOOD, DATABASE_URL: 'postgresql://agency:Xk29%2FvPq83Lm@db:5432/agency' })).not.toContain('DATABASE_URL');
    });
  });

  it('FRONTEND_URL must be https', () => {
    expect(settings({ ...GOOD, FRONTEND_URL: 'http://crm.example.com' })).toContain('FRONTEND_URL');
    expect(settings({ ...GOOD, FRONTEND_URL: undefined })).toContain('FRONTEND_URL');
  });

  it('access tokens cannot be long-lived (they cannot be revoked)', () => {
    expect(settings({ ...GOOD, JWT_ACCESS_EXPIRY: '12h' })).toContain('JWT_ACCESS_EXPIRY');
    expect(settings({ ...GOOD, JWT_ACCESS_EXPIRY: '1d' })).toContain('JWT_ACCESS_EXPIRY');
    expect(settings({ ...GOOD, JWT_ACCESS_EXPIRY: '60m' })).not.toContain('JWT_ACCESS_EXPIRY');
  });

  describe('assertSecureConfig', () => {
    it('stops production with every problem listed, and never prints a secret value', () => {
      const bad = { ...GOOD, JWT_SECRET: 'supersecret-short', DATABASE_URL: 'postgresql://postgres:postgres@db/x' };
      let message = '';
      try {
        assertSecureConfig(bad);
      } catch (e: any) {
        message = e.message;
      }
      expect(message).toMatch(/Refusing to start/);
      expect(message).toContain('JWT_SECRET');
      expect(message).toContain('DATABASE_URL');
      expect(message).not.toContain('supersecret-short');
      expect(message).not.toContain('postgres:postgres');
    });

    it('outside production the same problems are only returned (to be logged), not fatal', () => {
      const dev = { ...GOOD, NODE_ENV: 'development', JWT_SECRET: 'short' };
      expect(() => assertSecureConfig(dev)).not.toThrow();
      expect(assertSecureConfig(dev).map((p) => p.setting)).toContain('JWT_SECRET');
    });
  });
});

describe('TRUST_PROXY', () => {
  it('is off unless set', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
  });
  it('accepts a number of hops or a list of proxy addresses', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('10.0.0.1, 10.0.0.2')).toEqual(['10.0.0.1', '10.0.0.2']);
    expect(parseTrustProxy('loopback')).toEqual(['loopback']);
  });
  it('refuses "true": that would trust a header any client can forge', () => {
    expect(() => parseTrustProxy('true')).toThrow(/trusts every client/);
  });
});
