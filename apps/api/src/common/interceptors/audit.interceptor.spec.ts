import { redactSecrets } from './audit.interceptor';

describe('redactSecrets (audit logs must never contain credentials)', () => {
  it('redacts tokens, passwords, hashes and link codes at any depth', () => {
    const out: any = redactSecrets({
      id: 'u1',
      accessToken: 'aaa',
      refreshToken: 'rrr',
      user: { name: 'A', passwordHash: 'h', temporaryPassword: 'p', nested: [{ linkCode: 'c', ok: 1 }] },
      deepLink: 'https://t.me/bot?start=CODE',
    });
    expect(out.accessToken).toBe('[REDACTED]');
    expect(out.refreshToken).toBe('[REDACTED]');
    expect(out.user.passwordHash).toBe('[REDACTED]');
    expect(out.user.temporaryPassword).toBe('[REDACTED]');
    expect(out.user.nested[0]).toEqual({ linkCode: '[REDACTED]', ok: 1 });
    expect(out.deepLink).toBe('[REDACTED]'); // the URL contains the one-time code
    expect(JSON.stringify(out)).not.toContain('CODE');
    expect(out.id).toBe('u1');
    expect(out.user.name).toBe('A');
  });

  it('does not mutate the input and passes primitives through', () => {
    const input = { token: 't' };
    redactSecrets(input);
    expect(input.token).toBe('t');
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets('x')).toBe('x');
  });
});
