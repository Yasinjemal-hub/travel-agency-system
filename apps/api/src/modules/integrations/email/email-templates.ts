import { scrubPersonalData, truncate } from '../../notifications/notification-rules';
import { AGENCY_NAME, escapeHtml, formatDate, formatMoney, PASSPORT_LIKE } from '../telegram/telegram-templates';

/**
 * E-mail templates: pure functions, no I/O. Same safety rules as the Telegram templates:
 *  - every dynamic value passes through `v()` (HTML) or `t()` (plain text), which remove e-mail addresses, phone numbers and
 *    passport-like numbers, limit the length, and (HTML only) escape markup, so a customer name or case subject cannot inject
 *    markup, links or extra headers;
 *  - a template only accepts the fields it shows: passwords, passport numbers, a customer's card or bank details and internal
 *    notes have no field to travel in. The agency's own bank accounts do, in the payment reminder (CR-004);
 *  - links are only ever http(s) URLs chosen by the server (never user text).
 *
 * Layout: one shared, table-based, inline-styled shell (works in Outlook, Gmail and Apple Mail), 600px wide, fluid below
 * that, with a plain-text alternative generated from the same data.
 */

export type EmailTemplateKey =
  | 'welcome'
  | 'inquiry_confirmation'
  | 'inquiry_follow_up'
  | 'sale_confirmation'
  | 'payment_confirmation'
  | 'payment_reminder'
  | 'support_confirmation'
  | 'support_update'
  | 'admin_alert'
  | 'notice';

export const EMAIL_TEMPLATE_KEYS: readonly EmailTemplateKey[] = [
  'welcome', 'inquiry_confirmation', 'inquiry_follow_up', 'sale_confirmation', 'payment_confirmation',
  'payment_reminder', 'support_confirmation', 'support_update', 'admin_alert', 'notice',
];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Optional on every customer template: link back to the portal (shown as a button and in the footer). */
interface Common {
  /** Greeting name. */
  name?: string;
  portalUrl?: string;
  /** The agency name in Settings when the message was queued; AGENCY_NAME when absent. */
  agencyName?: string;
}

export interface EmailData {
  welcome: Common;
  inquiry_confirmation: Common & { reference: string; origin?: string; destination?: string };
  inquiry_follow_up: Common & { reference: string; message?: string };
  sale_confirmation: Common & { reference: string; amount: string | number; currency: string };
  payment_confirmation: Common & { paymentReference: string; saleReference: string; amount: string | number; currency: string };
  payment_reminder: Common & { saleReference: string; outstanding: string | number; currency: string; dueDate: string; isUpcoming?: boolean; accounts?: Array<{ bankName: string; accountName: string; accountNumber: string }> };
  support_confirmation: Common & { caseNumber: string; subject?: string };
  support_update: Common & { caseNumber: string; update: string };
  admin_alert: { title: string; message: string; linkUrl?: string; agencyName?: string };
  notice: Common & { title: string; message: string };
}

// ───────────── safe values ─────────────

const clean = (x: unknown, max: number) => truncate(scrubPersonalData(String(x ?? '')).replace(PASSPORT_LIKE, '[redacted]'), max);
/** Safe for HTML. */
const v = (x: unknown, max = 200) => (x === null || x === undefined || x === '' ? '-' : escapeHtml(clean(x, max)));
/** Safe for plain text and headers: scrubbed, one line. */
const t = (x: unknown, max = 200) => (x === null || x === undefined || x === '' ? '-' : clean(x, max).replace(/[\r\n]+/g, ' ').trim());
/** Free text body (several lines allowed): HTML paragraphs / plain text. */
const paragraphsHtml = (x: unknown, max = 1000) =>
  clean(x, max).split(/\r?\n{1,}/).filter((p) => p.trim()).map((p) => `<p style="margin:0 0 14px">${escapeHtml(p.trim())}</p>`).join('');
const safeUrl = (u?: string): string | undefined => {
  if (!u) return undefined;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
};
const greet = (name?: string) => (name ? `Dear ${v(name, 80)},` : 'Hello,');
const greetText = (name?: string) => (name ? `Dear ${t(name, 80)},` : 'Hello,');

// ───────────── shared layout ─────────────

const BRAND = '#0b1f3a';
const ACCENT = '#f97316';

interface Parts {
  subject: string;
  preheader: string;
  heading: string;
  /** Already-safe HTML for the body. */
  bodyHtml: string;
  /** Plain-text lines (already safe). */
  bodyText: string[];
  /** Key facts shown as a small table. Values are raw and escaped here. */
  facts?: Array<[string, string]>;
  button?: { label: string; url?: string };
  footerNote?: string;
  customer?: boolean;
  portalUrl?: string;
}

function layout(p: Parts, agency: string): RenderedEmail {
  const btnUrl = safeUrl(p.button?.url);
  const portal = safeUrl(p.portalUrl);
  const factsHtml = p.facts?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate">${p.facts
        .map(
          ([k, val], i) =>
            `<tr><td style="padding:10px 14px;color:#64748b;font-size:13px;width:42%;${i ? 'border-top:1px solid #e2e8f0;' : ''}">${escapeHtml(k)}</td><td style="padding:10px 14px;font-size:14px;font-weight:600;color:#0f172a;${i ? 'border-top:1px solid #e2e8f0;' : ''}">${val}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  const buttonHtml =
    p.button && btnUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="background:${ACCENT};border-radius:8px"><a href="${escapeHtml(btnUrl)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none">${escapeHtml(p.button.label)}</a></td></tr></table>`
      : '';
  const footer = p.footerNote
    ? `<p style="margin:0 0 6px">${escapeHtml(p.footerNote)}</p>`
    : '';
  const prefs =
    p.customer && portal
      ? `<p style="margin:0 0 6px">You can turn e-mail notifications off in your <a href="${escapeHtml(portal)}" style="color:#475569">customer portal</a>.</p>`
      : '';

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${escapeHtml(p.subject)}</title>
<style>@media (max-width:620px){.wrap{width:100%!important}.px{padding-left:18px!important;padding-right:18px!important}h1{font-size:20px!important}}</style></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1e293b">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(p.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td class="px" style="background:${BRAND};padding:20px 28px;color:#ffffff;font-size:18px;font-weight:700;letter-spacing:.3px">${escapeHtml(agency)}</td></tr>
<tr><td class="px" style="padding:28px 28px 8px"><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:${BRAND}">${escapeHtml(p.heading)}</h1>
<div style="font-size:15px;line-height:1.6">${p.bodyHtml}</div>${factsHtml}${buttonHtml}</td></tr>
<tr><td class="px" style="padding:16px 28px 26px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b">${footer}${prefs}<p style="margin:0">${escapeHtml(agency)}. This is an automated message; please do not reply to it.</p></td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    p.heading,
    '',
    ...p.bodyText,
    ...(p.facts?.length ? ['', ...p.facts.map(([k, val]) => `${k}: ${val.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')}`)] : []),
    ...(p.button && btnUrl ? ['', `${p.button.label}: ${btnUrl}`] : []),
    '',
    '--',
    agency,
    ...(p.customer && portal ? [`To turn e-mail notifications off, use your customer portal: ${portal}`] : []),
    'This is an automated message; please do not reply to it.',
  ].join('\n');

  return { subject: t(p.subject, 150), html, text };
}

// ───────────── the templates ─────────────

type Renderer<K extends EmailTemplateKey> = (d: EmailData[K], agency: string) => Parts;

const RENDERERS: { [K in EmailTemplateKey]: Renderer<K> } = {
  welcome: (d, agency) =>
    ({
      subject: `Welcome to ${agency}`,
      preheader: 'Your customer account is ready.',
      heading: 'Welcome aboard!',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">Thank you for choosing ${escapeHtml(agency)}. Your customer profile is set up, and we will keep you informed about your enquiries, bookings and payments.</p>`,
      bodyText: [greetText(d.name), '', `Thank you for choosing ${agency}. Your customer profile is set up, and we will keep you informed about your enquiries, bookings and payments.`],
      button: d.portalUrl ? { label: 'Open my customer portal', url: d.portalUrl } : undefined,
      customer: true,
      portalUrl: d.portalUrl,
    }),

  inquiry_confirmation: (d) =>
    ({
      subject: `We received your enquiry ${t(d.reference, 30)}`,
      preheader: 'Our team is working on your request.',
      heading: 'We received your enquiry',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">Thank you for your enquiry. A travel agent is looking into the best options for you and will contact you shortly.</p>`,
      bodyText: [greetText(d.name), '', 'Thank you for your enquiry. A travel agent is looking into the best options for you and will contact you shortly.'],
      facts: [['Reference', v(d.reference, 30)], ...(d.origin || d.destination ? ([['Route', `${v(d.origin, 40)} → ${v(d.destination, 40)}`]] as Array<[string, string]>) : [])],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  inquiry_follow_up: (d) =>
    ({
      subject: `Following up on your enquiry ${t(d.reference, 30)}`,
      preheader: 'We would like to hear how we can help.',
      heading: 'Following up on your enquiry',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p>${d.message ? paragraphsHtml(d.message) : '<p style="margin:0 0 14px">We wanted to check whether you have any questions about the options we shared, or if you would like us to adjust them.</p>'}`,
      bodyText: [greetText(d.name), '', d.message ? t(d.message, 1000) : 'We wanted to check whether you have any questions about the options we shared, or if you would like us to adjust them.'],
      facts: [['Reference', v(d.reference, 30)]],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  sale_confirmation: (d) =>
    ({
      subject: `Booking created ${t(d.reference, 30)}`,
      preheader: `Your booking ${t(d.reference, 30)} has been created.`,
      heading: 'Your booking has been created',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">Your booking has been created. Your tickets are issued once the payment is received.${d.portalUrl ? ' You can follow your trip details and payments in your customer portal.' : ''}</p>`,
      bodyText: [greetText(d.name), '', `Your booking has been created. Your tickets are issued once the payment is received.${d.portalUrl ? ' You can follow your trip details and payments in your customer portal.' : ''}`],
      facts: [['Booking', v(d.reference, 30)], ['Total due', formatMoney(d.amount, d.currency)]],
      button: d.portalUrl ? { label: 'View my trips', url: d.portalUrl } : undefined,
      customer: true,
      portalUrl: d.portalUrl,
    }),

  payment_confirmation: (d) =>
    ({
      subject: `Payment received for booking ${t(d.saleReference, 30)}`,
      preheader: `We received ${formatMoney(d.amount, d.currency).replace(/&[a-z]+;/g, '')}. Thank you!`,
      heading: 'Payment received. Thank you!',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">We have received and confirmed your payment.</p>`,
      bodyText: [greetText(d.name), '', 'We have received and confirmed your payment.'],
      facts: [['Amount', formatMoney(d.amount, d.currency)], ['Payment', v(d.paymentReference, 30)], ['Booking', v(d.saleReference, 30)]],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  payment_reminder: (d) =>
    ({
      subject: d.isUpcoming ? `Upcoming payment for booking ${t(d.saleReference, 30)}` : `Payment reminder for booking ${t(d.saleReference, 30)}`,
      preheader: `A balance of ${t(d.outstanding)} ${t(d.currency, 3)} is due${d.isUpcoming ? ` on ${t(d.dueDate, 20)}` : ' (outstanding)'}.`,
      heading: d.isUpcoming ? 'Upcoming payment due' : 'Payment reminder',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">${
        d.isUpcoming
          ? 'This is a friendly reminder that a payment is due soon on your booking. Please complete your payment, or contact us if you have questions.'
          : 'This is a friendly reminder that a balance is still outstanding on your booking. Please complete your payment, or contact us if you have already paid.'
      }</p>`,
      bodyText: [
        greetText(d.name),
        '',
        d.isUpcoming
          ? 'This is a friendly reminder that a payment is due soon on your booking. Please complete your payment, or contact us if you have questions.'
          : 'This is a friendly reminder that a balance is still outstanding on your booking. Please complete your payment, or contact us if you have already paid.',
      ],
      facts: [
        ['Outstanding', formatMoney(d.outstanding, d.currency)],
        ['Booking', v(d.saleReference, 30)],
        [d.isUpcoming ? 'Due date' : 'Was due', v(d.dueDate, 20)],
        // Typed by an administrator, and escaped only: v() would take an account number for a phone number and hide it.
        ...(d.accounts ?? []).map((a): [string, string] => ['Pay into', escapeHtml(`${a.bankName}, ${a.accountName}, account number ${a.accountNumber}`)]),
        ...(d.accounts?.length ? ([['Payment reason', v(d.saleReference, 30)]] as Array<[string, string]>) : []),
      ],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  support_confirmation: (d) =>
    ({
      subject: `Support request ${t(d.caseNumber, 30)} received`,
      preheader: 'We have opened your support request.',
      heading: 'We received your support request',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p><p style="margin:0 0 14px">Your support request has been opened and assigned to our team. We will get back to you as soon as possible.</p>`,
      bodyText: [greetText(d.name), '', 'Your support request has been opened and assigned to our team. We will get back to you as soon as possible.'],
      facts: [['Request', v(d.caseNumber, 30)], ...(d.subject ? ([['Subject', v(d.subject, 120)]] as Array<[string, string]>) : [])],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  support_update: (d) =>
    ({
      subject: `Update on support request ${t(d.caseNumber, 30)}`,
      preheader: t(d.update, 90),
      heading: 'Update on your support request',
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p>${paragraphsHtml(d.update, 600)}`,
      bodyText: [greetText(d.name), '', t(d.update, 600)],
      facts: [['Request', v(d.caseNumber, 30)]],
      customer: true,
      portalUrl: d.portalUrl,
    }),

  // Staff-facing: no customer footer, a plain "open in the system" button when a link is supplied.
  admin_alert: (d) =>
    ({
      subject: t(d.title, 150),
      preheader: t(d.message, 90),
      heading: t(d.title, 150),
      bodyHtml: paragraphsHtml(d.message, 1500),
      bodyText: [t(d.message, 1500)],
      button: d.linkUrl ? { label: 'Open in the system', url: d.linkUrl } : undefined,
      footerNote: 'You receive this because of your notification settings in the agency system.',
    }),

  notice: (d) =>
    ({
      subject: t(d.title, 150),
      preheader: t(d.message, 90),
      heading: t(d.title, 150),
      bodyHtml: `<p style="margin:0 0 14px">${greet(d.name)}</p>${paragraphsHtml(d.message, 1500)}`,
      bodyText: [greetText(d.name), '', t(d.message, 1500)],
      customer: true,
      portalUrl: d.portalUrl,
    }),
};

/** Renders one template. An unknown key (or bad data) falls back to the generic notice, so a message is never lost to a template bug. */
export function renderEmail<K extends EmailTemplateKey>(key: K, data: EmailData[K]): RenderedEmail {
  const fn = RENDERERS[key] as Renderer<K> | undefined;
  if (!fn) throw new Error(`unknown e-mail template: ${String(key)}`);
  const agency = (typeof data?.agencyName === 'string' && data.agencyName.trim().slice(0, 120)) || AGENCY_NAME;
  return layout(fn(data, agency), agency);
}

/** Used by the delivery worker: renders the stored template, or wraps the plain message text when there is none / it cannot render. */
export function renderStoredEmail(template: string | null | undefined, data: unknown, fallback: { subject?: string | null; body: string; portalUrl?: string; agencyName?: string }): RenderedEmail {
  try {
    if (template && (EMAIL_TEMPLATE_KEYS as readonly string[]).includes(template)) {
      return renderEmail(template as EmailTemplateKey, (data ?? {}) as never);
    }
  } catch {
    /* fall through to the generic notice */
  }
  return renderEmail('notice', { title: fallback.subject || 'Notification', message: fallback.body, portalUrl: fallback.portalUrl, agencyName: fallback.agencyName });
}
