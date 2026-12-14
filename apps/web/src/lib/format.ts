/**
 * SRS 5.1 UI rules: dates as DD/MM/YYYY, times 24-hour in East Africa Time (UTC+3, Africa/Addis_Ababa).
 * Timestamps are stored in UTC; calendar dates (date of birth, passport expiry) have no time zone.
 */
const EAT = 'Africa/Addis_Ababa';

function parts(d: Date, opts: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { hourCycle: 'h23', ...opts }).formatToParts(d)) out[p.type] = p.value;
  return out;
}

const valid = (v: string | Date | null | undefined): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Timestamp → "18/11/2026" (EAT calendar day). */
export function formatDate(v: string | Date | null | undefined): string {
  const d = valid(v);
  if (!d) return '—';
  const p = parts(d, { timeZone: EAT, day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p.day}/${p.month}/${p.year}`;
}

/** Timestamp → "18/11/2026 22:31" (24-hour, EAT). */
export function formatDateTime(v: string | Date | null | undefined): string {
  const d = valid(v);
  if (!d) return '—';
  const p = parts(d, { timeZone: EAT, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** Calendar date with no time zone (stored as a DATE) → "15/05/1990". Not shifted by the viewer's zone. */
export function formatCalendarDate(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

/** Input format for date pickers (the value kept in forms/URLs stays YYYY-MM-DD). */
export const DATE_PICKER_FORMAT = 'DD/MM/YYYY';

/**
 * A picked EAT calendar day → the UTC instant range the API should filter on.
 * "from" is 00:00 EAT; "to" is the last millisecond of that EAT day.
 */
export function eatDayStart(day: string): string {
  return `${day}T00:00:00.000+03:00`;
}
export function eatDayEnd(day: string): string {
  return `${day}T23:59:59.999+03:00`;
}

/** "83000" + "ETB" → "83,000.00 ETB". Amounts arrive as decimal strings; they are only displayed, never added up here. */
export function formatMoney(amount: string | number | null | undefined, currency?: string | null): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  const s = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${s} ${currency}` : s;
}

/**
 * A ledger amount with one sign. The API already sends refunds as negative entries (SAL-04), so the sign comes from the
 * amount itself: never put another one in front. `plus` also marks money received.
 */
export function formatSignedMoney(amount: string | number | null | undefined, currency?: string | null, { plus = false } = {}): string {
  const n = Number(amount);
  if (!n) return formatMoney(amount, currency); // zero, missing or not a number
  return `${n < 0 ? '−' : plus ? '+' : ''}${formatMoney(Math.abs(n), currency)}`;
}

/** Addis Ababa is UTC+3 all year (no daylight saving), so conversions are exact arithmetic. */
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

/** A day and time as staff read them in Addis Ababa ("2026-12-24", "08:00") → the UTC instant to send to the API. */
export function eatLocalToIso(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, min) - EAT_OFFSET_MS).toISOString();
}

/** A 24-hour time typed by hand ("08:15", "8:15" or "0815") → "HH:mm"; undefined when it is not a time. */
export function parseTime24(text: string): string | undefined {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** A stored UTC instant → the Addis Ababa day ("YYYY-MM-DD") and time ("HH:mm") to show in pickers. */
export function isoToEatParts(iso: string): { date: string; time: string } {
  const s = new Date(new Date(iso).getTime() + EAT_OFFSET_MS).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}

/**
 * Display form of a report cell or total the server sent as plain digits ("19788000.00" -> "19,788,000.00").
 * Keeps the server's decimals, so counts stay whole. Anything else (dates, names, "12.5%") is shown as sent.
 */
export function formatReportValue(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}
