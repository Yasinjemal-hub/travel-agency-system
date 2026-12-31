import type { NotificationType } from '@prisma/client';

/**
 * TPL-02 / TPL-03 / TPL-05: the ONE renderer used by the template preview and by real customer messages.
 * Pure (no database), so the rules, the queue and the preview cannot drift apart.
 */

/** Placeholders a template may use. Anything else is rejected when the template is saved (TPL-02). */
export const ALLOWED_PLACEHOLDERS = [
  '{customer_name}',
  '{route}',
  '{departure_date}',
  '{departure_time}',
  '{airline}',
  '{flight_no}',
  '{pnr}',
  '{options}',
  '{agency_phone}',
  '{agency_name}',
  '{reference}',
  '{amount}',
  '{payment_reference}',
  '{due_date}',
  '{case_number}',
  '{message}',
];

const COMMON = ['{customer_name}', '{agency_name}', '{agency_phone}'];
const FLIGHT = ['{reference}', '{route}', '{airline}', '{flight_no}', '{pnr}', '{departure_date}', '{departure_time}'];

/** TPL-02: the placeholders that really have a value for each message type; anything else would be sent blank. */
export const PLACEHOLDERS_BY_TYPE: Partial<Record<NotificationType, string[]>> = {
  PRICE_RESPONSE: [...COMMON, '{reference}', '{route}', '{options}'],
  THANK_YOU: [...COMMON, ...FLIGHT],
  PRE_DEPARTURE_REMINDER: [...COMMON, ...FLIGHT],
  PAYMENT_RECEIPT: [...COMMON, '{reference}', '{payment_reference}', '{amount}'],
  PAYMENT_REMINDER: [...COMMON, '{reference}', '{amount}', '{due_date}'],
  BOOKING_UPDATE: [...COMMON, '{reference}', '{message}'],
  SUPPORT_CONFIRMATION: [...COMMON, '{case_number}'],
  SUPPORT_RESPONSE: [...COMMON, '{case_number}', '{message}', '{options}'],
  BROADCAST: [...COMMON, '{message}'], // {message}: where the new-broadcast screen puts the announcement
};
export const placeholdersFor = (type: NotificationType) => PLACEHOLDERS_BY_TYPE[type] ?? COMMON;

/** Escapes text for Telegram HTML mode (SEC-06, TPL-05). Quotes too: a value may land inside an attribute. */
export function escapeTelegramHtml(text: string): string {
  if (!text) return '';
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Substitutes every allowed placeholder. Values are HTML-escaped, so customer-supplied text can never add markup or
 * links (TPL-05). A placeholder with no value becomes empty rather than showing "{pnr}" to the customer.
 */
export function renderTemplateBody(body: string, data: Record<string, string | null | undefined>, escapeHtml = true): string {
  let out = body;
  for (const ph of ALLOWED_PLACEHOLDERS) {
    const key = ph.slice(1, -1);
    if (!out.includes(ph)) continue;
    const v = data[key] ?? '';
    out = out.split(ph).join(escapeHtml ? escapeTelegramHtml(v) : v); // TEXT templates are sent without parse mode
  }
  return out;
}

/** Placeholders in a body that are not allowed. */
export function unknownPlaceholders(body: string, allowed: readonly string[] = ALLOWED_PLACEHOLDERS): string[] {
  const found = body.match(/\{[a-zA-Z0-9_]+\}/g) || [];
  return [...new Set(found.filter((p) => !allowed.includes(p)))];
}

const TELEGRAM_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'code', 'pre', 'a', 'tg-spoiler', 'blockquote']);

/**
 * Checks template markup the way Telegram will parse it: only the tags Telegram supports, properly nested and closed,
 * links only to http(s)/tg URLs, and no bare "<" or "&". Returns the problems (empty = valid). Placeholders are checked
 * separately; their values are escaped at render time.
 */
export function telegramHtmlProblems(body: string): string[] {
  const problems: string[] = [];
  const stack: string[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^<>]*)>|<|&(?!(amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (!m[1]) {
      problems.push(m[0] === '<' ? 'a "<" that is not part of a tag: write &lt;' : 'a bare "&": write &amp;');
      continue;
    }
    const tag = m[1].toLowerCase();
    const closing = m[0].startsWith('</');
    if (!TELEGRAM_TAGS.has(tag)) {
      problems.push(`<${tag}> is not supported by Telegram (use b, i, u, s, code, pre, a, blockquote)`);
      continue;
    }
    if (closing) {
      if (stack.pop() !== tag) problems.push(`</${tag}> does not close the tag opened before it`);
    } else {
      if (tag === 'a') {
        const href = /href\s*=\s*"([^"]*)"/i.exec(m[2])?.[1] ?? '';
        if (!/^(https?:\/\/|tg:\/\/)\S+$/i.test(href) && !/^\{[a-z_]+\}$/.test(href)) problems.push('<a> needs href="https://..."');
      }
      stack.push(tag);
    }
  }
  for (const open of stack.reverse()) problems.push(`<${open}> is never closed`);
  return [...new Set(problems)];
}

/** Strips markup for a plain-text resend (Telegram refused the HTML). */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** Sample values for the template preview (TPL-03). */
export const SAMPLE_TEMPLATE_DATA: Record<string, string> = {
  customer_name: 'Abebe Bikila',
  route: 'ADD -> DXB',
  departure_date: '01 Dec 2026',
  departure_time: '08:00',
  airline: 'Ethiopian Airlines',
  flight_no: 'ET 600',
  pnr: 'AB12CD',
  options: '1. ET 600: 25,000 ETB (Direct)\n2. EK 724: 28,500 ETB (1 stop)',
  agency_phone: '+251 11 661 0000',
  agency_name: 'Your Travel Agency',
  reference: 'SAL-2026-00042',
  amount: '25,000.00 ETB',
  payment_reference: 'PAY-2026-00077',
  due_date: '2026-12-15',
  case_number: 'SUP-2026-00012',
  message: 'Your seat change has been confirmed.',
};
