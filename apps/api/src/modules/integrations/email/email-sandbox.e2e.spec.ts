import * as nodemailer from 'nodemailer';
import { loadIntegrationsConfig } from '../common/integrations.config';
import { ProviderRegistry } from '../common/provider-registry';
import { EMAIL_TEMPLATE_KEYS, EmailTemplateKey, renderEmail } from './email-templates';
import { MailTransport, SmtpProvider } from './smtp.provider';

/**
 * REAL SMTP against Ethereal (https://ethereal.email), a free sandbox: it accepts mail from anywhere and shows it in a web
 * inbox, but NEVER delivers it to the addressed person. Opt-in: EMAIL_SANDBOX=1 (needs internet). Nothing here can reach a real
 * customer: the account is created on the fly and every recipient is the sandbox inbox itself.
 */
const d = process.env.EMAIL_SANDBOX === '1' ? describe : describe.skip;
jest.setTimeout(120_000);

const SAMPLES: { [K in EmailTemplateKey]: Record<string, unknown> } = {
  welcome: { name: 'Abebe Kebede', portalUrl: 'https://portal.example/portal/login' },
  inquiry_confirmation: { name: 'Abebe Kebede', reference: 'INQ-2026-00012', origin: 'ADD', destination: 'DXB' },
  inquiry_follow_up: { name: 'Abebe Kebede', reference: 'INQ-2026-00012' },
  sale_confirmation: { name: 'Abebe Kebede', reference: 'SAL-2026-00044', amount: '15000.5', currency: 'ETB', portalUrl: 'https://portal.example/portal/trips' },
  payment_confirmation: { name: 'Abebe Kebede', paymentReference: 'PAY-2026-00007', saleReference: 'SAL-2026-00044', amount: '5000', currency: 'ETB' },
  payment_reminder: { name: 'Abebe Kebede', saleReference: 'SAL-2026-00044', outstanding: '10000.5', currency: 'ETB', dueDate: '2026-11-30' },
  support_confirmation: { name: 'Abebe Kebede', caseNumber: 'SUP-2026-00003', subject: 'Change my flight date' },
  support_update: { name: 'Abebe Kebede', caseNumber: 'SUP-2026-00003', update: 'Your support request has been resolved.' },
  admin_alert: { title: 'Payment awaiting confirmation', message: 'A payment of 5,000 ETB needs review.', linkUrl: 'https://portal.example/customers/6f0c2d5e-8a43-4b6e-9f1a-2c3d4e5f6a7b' },
  notice: { name: 'Abebe Kebede', title: 'Travel reminder: ADD-DXB', message: 'Your flight departs tomorrow.' },
};

d('SMTP provider against the Ethereal sandbox inbox', () => {
  let inbox: { user: string; pass: string; smtp: { host: string; port: number; secure: boolean }; web: string };
  let provider: SmtpProvider;
  const previews: string[] = [];

  beforeAll(async () => {
    const acct = await nodemailer.createTestAccount();
    inbox = { user: acct.user, pass: acct.pass, smtp: acct.smtp, web: acct.web };
    const cfg = loadIntegrationsConfig({
      EMAIL_DELIVERY_MODE: 'test', EMAIL_ALLOWED_RECIPIENTS: acct.user, // test mode: only the sandbox inbox
      EMAIL_PROVIDER: 'smtp', EMAIL_HOST: acct.smtp.host, EMAIL_PORT: String(acct.smtp.port), EMAIL_SECURE: String(acct.smtp.secure),
      EMAIL_USERNAME: acct.user, EMAIL_PASSWORD: acct.pass, EMAIL_FROM: acct.user, EMAIL_FROM_NAME: 'Sky Link Travel Agency',
    } as unknown as NodeJS.ProcessEnv);
    expect(cfg.problems).toEqual([]);
    expect(cfg.smtp.enabled).toBe(true);
    // Wrap the real transport only to capture the sandbox preview URL of each accepted message.
    const factory = (c: typeof cfg.smtp): MailTransport => {
      const real = nodemailer.createTransport({ host: c.host, port: c.port, secure: c.secure, auth: { user: c.user!, pass: c.password! }, connectionTimeout: c.connectionTimeoutMs, socketTimeout: c.socketTimeoutMs });
      return {
        verify: () => real.verify(),
        sendMail: async (m) => {
          const info = await real.sendMail(m as nodemailer.SendMailOptions);
          const url = nodemailer.getTestMessageUrl(info);
          if (url) previews.push(url);
          return info;
        },
      };
    };
    provider = new SmtpProvider({ smtp: cfg.smtp } as never, new ProviderRegistry(), factory);
  });

  it('provider connection: health() authenticates against the SMTP server', async () => {
    expect(await provider.health()).toEqual({ ok: true });
  });

  it('a wrong password is reported as a safe, permanent configuration error', async () => {
    const bad = new SmtpProvider(
      { smtp: { enabled: true, host: inbox.smtp.host, port: inbox.smtp.port, secure: inbox.smtp.secure, user: inbox.user, password: 'wrong-password-123', from: inbox.user, connectionTimeoutMs: 8000, socketTimeoutMs: 15000 } } as never,
      new ProviderRegistry(),
    );
    const h = await bad.health();
    expect(h.ok).toBe(false);
    expect(h.detail).toMatch(/EAUTH|535/);
    expect(h.detail).not.toContain('wrong-password-123');
  });

  it.each([...EMAIL_TEMPLATE_KEYS])('valid e-mail: the %s template is accepted by the server and appears in the inbox', async (key) => {
    const mail = renderEmail(key, SAMPLES[key] as never);
    const before = previews.length;
    const out = await provider.send({ deliveryId: `sandbox-${key}-${Date.now()}`, channel: 'EMAIL', address: inbox.user, title: mail.subject, body: mail.text, html: mail.html, format: 'html' });
    expect(out.providerMessageId).toMatch(/^<.+@.+>$/);
    expect(previews.length).toBe(before + 1);
    const page = await fetch(previews[previews.length - 1]);
    expect(page.status).toBe(200);
  });

  it('invalid e-mail addresses are refused before any network call', async () => {
    for (const address of ['', 'nobody', 'a@b', 'a@example.com\r\nBcc: x@evil.com', 'a@example.com, b@example.com']) {
      await expect(provider.send({ deliveryId: 'x', channel: 'EMAIL', address, title: 't', body: 'b', format: 'text' })).rejects.toMatchObject({ kind: 'RECIPIENT_UNREACHABLE' });
    }
  });

  it('timeout configuration: an unreachable server fails fast as a retryable error', async () => {
    const slow = new SmtpProvider(
      { smtp: { enabled: true, host: '10.255.255.1', port: 25, secure: false, from: 'a@example.com', connectionTimeoutMs: 1500, socketTimeoutMs: 1500 } } as never,
      new ProviderRegistry(),
    );
    const started = Date.now();
    await expect(slow.send({ deliveryId: 'x', channel: 'EMAIL', address: 'to@example.com', title: 't', body: 'b', format: 'text' })).rejects.toMatchObject({ kind: 'TRANSIENT' });
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
