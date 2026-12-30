import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { NotificationChannel } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import { DeliveryOutcome, DeliveryProvider, OutboundMessage } from '../common/delivery-provider';
import { IntegrationsConfig, recipientAllowed } from '../common/integrations.config';
import { ProviderError } from '../common/provider-error';
import { ProviderRegistry } from '../common/provider-registry';
import { ResendTransport } from './resend.transport';

/** The part of a nodemailer transport we use (so tests can supply a fake without any network). */
export interface MailTransport {
  sendMail(mail: Record<string, unknown>): Promise<{ messageId?: string }>;
  verify(): Promise<unknown>;
}

const EMAIL_ADDRESS = /^[^\s@<>(),;:\\"]+@[^\s@<>(),;:\\"]+\.[A-Za-z]{2,}$/;
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** CR / LF in a header value is how header injection works: they never get through. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** Translates nodemailer / SMTP failures to the error kinds the delivery layer understands. */
export function classifySmtpError(e: any): ProviderError {
  if (e instanceof ProviderError) return e; // already classified (Resend)
  const code: string | undefined = e?.code;
  const smtp: number | undefined = typeof e?.responseCode === 'number' ? e.responseCode : undefined;
  const tag = `smtp send failed (${smtp ?? code ?? 'error'})`;
  if (code === 'EAUTH') return new ProviderError('PERMANENT', tag, { code: 'EAUTH' }); // wrong credentials: an operator must fix it
  if (code === 'EENVELOPE' || (smtp !== undefined && [550, 551, 553, 554].includes(smtp))) return new ProviderError('RECIPIENT_UNREACHABLE', tag, { code: String(smtp ?? code) });
  if (smtp !== undefined && smtp >= 400 && smtp < 500) return new ProviderError('TRANSIENT', tag, { code: String(smtp) });
  if (smtp !== undefined && smtp >= 500) return new ProviderError('PERMANENT', tag, { code: String(smtp) });
  return new ProviderError('TRANSIENT', tag, { code: code ?? 'NETWORK' }); // timeouts, DNS, connection resets
}

export const MAIL_TRANSPORT_FACTORY = Symbol('MAIL_TRANSPORT_FACTORY');

/** The e-mail implementation of DeliveryProvider: SMTP via nodemailer, or Resend's HTTPS API (EMAIL_PROVIDER=resend). It registers itself; nothing else knows it. */
@Injectable()
export class SmtpProvider implements DeliveryProvider, OnModuleInit {
  readonly channel = NotificationChannel.EMAIL;
  private transport?: MailTransport;

  constructor(
    private readonly config: IntegrationsConfig,
    private readonly registry: ProviderRegistry,
    /** Test seam only; production uses the real transport below. */
    @Optional() @Inject(MAIL_TRANSPORT_FACTORY) private readonly factory?: (cfg: IntegrationsConfig['smtp']) => MailTransport,
  ) {}

  get name() {
    return this.config.smtp.provider ?? 'smtp';
  }

  onModuleInit() {
    this.registry.register(this);
  }

  isEnabled() {
    return this.config.smtp.enabled;
  }

  /** E-mail TEST MODE (EMAIL_ALLOWED_RECIPIENTS): only allowlisted addresses may receive e-mail. */
  allowsRecipient(address: string | null | undefined) {
    return recipientAllowed(this.config.smtp, address);
  }

  private getTransport(): MailTransport {
    if (!this.transport) {
      const c = this.config.smtp;
      this.transport =
        this.factory?.(c) ??
        (c.provider === 'resend' ? new ResendTransport(c) : undefined) ??
        (nodemailer.createTransport({
          host: c.host,
          port: c.port,
          secure: c.secure,
          // on a plain port, refuse to send credentials or mail unless the connection upgrades to TLS (production)
          requireTLS: !c.secure && process.env.NODE_ENV === 'production',
          auth: c.user ? { user: c.user, pass: c.password } : undefined,
          pool: true,
          maxConnections: 3,
          connectionTimeout: c.connectionTimeoutMs,
          greetingTimeout: c.connectionTimeoutMs,
          socketTimeout: c.socketTimeoutMs,
        }) as unknown as MailTransport);
    }
    return this.transport;
  }

  async send(message: OutboundMessage): Promise<DeliveryOutcome> {
    if (!this.isEnabled()) throw new ProviderError('PERMANENT', 'smtp is not configured', { code: 'NOT_CONFIGURED' });
    const to = oneLine(message.address);
    if (!EMAIL_ADDRESS.test(to)) throw new ProviderError('RECIPIENT_UNREACHABLE', 'invalid e-mail address', { code: 'BAD_ADDRESS' });
    // Last line of defence for test mode: whatever path called us (customer queue, staff copies), nothing leaves for a
    // recipient outside the allowlist.
    if (!this.allowsRecipient(to)) throw new ProviderError('PERMANENT', 'recipient blocked by e-mail test mode', { code: 'TEST_MODE_RECIPIENT_BLOCKED' });

    const from = oneLine(this.config.smtp.from!);
    const domain = from.includes('@') ? from.slice(from.lastIndexOf('@') + 1).replace(/[>\s].*$/, '') : 'localhost';
    const text = message.body;
    try {
      const info = await this.getTransport().sendMail({
        from,
        to,
        subject: oneLine(message.title ?? 'Notification').slice(0, 200),
        text,
        // A rendered template (already escaped by the template layer) is sent as is; plain text is escaped, never interpreted as markup.
        html: message.html ?? `<div style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(text)}</div>`,
        // Deterministic: a resend after a crash carries the same Message-ID, so mail clients can drop the duplicate.
        messageId: `<${message.deliveryId}@${domain}>`,
        headers: {
          'Auto-Submitted': 'auto-generated', // tells auto-responders (out-of-office) not to reply to a system message
          ...(message.correlationId ? { 'X-Correlation-Id': oneLine(message.correlationId) } : {}),
        },
      });
      return { providerMessageId: info.messageId };
    } catch (e) {
      throw classifySmtpError(e);
    }
  }

  async health() {
    if (!this.isEnabled()) return { ok: false, detail: 'not configured' };
    try {
      await this.getTransport().verify();
      return { ok: true };
    } catch (e) {
      return { ok: false, detail: classifySmtpError(e).message };
    }
  }
}
