import { AGENCY_NAME } from '../telegram/telegram-templates';
import { EMAIL_TEMPLATE_KEYS, EmailTemplateKey, renderEmail, renderStoredEmail } from './email-templates';

const SAMPLES: { [K in EmailTemplateKey]: Record<string, unknown> } = {
  welcome: { name: 'Abebe Kebede', portalUrl: 'https://portal.example/portal/login' },
  inquiry_confirmation: { name: 'Abebe Kebede', reference: 'INQ-2026-00012', origin: 'ADD', destination: 'DXB' },
  inquiry_follow_up: { name: 'Abebe Kebede', reference: 'INQ-2026-00012' },
  sale_confirmation: { name: 'Abebe Kebede', reference: 'SAL-2026-00044', amount: '15000.5', currency: 'ETB', portalUrl: 'https://portal.example/portal/trips' },
  payment_confirmation: { name: 'Abebe Kebede', paymentReference: 'PAY-2026-00007', saleReference: 'SAL-2026-00044', amount: '5000', currency: 'ETB' },
  payment_reminder: { name: 'Abebe Kebede', saleReference: 'SAL-2026-00044', outstanding: '10000.5', currency: 'ETB', dueDate: '2026-11-30' },
  support_confirmation: { name: 'Abebe Kebede', caseNumber: 'SUP-2026-00003', subject: 'Change my flight date' },
  support_update: { name: 'Abebe Kebede', caseNumber: 'SUP-2026-00003', update: 'Your support request has been resolved.' },
  admin_alert: { title: 'Payment awaiting confirmation', message: 'A payment of 5,000 ETB needs review.\nOpen the sale to confirm it.', linkUrl: 'https://portal.example/customers/6f0c2d5e-8a43-4b6e-9f1a-2c3d4e5f6a7b' },
  notice: { name: 'Abebe Kebede', title: 'Travel reminder: ADD-DXB', message: 'Your flight departs tomorrow.' },
};

describe('e-mail templates', () => {
  it('has a sample for every template (nothing is untested)', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...EMAIL_TEMPLATE_KEYS].sort());
  });

  describe.each([...EMAIL_TEMPLATE_KEYS])('%s', (key) => {
    const out = renderEmail(key, SAMPLES[key] as never);

    it('renders a complete, responsive HTML document, a plain-text alternative and a one-line subject', () => {
      expect(out.html.startsWith('<!DOCTYPE html>')).toBe(true);
      expect(out.html).toContain('name="viewport"');
      expect(out.html).toContain('@media (max-width:620px)'); // fluid on phones
      expect(out.html).toContain('max-width:100%');
      expect(out.html).toContain(AGENCY_NAME);
      expect(out.html).not.toMatch(/undefined|\[object Object\]|NaN/);
      expect(out.text.length).toBeGreaterThan(40);
      expect(out.text).not.toMatch(/<[a-z][^>]*>|undefined|\[object Object\]/i); // no markup leaks into the text part
      expect(out.subject).toMatch(/\S/);
      expect(out.subject).not.toMatch(/[\r\n]/);
      expect(out.subject.length).toBeLessThanOrEqual(150);
    });

    it('is consistent: same brand header and automated-message footer in every template', () => {
      expect(out.html).toContain('background:#0b1f3a');
      expect(out.html).toContain('This is an automated message');
      expect(out.text).toContain(AGENCY_NAME);
    });
  });

  it('shows the facts a customer needs, formatted', () => {
    const sale = renderEmail('sale_confirmation', SAMPLES.sale_confirmation as never);
    expect(sale.html).toContain('SAL-2026-00044');
    expect(sale.html).toContain('15,000.50 ETB');
    expect(sale.text).toContain('Total due: 15,000.50 ETB');
    expect(sale.html).toContain('href="https://portal.example/portal/trips"');
    const reminder = renderEmail('payment_reminder', SAMPLES.payment_reminder as never);
    expect(reminder.subject).toBe('Payment reminder for booking SAL-2026-00044');
    expect(reminder.text).toContain('Outstanding: 10,000.50 ETB');
    expect(reminder.text).not.toContain('Pay into');
    const accounts = [{ bankName: 'CBE', accountName: 'Yasin <Travel>', accountNumber: '1000123456789' }];
    const withAccount = renderEmail('payment_reminder', { ...SAMPLES.payment_reminder, accounts } as never);
    expect(withAccount.text).toContain('Pay into: CBE, Yasin <Travel>, account number 1000123456789'); // not hidden as a phone number
    expect(withAccount.html).toContain('Yasin &lt;Travel&gt;');
  });

  it('customer templates carry the e-mail preference note; the administrative alert does not', () => {
    expect(renderEmail('welcome', SAMPLES.welcome as never).text).toContain('turn e-mail notifications off');
    expect(renderEmail('admin_alert', SAMPLES.admin_alert as never).text).not.toContain('customer portal');
  });

  describe('security', () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';

    it('escapes markup in every dynamic value (names, references, subjects, messages)', () => {
      for (const key of EMAIL_TEMPLATE_KEYS) {
        const data = Object.fromEntries(Object.entries(SAMPLES[key]).map(([k, v]) => [k, k === 'portalUrl' || k === 'linkUrl' ? v : evil]));
        const out = renderEmail(key, data as never);
        expect([key, out.html.includes('<script>')]).toEqual([key, false]);
        expect([key, /<img\s/i.test(out.html)]).toEqual([key, false]);
      }
    });

    it('a CR/LF in any value can never reach the subject (header injection)', () => {
      const out = renderEmail('support_confirmation', { name: 'x', caseNumber: 'SUP-1\r\nBcc: attacker@evil.com', subject: 'y' });
      expect(out.subject).not.toMatch(/[\r\n]/);
      const alert = renderEmail('admin_alert', { title: 'Hello\r\nBcc: attacker@evil.com', message: 'm' });
      expect(alert.subject).not.toMatch(/[\r\n]/);
    });

    it('removes e-mail addresses, phone numbers and passport-like numbers from displayed values', () => {
      const out = renderEmail('support_confirmation', { name: 'Abebe', caseNumber: 'SUP-1', subject: 'Call me on +251911223344, mail abebe@example.com, passport EP1234567' });
      for (const body of [out.html, out.text]) {
        expect(body).not.toContain('+251911223344');
        expect(body).not.toContain('abebe@example.com');
        expect(body).not.toContain('EP1234567');
      }
    });

    it('only http(s) links become buttons: javascript: and data: URLs are dropped', () => {
      for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'not a url', 'ftp://x.example']) {
        const out = renderEmail('admin_alert', { title: 'T', message: 'M', linkUrl: bad });
        expect([bad, /href="/.test(out.html)]).toEqual([bad, false]);
      }
      expect(/href="https:\/\/ok\.example\/"/.test(renderEmail('admin_alert', { title: 'T', message: 'M', linkUrl: 'https://ok.example/' }).html)).toBe(true);
    });

    it('has no field that could carry a password, passport number or card details', () => {
      // The data types simply do not list them; extra keys are ignored by every renderer.
      const out = renderEmail('payment_confirmation', { ...(SAMPLES.payment_confirmation as object), password: 'Sup3rSecret99', passportNo: 'EP1234567', cardNumber: '4111111111111111' } as never);
      for (const body of [out.html, out.text, out.subject]) {
        expect(body).not.toContain('Sup3rSecret99');
        expect(body).not.toContain('EP1234567');
        expect(body).not.toContain('4111111111111111');
      }
    });

    it('limits very long values', () => {
      const out = renderEmail('notice', { title: 'T'.repeat(5000), message: 'M'.repeat(50_000) });
      expect(out.html.length).toBeLessThan(20_000);
      expect(out.subject.length).toBeLessThanOrEqual(150);
    });
  });

  describe('renderStoredEmail (used by the delivery worker)', () => {
    it('renders the stored template with its data', () => {
      expect(renderStoredEmail('welcome', SAMPLES.welcome, { body: 'x' }).subject).toBe(`Welcome to ${AGENCY_NAME}`);
    });
    it('falls back to a generic notice built from the stored text when the template is unknown or missing', () => {
      for (const tpl of [null, undefined, 'does_not_exist']) {
        const out = renderStoredEmail(tpl, null, { subject: 'Hello', body: 'Plain text of the message' });
        expect(out.subject).toBe('Hello');
        expect(out.html).toContain('Plain text of the message');
      }
    });
    it('falls back instead of throwing when the stored data is unusable', () => {
      expect(() => renderStoredEmail('payment_confirmation', 'garbage', { subject: 'S', body: 'B' })).not.toThrow();
    });
  });
});

describe('customer e-mails without a customer portal', () => {
  it.each(['welcome', 'sale_confirmation'] as const)('%s never mentions a portal the customer cannot open', (key) => {
    const mail = renderEmail(key, { ...SAMPLES[key], portalUrl: undefined } as never);
    expect(mail.text + mail.html).not.toMatch(/portal/i);
  });
});
