import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/** 256 random bits, base64url: 43 chars of [A-Za-z0-9_-], which fits Telegram's 64-char /start payload. */
export const generateLinkToken = () => randomBytes(32).toString('base64url');

/** Only the hash of a token is stored; a database leak does not leak usable links. */
export const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** Telegram /start payloads: 1-64 chars of A-Z a-z 0-9 _ - . Anything else cannot be one of our tokens. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Constant-time string comparison (length differences leak nothing useful beyond length). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab); // keep timing roughly flat
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** Last four digits only: "••••4321". Administrators see the full identifier. */
export function maskId(id: bigint | string | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  const s = id.toString().replace('-', '');
  return s.length <= 4 ? '••••' : `••••${s.slice(-4)}`; // never reveal a whole (short) identifier
}

export const TTL_MINUTES = () => {
  const n = Number(process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES);
  return Number.isFinite(n) && n >= 1 && n <= 60 * 24 * 7 ? n : 60 * 24; // default 24h, max 7 days
};

/** Strictly positive integers that fit a Telegram id (up to 2^52 for users; chats may be negative). */
export const isTelegramId = (v: unknown, { allowNegative = false } = {}): boolean => {
  if (typeof v !== 'string' && typeof v !== 'number') return false;
  const s = String(v);
  if (!(allowNegative ? /^-?[1-9]\d{0,15}$/ : /^[1-9]\d{0,15}$/).test(s)) return false;
  return Number.isSafeInteger(Number(s));
};
