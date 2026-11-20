import { createHash } from 'crypto';

/**
 * Secure logging helpers. Rule of thumb: logs say WHAT happened and to WHICH record, never to whom or with what secret.
 */

/** Telegram puts the bot token in the request path: https://api.telegram.org/bot<id>:<token>/sendMessage */
const BOT_TOKEN_IN_URL = /\/bot\d{3,}:[A-Za-z0-9_-]{20,}/g;
const BOT_TOKEN_BARE = /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE_SECRET = /\b(password|passwd|pass|secret|token|api[_-]?key|authorization)\b(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Removes anything secret-looking from a message before it is logged or stored. */
export function redactSecrets(text: string): string {
  return text
    .replace(BOT_TOKEN_IN_URL, '/bot<redacted>')
    .replace(BOT_TOKEN_BARE, '<redacted-token>')
    .replace(BEARER, '$1 <redacted>')
    .replace(KEY_VALUE_SECRET, '$1$2<redacted>')
    .replace(EMAIL, '<email>');
}

/** A short, stable, non-reversible tag for an address (chat id, e-mail) so repeated problems can be grouped. */
export function shortHash(value: string | number | bigint | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-';
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

/** Error text that is safe to log / store: redacted and bounded. Vendor bodies are never copied wholesale. */
export function safeErrorMessage(err: unknown, max = 300): string {
  const raw = err instanceof Error ? err.message : String(err);
  const clean = redactSecrets(raw).replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

const SENSITIVE_KEYS = /^(password|passwordhash|token|secret|authorization|cookie|passport|passportnumber|body|text|message|email|phone|address)$/i;

/** Shallow-copies a log context, masking sensitive keys. */
export function redactContext(ctx: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(ctx).map(([k, v]) => [k, SENSITIVE_KEYS.test(k) ? '<redacted>' : typeof v === 'string' ? redactSecrets(v) : v]));
}
