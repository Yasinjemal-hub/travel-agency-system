import { randomBytes } from 'crypto';
import { PassportCryptoService } from '../passport-crypto.service';

/** A real PassportCryptoService with throw-away random keys: for tests only. */
export function testCrypto(): PassportCryptoService {
  const env: Record<string, string> = {
    PASSPORT_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSPORT_INDEX_KEY: randomBytes(32).toString('base64'),
    PASSPORT_ENCRYPTION_KEY_ID: 'k1',
  };
  return new PassportCryptoService({ get: (n) => env[n] });
}

/** The scope the customer passport hash is computed in (one scope for all customers: exact-match search needs it). */
export const CUSTOMER_PASSPORT_SCOPE = 'customers';

/**
 * Columns for a customer row holding this passport number, exactly as CustomersService writes them. Test fixtures that
 * insert customers straight through Prisma use it, because the plaintext column no longer exists.
 */
export function customerPassportColumns(id: string, passportNumber: string, crypto: PassportCryptoService = new PassportCryptoService({ get: (n) => process.env[n] })) {
  const normalized = crypto.normalize(passportNumber);
  return { id, passportNoEnc: crypto.encrypt(normalized, id), passportHash: crypto.index(normalized, CUSTOMER_PASSPORT_SCOPE) };
}
