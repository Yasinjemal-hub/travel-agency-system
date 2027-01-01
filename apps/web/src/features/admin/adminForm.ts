import type { AgencySettings, MessageTemplate } from './api';

/** "72, 24, 3" -> [72, 24, 3]; null when it is not 1-5 numbers from 1 to 720. */
export const parseHours = (s: string): number[] | null => {
  const list = s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map(Number);
  return list.length > 0 && list.length <= 5 && list.every((n) => Number.isFinite(n) && n >= 1 && n <= 720) ? [...new Set(list)] : null;
};

/** "etb, USD" -> ["ETB", "USD"]; null when one is not a 3-letter code. */
export const parseCurrencies = (s: string): string[] | null => {
  const list = [...new Set(s.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean))];
  return list.length > 0 && list.length <= 10 && list.every((c) => /^[A-Z]{3}$/.test(c)) ? list : null;
};

/** The first thing to correct before the settings can be saved, in the words on the screen. The server checks again. */
export function settingsProblem(f: AgencySettings, hoursText: string, currenciesText: string): string | null {
  if (!f.agencyName.trim()) return 'Enter the agency name.';
  if (f.agencyLogoUrl.trim() && !/^https:\/\/\S+$/.test(f.agencyLogoUrl.trim())) return 'Logo URL: use an address that starts with https://';
  const currencies = parseCurrencies(currenciesText);
  if (!currencies) return 'Currencies in use: up to 10 codes of 3 letters, such as ETB, USD.';
  if (!currencies.includes(f.defaultCurrency.trim())) return `Default currency: choose one of the currencies in use (${currencies.join(', ')}).`;
  for (const [i, a] of (f.bankAccounts ?? []).entries()) {
    const at = `Bank account ${i + 1}`;
    if (!a.bankName.trim()) return `${at}: enter the bank name.`;
    if (!a.accountName.trim()) return `${at}: enter the account name.`;
    if (!/^(?=.*\d)[A-Za-z0-9][A-Za-z0-9 -]{3,38}[A-Za-z0-9]$/.test(a.accountNumber.trim())) return `${at}: enter the account number, 5 to 40 digits or letters.`;
    if (!currencies.includes(a.currency)) return `${at}: choose one of the currencies in use (${currencies.join(', ')}).`;
  }
  if (!parseHours(hoursText)) return 'Reminder hours: up to 5 numbers between 1 and 720, separated by commas.';
  const num = (label: string, v: number, min: number, max: number, whole = false) =>
    Number.isFinite(v) && v >= min && v <= max && (!whole || Number.isInteger(v)) ? null : `${label}: enter a ${whole ? 'whole ' : ''}number from ${min} to ${max}.`;
  const e = f.supportEscalationHours;
  return (
    num('Inquiry overdue after', f.inquiryOverdueHours, 0.25, 336) ??
    num('Close resolved support cases after', f.supportAutoCloseDays, 1, 90, true) ??
    num('Mark travel completed after arrival', f.travelCompletedAfterDays, 0, 30, true) ??
    num('Escalate urgent cases after', e.URGENT, 0.25, 720) ??
    num('Escalate high cases after', e.HIGH, 0.25, 720) ??
    num('Escalate normal cases after', e.MEDIUM, 0.25, 720) ??
    num('Escalate low cases after', e.LOW, 0.25, 720)
  );
}

/** The template each message type is sent with: the active one saved last (the same rule as the server). Every active broadcast template is offered. */
export function templatesInUse(list: MessageTemplate[]): Set<string> {
  const best = new Map<string, MessageTemplate>();
  const used = new Set<string>();
  for (const t of list) {
    if (!t.isActive) continue;
    if (t.type === 'BROADCAST') used.add(t.id);
    const b = best.get(t.type);
    if (!b || t.updatedAt > b.updatedAt || (t.updatedAt === b.updatedAt && t.id < b.id)) best.set(t.type, t);
  }
  for (const t of best.values()) used.add(t.id);
  return used;
}
