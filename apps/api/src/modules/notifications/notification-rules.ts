/** Pure helpers for notification content and retry policy (no I/O, unit-tested). */

export const MAX_ATTEMPTS = 5;
/** A SENDING row older than this is considered abandoned (worker crashed) and may be claimed again. */
export const STUCK_SENDING_MS = 10 * 60_000;

/** Exponential backoff after the n-th failed attempt: 2, 4, 8, 16 minutes. */
export const backoffMs = (attempts: number) => 2 ** Math.max(1, attempts) * 60_000;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 7+ digits, optionally grouped by spaces, dots, dashes or parentheses, with an optional leading +.
const PHONE_RE = /\+?\d(?:[\s().-]?\d){6,}/g;

/**
 * Notifications are shown on screens and may travel over Telegram / e-mail, so personal contact data must not be
 * copied into them: e-mail addresses and phone-like numbers are replaced. Callers should refer to a customer by id.
 */
export function scrubPersonalData(text: string): string {
  return text.replace(EMAIL_RE, '[email]').replace(PHONE_RE, '[phone]').replace(/\s+/g, ' ').trim();
}

export const truncate = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
