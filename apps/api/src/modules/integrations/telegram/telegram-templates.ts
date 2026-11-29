import { UserNotificationType } from '@prisma/client';
import { scrubPersonalData, truncate } from '../../notifications/notification-rules';

/**
 * Telegram message templates: pure functions, no I/O. Every dynamic value goes through `val()`, which removes personal
 * contact data and passport-like numbers and HTML-escapes the rest, so a customer name or a case subject can never
 * inject markup. Templates only accept the fields they show: passwords, passport numbers, bank details and internal
 * notes have no field to travel in.
 */

export const TEMPLATE_TIMEZONE = 'Africa/Addis_Ababa';
/** The agency name customers see in Telegram, e-mail and portal messages. Matches the web app's BRAND (apps/web/src/lib/brand.ts); override with AGENCY_NAME in .env. */
export const AGENCY_NAME = process.env.AGENCY_NAME?.trim() || 'Yasin Travel';

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Passport-like: 1-2 letters directly followed by 6-9 digits (e.g. EP1234567). References with dashes (SAL-2026-00012) are untouched.
export const PASSPORT_LIKE = /(?<![A-Za-z0-9-])[A-Za-z]{1,2}\d{6,9}(?![A-Za-z0-9-])/g;

/** A safe, escaped, length-limited value for use inside a template. */
export function val(v: string | number | null | undefined, max = 200): string {
  if (v === null || v === undefined || v === '') return '-';
  return escapeHtml(truncate(scrubPersonalData(String(v)).replace(PASSPORT_LIKE, '[redacted]'), max));
}

/** "15,000.50 ETB". Falls back to the plain number if the amount is not numeric. */
export function formatMoney(amount: string | number | null | undefined, currency: string): string {
  const n = typeof amount === 'number' ? amount : Number(amount);
  const cur = escapeHtml(String(currency ?? '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3));
  if (!Number.isFinite(n)) return `${val(amount)} ${cur}`.trim();
  return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${cur}`.trim();
}

/** "21 Nov 2026" or, with time, "21 Nov 2026, 14:30" in the agency time zone. */
export function formatDate(value: string | Date | null | undefined, withTime = false): string {
  if (!value) return '-';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' as const } : {}), timeZone: TEMPLATE_TIMEZONE }).format(d);
}

export interface RenderedMessage {
  /** HTML for Telegram's parse_mode=HTML. */
  html: string;
  /** The first line without markup (for logs and previews). */
  headline: string;
}

const compose = (icon: string, headline: string, lines: Array<[label: string, value: string] | string>, footer?: string): RenderedMessage => {
  const body = lines.map((l) => (typeof l === 'string' ? l : `${l[0]}: ${l[1]}`)).join('\n');
  const html = `${icon} <b>${headline}</b>\n\n${body}${footer ? `\n\n<i>${footer}</i>` : ''}`;
  return { html, headline: headline.replace(/<[^>]+>/g, '') };
};

type Ref = { reference: string };
type Route = { origin: string; destination: string };

/** The data each template needs, and nothing else. */
export interface TemplateData {
  CUSTOMER_REGISTERED: { customerCode?: string };
  INQUIRY_RECEIVED: Ref & Route & { travelDate?: string | Date };
  INQUIRY_ASSIGNED: Ref & Route & { assignedTo?: string };
  INQUIRY_FOLLOW_UP: Ref & Route & { dueAt?: string | Date };
  SALE_CREATED: { saleReference: string; amount: string | number; currency: string };
  SALE_CONFIRMED: { saleReference: string; amount: string | number; currency: string };
  PAYMENT_RECORDED: { paymentReference: string; saleReference: string; amount: string | number; currency: string; method?: string };
  PAYMENT_CONFIRMED: { paymentReference: string; saleReference: string; amount: string | number; currency: string };
  PAYMENT_REMINDER: { saleReference: string; outstanding: string | number; currency: string; dueDate: string | Date };
  SUPPORT_CASE_CREATED: { caseNumber: string; priority?: string; subject: string };
  SUPPORT_CASE_ASSIGNED: { caseNumber: string; priority?: string; subject: string };
  SUPPORT_CASE_RESOLVED: { caseNumber: string; subject: string };
  SYSTEM_ACTIVITY: { action: string; summary: string; at?: string | Date };
}
export type TemplateId = keyof TemplateData;

type Renderers = { [K in TemplateId]: (d: TemplateData[K]) => RenderedMessage };

export const TEMPLATES: Renderers = {
  CUSTOMER_REGISTERED: (d) => compose('👤', 'New customer registered', [['Customer', val(d.customerCode)], 'Open the customer record for details.']),
  INQUIRY_RECEIVED: (d) => compose('📩', 'New inquiry received', [['Reference', val(d.reference)], ['Route', `${val(d.origin)} → ${val(d.destination)}`], ['Travel date', formatDate(d.travelDate)]]),
  INQUIRY_ASSIGNED: (d) => compose('📌', 'Inquiry assigned to you', [['Reference', val(d.reference)], ['Route', `${val(d.origin)} → ${val(d.destination)}`], ...(d.assignedTo ? ([['Assigned by', val(d.assignedTo)]] as Array<[string, string]>) : [])]),
  INQUIRY_FOLLOW_UP: (d) => compose('⏰', 'Follow-up reminder', [['Reference', val(d.reference)], ['Route', `${val(d.origin)} → ${val(d.destination)}`], ['Due', formatDate(d.dueAt, true)]]),
  SALE_CREATED: (d) => compose('🧾', 'New sale created', [['Sale', val(d.saleReference)], ['Amount due', formatMoney(d.amount, d.currency)]]),
  SALE_CONFIRMED: (d) => compose('✅', 'Sale confirmed', [['Sale', val(d.saleReference)], ['Amount', formatMoney(d.amount, d.currency)]]),
  PAYMENT_RECORDED: (d) => compose('💳', 'Payment recorded', [['Payment', val(d.paymentReference)], ['Sale', val(d.saleReference)], ['Amount', formatMoney(d.amount, d.currency)], ['Method', val(d.method)]], 'Awaiting confirmation.'),
  PAYMENT_CONFIRMED: (d) => compose('✅', 'Payment confirmed', [['Payment', val(d.paymentReference)], ['Sale', val(d.saleReference)], ['Amount', formatMoney(d.amount, d.currency)]]),
  PAYMENT_REMINDER: (d) => compose('⚠️', 'Payment reminder', [['Sale', val(d.saleReference)], ['Outstanding', formatMoney(d.outstanding, d.currency)], ['Was due', formatDate(d.dueDate)]]),
  SUPPORT_CASE_CREATED: (d) => compose('🆘', 'New support case', [['Case', val(d.caseNumber)], ['Priority', val(d.priority)], ['Subject', val(d.subject)]]),
  SUPPORT_CASE_ASSIGNED: (d) => compose('📌', 'Support case assigned to you', [['Case', val(d.caseNumber)], ['Priority', val(d.priority)], ['Subject', val(d.subject)]]),
  SUPPORT_CASE_RESOLVED: (d) => compose('✔️', 'Support case resolved', [['Case', val(d.caseNumber)], ['Subject', val(d.subject)]]),
  SYSTEM_ACTIVITY: (d) => compose('🛡️', 'Important system activity', [['Action', val(d.action)], ['Details', val(d.summary, 500)], ['When', formatDate(d.at ?? new Date(), true)]], AGENCY_NAME),
};

export function renderTemplate<K extends TemplateId>(id: K, data: TemplateData[K]): RenderedMessage {
  return (TEMPLATES[id] as (d: TemplateData[K]) => RenderedMessage)(data);
}

const ICONS: Record<UserNotificationType, string> = {
  NEW_CUSTOMER: '👤',
  NEW_INQUIRY: '📩',
  INQUIRY_ASSIGNED: '📌',
  INQUIRY_FOLLOW_UP: '⏰',
  INQUIRY_CONVERTED: '🎉',
  NEW_SALE: '🧾',
  PAYMENT_RECEIVED: '💳',
  PAYMENT_CONFIRMED: '✅',
  REFUND_ISSUED: '↩️',
  SUPPORT_CASE_CREATED: '🆘',
  SUPPORT_CASE_ASSIGNED: '📌',
  SUPPORT_CASE_RESOLVED: '✔️',
  SUPPORT_CASE_UPDATED: '🔄',
  PAYMENT_OVERDUE: '⚠️',
  CUSTOMER_MESSAGE_FAILED: '❗',
  NEW_CUSTOMER_MESSAGE: '💬',
  CONVERSATION_ASSIGNED: '📌',
};

/**
 * The Telegram copy of a stored staff notification. Its title and message were already composed (and scrubbed) when the
 * notification was created, so they are escaped and laid out consistently here; nothing is looked up or re-derived.
 */
export function renderStaffNotification(n: { type: UserNotificationType; title: string; message: string }): RenderedMessage {
  return compose(ICONS[n.type] ?? '🔔', val(n.title, 200), [val(n.message, 1000)], AGENCY_NAME);
}
