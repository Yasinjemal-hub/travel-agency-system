import type { PassportCryptoService } from '../../common/crypto/passport-crypto.service';

/** One scope for every customer: exact-match passport search needs the same number to hash the same everywhere. */
export const CUSTOMER_PASSPORT_SCOPE = 'customers';

/** Encrypted columns for a customer's passport number: AES-256-GCM bound to the row, plus the keyed search hash. */
export function customerPassportColumns(crypto: PassportCryptoService, id: string, passportNumber: string) {
  const normalized = crypto.normalize(passportNumber);
  return { passportNoEnc: crypto.encrypt(normalized, id), passportHash: crypto.index(normalized, CUSTOMER_PASSPORT_SCOPE) };
}
