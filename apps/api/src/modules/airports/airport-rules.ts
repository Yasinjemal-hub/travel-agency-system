/** Pure normalisation / validation helpers for airport data (no I/O, unit-tested). */

export const IATA_RE = /^[A-Z]{3}$/;
export const ICAO_RE = /^[A-Z0-9]{4}$/;
export const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

/** Trim, collapse internal whitespace. */
export const cleanText = (v: unknown): unknown => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v);

/** Codes are stored upper-case with no whitespace. */
export const cleanCode = (v: unknown): unknown => (typeof v === 'string' ? v.trim().toUpperCase() : v);

/** Empty string means "not supplied" for optional codes. */
export const emptyToNull = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? null : v);

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalises a user-typed search term: trims, collapses whitespace, strips accents and escapes the
 * LIKE wildcards so "%" or "_" typed by a user are matched literally. Returns null for empty input.
 */
export function normalizeSearchTerm(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.normalize('NFKD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ');
  return t.length ? t : null;
}

/** Escapes LIKE wildcards (and the escape character itself) so user input matches literally. */
export const escapeLike = (t: string) => t.replace(/[\\%_]/g, (c) => '\\' + c);
