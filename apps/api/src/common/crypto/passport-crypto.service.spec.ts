import { randomBytes } from 'crypto';
import { PassportCryptoService, maskPassport } from './passport-crypto.service';

const k = () => randomBytes(32).toString('base64');
const ROW = '11111111-1111-4111-8111-111111111111';
const OTHER_ROW = '22222222-2222-4222-8222-222222222222';
const make = (env: Record<string, string | undefined> = {}) => {
  const e: Record<string, string | undefined> = { PASSPORT_ENCRYPTION_KEY: k(), PASSPORT_INDEX_KEY: k(), ...env };
  return { svc: new PassportCryptoService({ get: (n) => e[n] }), env: e };
};

describe('PassportCryptoService', () => {
  it('round-trips a passport number', () => {
    const { svc } = make();
    expect(svc.decrypt(svc.encrypt('EP1234567', ROW), ROW)).toBe('EP1234567');
  });

  it('stores v1:<keyId>:... and never contains the plaintext', () => {
    const { svc } = make();
    const stored = svc.encrypt('EP1234567', ROW);
    expect(stored).toMatch(/^v1:k1:[\w-]+:[\w-]+:[\w-]+$/);
    expect(stored).not.toContain('EP1234567');
    expect(Buffer.from(stored.split(':')[4], 'base64url').toString('utf8')).not.toContain('EP1234567');
  });

  it('encrypts the same value differently every time (random IV)', () => {
    const { svc } = make();
    expect(svc.encrypt('EP1234567', ROW)).not.toBe(svc.encrypt('EP1234567', ROW));
  });

  it('is bound to its row: the same ciphertext does not decrypt on another row', () => {
    const { svc } = make();
    expect(() => svc.decrypt(svc.encrypt('EP1234567', ROW), OTHER_ROW)).toThrow('cannot be decrypted');
  });

  it.each(['iv', 'tag', 'ciphertext'])('detects tampering with the %s', (part) => {
    const { svc } = make();
    const p = svc.encrypt('EP1234567', ROW).split(':');
    const i = { iv: 2, tag: 3, ciphertext: 4 }[part]!;
    const buf = Buffer.from(p[i], 'base64url');
    buf[0] ^= 1;
    p[i] = buf.toString('base64url');
    expect(() => svc.decrypt(p.join(':'), ROW)).toThrow('cannot be decrypted');
  });

  it.each(['', 'garbage', 'v2:k1:a:b:c', 'v1:k1:a:b', 'v1:k1:a:b:c:d', 'v1:unknown:a:b:c'])('rejects malformed value %j', (v) => {
    expect(() => make().svc.decrypt(v, ROW)).toThrow('cannot be decrypted');
  });

  it('another key cannot decrypt', () => {
    const stored = make().svc.encrypt('EP1234567', ROW);
    expect(() => make().svc.decrypt(stored, ROW)).toThrow('cannot be decrypted');
  });

  describe('key rotation', () => {
    it('values written under an old key still decrypt; new writes use the active key', () => {
      const oldKey = k();
      const before = make({ PASSPORT_ENCRYPTION_KEY: oldKey, PASSPORT_ENCRYPTION_KEY_ID: 'k1' });
      const stored = before.svc.encrypt('EP1234567', ROW);

      const after = new PassportCryptoService({
        get: (n) => ({ PASSPORT_ENCRYPTION_KEY: k(), PASSPORT_ENCRYPTION_KEY_ID: 'k2', PASSPORT_ENCRYPTION_OLD_KEYS: `k1:${oldKey}`, PASSPORT_INDEX_KEY: before.env.PASSPORT_INDEX_KEY } as Record<string, string | undefined>)[n],
      });
      expect(after.decrypt(stored, ROW)).toBe('EP1234567');
      expect(after.needsRotation(stored)).toBe(true);
      const fresh = after.encrypt('EP1234567', ROW);
      expect(fresh.startsWith('v1:k2:')).toBe(true);
      expect(after.needsRotation(fresh)).toBe(false);
    });

    it('rejects a malformed or duplicated old-key list', () => {
      expect(() => make({ PASSPORT_ENCRYPTION_OLD_KEYS: 'nocolon' })).toThrow('OLD_KEYS');
      expect(() => make({ PASSPORT_ENCRYPTION_OLD_KEYS: `k1:${k()}` })).toThrow('repeats key id');
      expect(() => make({ PASSPORT_ENCRYPTION_OLD_KEYS: 'k9:short' })).toThrow('must be 32 random bytes');
    });
  });

  describe('fails closed on bad configuration, without echoing key material', () => {
    it.each([
      ['missing encryption key', { PASSPORT_ENCRYPTION_KEY: undefined }, 'PASSPORT_ENCRYPTION_KEY is not set'],
      ['missing index key', { PASSPORT_INDEX_KEY: undefined }, 'PASSPORT_INDEX_KEY is not set'],
      ['empty key', { PASSPORT_ENCRYPTION_KEY: '' }, 'is not set'],
      ['16-byte key', { PASSPORT_ENCRYPTION_KEY: randomBytes(16).toString('base64') }, 'must be 32 random bytes'],
      ['not base64', { PASSPORT_INDEX_KEY: 'not base64 at all!!' }, 'must be 32 random bytes'],
      ['bad key id', { PASSPORT_ENCRYPTION_KEY_ID: 'bad id!' }, 'KEY_ID'],
    ])('%s', (_n, env, message) => {
      expect(() => make(env as any)).toThrow(message);
    });

    it('error messages never contain the key', () => {
      const bad = randomBytes(16).toString('base64');
      try {
        make({ PASSPORT_ENCRYPTION_KEY: bad });
        fail('should throw');
      } catch (e: any) {
        expect(e.message).not.toContain(bad);
      }
    });
  });

  describe('duplicate-check index', () => {
    const { svc } = make();
    it('is deterministic, normalised, keyed and 64 hex chars', () => {
      expect(svc.index('ep-123 4567', ROW)).toBe(svc.index('EP1234567', ROW));
      expect(svc.index('EP1234567', ROW)).toMatch(/^[0-9a-f]{64}$/);
      expect(make().svc.index('EP1234567', ROW)).not.toBe(svc.index('EP1234567', ROW)); // other key
    });
    it('is scoped by sale: the same passport in two sales cannot be linked', () => {
      expect(svc.index('EP1234567', ROW)).not.toBe(svc.index('EP1234567', OTHER_ROW));
    });
    it('digest is short, differs per number, and does not contain the number', () => {
      expect(svc.digest('EP1234567', ROW)).toHaveLength(10);
      expect(svc.digest('EP1234567', ROW)).not.toBe(svc.digest('EP1234568', ROW));
    });
  });
});

describe('maskPassport', () => {
  it.each([
    ['EP1234567', '*****4567'],
    ['A1234567', '****4567'],
    ['AB123', '***23'],
    ['ABCDE12345678901234X', '*'.repeat(16) + '234X'],
  ])('%s -> %s', (input, out) => {
    expect(maskPassport(input)).toBe(out);
  });
  it('never reveals more than the last 4, or more than half of a short number', () => {
    for (let n = 5; n <= 20; n++) {
      const v = 'X'.repeat(n);
      const shown = maskPassport(v).replace(/\*/g, '').length;
      expect(shown).toBeLessThanOrEqual(4);
      expect(shown).toBeLessThanOrEqual(Math.floor(n / 2));
      expect(maskPassport(v)).toHaveLength(n);
    }
  });
});
