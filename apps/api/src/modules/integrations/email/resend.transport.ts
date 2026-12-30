import type { SmtpConfig } from '../common/integrations.config';
import { ProviderError } from '../common/provider-error';
import type { MailTransport } from './smtp.provider';

const API = 'https://api.resend.com';
/** Works without a domain of your own, but Resend then delivers only to the address that owns the Resend account. */
const RESEND_TEST_DOMAIN = 'resend.dev';
const senderDomain = (from: string) => from.slice(from.lastIndexOf('@') + 1).replace(/[>\s].*$/, '').toLowerCase();

/** Resend's error answers in the kinds the delivery layer understands. The answer's text is never logged: it can quote addresses. */
export function classifyResendError(status: number, body: { name?: string; message?: string }): ProviderError {
  const text = body.message ?? '';
  const make = (kind: 'PERMANENT' | 'TRANSIENT' | 'RECIPIENT_UNREACHABLE', code: string) => new ProviderError(kind, `resend send failed (${status} ${code})`, { code });
  if (status === 429 || status >= 500 || body.name === 'concurrent_idempotent_requests') return make('TRANSIENT', String(body.name ?? status));
  if (/only send testing emails/i.test(text)) return make('PERMANENT', 'RESEND_TEST_SENDER_ONLY'); // no verified domain yet
  if (/domain is not verified|verify a domain/i.test(text)) return make('PERMANENT', 'SENDER_DOMAIN_NOT_VERIFIED');
  if (status === 401 || /api.?key/i.test(`${body.name} ${text}`)) return make('PERMANENT', 'EAUTH');
  if (status === 422 && /`to`/i.test(text)) return make('RECIPIENT_UNREACHABLE', 'BAD_ADDRESS');
  return make('PERMANENT', String(body.name ?? status));
}

/** Resend over HTTPS (EMAIL_PROVIDER=resend): no SMTP port needed, which some hosts block. */
export class ResendTransport implements MailTransport {
  constructor(
    private readonly cfg: Pick<SmtpConfig, 'apiKey' | 'from' | 'socketTimeoutMs'>,
    private readonly http: typeof fetch = fetch,
  ) {}

  private async call(path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
    let res: Response;
    try {
      res = await this.http(`${API}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json', ...init.headers },
        signal: AbortSignal.timeout(this.cfg.socketTimeoutMs),
      });
    } catch (e: any) {
      throw new ProviderError('TRANSIENT', 'resend send failed (network)', { code: e?.name === 'TimeoutError' ? 'ETIMEDOUT' : 'NETWORK' });
    }
    return { status: res.status, ok: res.ok, body: (await res.json().catch(() => ({}))) as any };
  }

  async sendMail(mail: Record<string, unknown>) {
    const { messageId, from, to, subject, text, html, headers } = mail;
    const res = await this.call('/emails', {
      method: 'POST',
      body: JSON.stringify({ from, to: [to], subject, text, html, headers }),
      // The same delivery always has the same id, so a retry after a lost answer cannot send the message twice.
      headers: { 'Idempotency-Key': String(messageId).replace(/[<>]/g, '') },
    });
    if (!res.ok) throw classifyResendError(res.status, res.body);
    return { messageId: res.body.id as string | undefined };
  }

  /** The key works and the sender's domain is verified. A key limited to sending cannot list domains: that still proves the key. */
  async verify() {
    const res = await this.call('/domains');
    if (res.body?.name === 'restricted_api_key') return true;
    if (!res.ok) throw classifyResendError(res.status, res.body);
    const domain = senderDomain(this.cfg.from ?? '');
    const verified = ((res.body.data ?? []) as Array<{ name: string; status: string }>).some((d) => d.status === 'verified' && d.name.toLowerCase() === domain);
    if (domain !== RESEND_TEST_DOMAIN && !verified) throw new ProviderError('PERMANENT', 'the sender domain is not verified in Resend', { code: 'SENDER_DOMAIN_NOT_VERIFIED' });
    return true;
  }
}
