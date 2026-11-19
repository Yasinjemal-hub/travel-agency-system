import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'crypto';

/** What the service needs from the environment; ConfigService satisfies it. */
export interface KeySource {
  get(name: string): string | undefined;
}

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 'v1';

function parseKey(name: string, value: string | undefined): Buffer {
  if (!value) throw new Error(`${name} is not set. Passport numbers cannot be stored without it.`);
  const key = Buffer.from(value, 'base64');
  // Never echo the value (or its length) of a secret in an error message.
  if (key.length !== KEY_BYTES || key.toString('base64') !== value.trim()) {
    throw new Error(`${name} must be ${KEY_BYTES} random bytes, base64-encoded.`);
  }
  return key;
}

/**
 * Application-level encryption of passport numbers (SEC: sensitive data at rest).
 *
 * - AES-256-GCM, a fresh random 96-bit IV for every encryption (the same number never encrypts
 *   to the same value twice).
 * - The row id is bound in as additional authenticated data: a ciphertext copied onto another row
 *   fails to decrypt, so values cannot be swapped between passengers.
 * - Stored as `v1:<keyId>:<iv>:<tag>:<ciphertext>` (base64url). The key id supports rotation: new
 *   writes use the active key, old keys (PASSPORT_ENCRYPTION_OLD_KEYS=`id:base64,id:base64`) stay
 *   available for decryption only.
 * - A separate key (PASSPORT_INDEX_KEY) feeds a keyed hash used only to detect duplicates inside one
 *   sale. It is scoped by sale id, so the same passport in two sales cannot be linked from the database.
 *
 * Keys come only from the environment / secret manager. There is no default and no fallback: a
 * missing or malformed key stops the application at startup. Keys are never logged or returned.
 */
@Injectable()
export class PassportCryptoService {
  private readonly activeKeyId: string;
  private readonly keys = new Map<string, Buffer>();
  private readonly indexKey: Buffer;

  constructor(config: KeySource | ConfigService) {
    const get = (n: string) => (config as KeySource).get(n);
    this.activeKeyId = get('PASSPORT_ENCRYPTION_KEY_ID')?.trim() || 'k1';
    if (!/^[A-Za-z0-9_-]{1,16}$/.test(this.activeKeyId)) {
      throw new Error('PASSPORT_ENCRYPTION_KEY_ID must be 1-16 letters, digits, "_" or "-".');
    }
    this.keys.set(this.activeKeyId, parseKey('PASSPORT_ENCRYPTION_KEY', get('PASSPORT_ENCRYPTION_KEY')));

    for (const entry of (get('PASSPORT_ENCRYPTION_OLD_KEYS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const sep = entry.indexOf(':');
      const id = entry.slice(0, sep);
      if (sep < 1 || !/^[A-Za-z0-9_-]{1,16}$/.test(id)) throw new Error('PASSPORT_ENCRYPTION_OLD_KEYS must look like "id:base64,id:base64".');
      if (this.keys.has(id)) throw new Error(`PASSPORT_ENCRYPTION_OLD_KEYS repeats key id "${id}".`);
      this.keys.set(id, parseKey(`PASSPORT_ENCRYPTION_OLD_KEYS (${id})`, entry.slice(sep + 1)));
    }

    this.indexKey = parseKey('PASSPORT_INDEX_KEY', get('PASSPORT_INDEX_KEY'));
  }

  /** Uppercase, no spaces or hyphens: "ep-123 4567" -> "EP1234567". */
  normalize(passportNumber: string): string {
    return passportNumber.replace(/[\s-]/g, '').toUpperCase();
  }

  encrypt(plaintext: string, rowId: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.keys.get(this.activeKeyId)!, iv);
    cipher.setAAD(Buffer.from(rowId, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const parts = [VERSION, this.activeKeyId, iv, cipher.getAuthTag(), ct].map((p) => (Buffer.isBuffer(p) ? p.toString('base64url') : p));
    return parts.join(':');
  }

  /** Throws on a wrong row id, a tampered value, an unknown key id or a malformed value. */
  decrypt(stored: string, rowId: string): string {
    const [version, keyId, iv, tag, ct, ...extra] = stored.split(':');
    const key = this.keys.get(keyId);
    if (version !== VERSION || !key || !iv || !tag || !ct || extra.length) throw new Error('Passport value cannot be decrypted');
    const ivBuf = Buffer.from(iv, 'base64url');
    const tagBuf = Buffer.from(tag, 'base64url');
    if (ivBuf.length !== IV_BYTES || tagBuf.length !== TAG_BYTES) throw new Error('Passport value cannot be decrypted');
    try {
      const decipher = createDecipheriv(ALGORITHM, key, ivBuf);
      decipher.setAAD(Buffer.from(rowId, 'utf8'));
      decipher.setAuthTag(tagBuf);
      return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // Deliberately generic: no detail about which check failed.
      throw new Error('Passport value cannot be decrypted');
    }
  }

  /** True when the value was written with a key other than the active one (re-encrypt on next write). */
  needsRotation(stored: string): boolean {
    return stored.split(':')[1] !== this.activeKeyId;
  }

  /** Keyed duplicate-check hash of the normalised number, scoped to one sale. 64 hex chars. */
  index(passportNumber: string, saleId: string): string {
    return createHmac('sha256', this.indexKey).update(`${saleId}:${this.normalize(passportNumber)}`).digest('hex');
  }

  /** A short keyed digest for audit entries: shows THAT a number changed, never what it is. */
  digest(passportNumber: string, saleId: string): string {
    return this.index(passportNumber, saleId).slice(0, 10);
  }
}

/**
 * "EP1234567" -> "*****4567". Shows at most the last 4 characters, and at most half of a short
 * number, so a masked value never reveals most of the number.
 */
export function maskPassport(passportNumber: string): string {
  const shown = Math.min(4, Math.floor(passportNumber.length / 2));
  return '*'.repeat(passportNumber.length - shown) + passportNumber.slice(passportNumber.length - shown);
}
