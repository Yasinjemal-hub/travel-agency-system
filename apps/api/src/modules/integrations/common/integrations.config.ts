import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

/**
 * ALL integration settings, read from the environment in one place and validated once at boot. Secrets are never
 * logged or returned by an API. Names:
 *
 *   TELEGRAM_BOT_TOKEN        bot token from @BotFather            (enables Telegram)
 *   TELEGRAM_MODE             off | polling | webhook              (default: off. Set polling for local development, webhook for production;
 *                                                                   never implicit, so a real token in .env cannot start consuming a live bot by accident)
 *   TELEGRAM_WEBHOOK_SECRET   16-256 chars [A-Za-z0-9_-]          (required in webhook mode)
 *   TELEGRAM_WEBHOOK_URL      public https URL of POST /api/v1/integrations/telegram/webhook (required in webhook mode)
 *   TELEGRAM_BOT_USERNAME     used to build deep links
 *   EMAIL_PROVIDER EMAIL_HOST EMAIL_PORT EMAIL_SECURE EMAIL_USERNAME EMAIL_PASSWORD EMAIL_FROM EMAIL_FROM_NAME   (enables e-mail)
 *   EMAIL_CONNECTION_TIMEOUT_MS EMAIL_SOCKET_TIMEOUT_MS                                                   (optional timeouts)
 *   EMAIL_PROVIDER=resend with RESEND_API_KEY and EMAIL_FROM sends through Resend's HTTPS API; EMAIL_HOST / PORT / USERNAME / PASSWORD are then ignored
 *   The older SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASSWORD / SMTP_FROM names still work
 *   (EMAIL_* wins when both are set).
 *   QUEUE_ENABLED=false       turns the background workers off
 */

const bool = (v: string | undefined, dflt = false) => (v === undefined || v === '' ? dflt : ['1', 'true', 'yes'].includes(v.toLowerCase()));

const telegramSchema = z.object({
  token: z.string().min(20).regex(/^\d{3,}:[A-Za-z0-9_-]{20,}$/, 'does not look like a bot token'),
  mode: z.enum(['off', 'polling', 'webhook']),
  webhookSecret: z.string().min(16).max(256).regex(/^[A-Za-z0-9_-]+$/, 'only A-Z a-z 0-9 _ - are allowed').optional(),
  webhookUrl: z.string().url().refine((u) => u.startsWith('https://'), 'must be https').optional(),
  botUsername: z.string().regex(/^[A-Za-z0-9_]{3,64}$/).default('TravelAgencyEtBot'),
});

const smtpSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().optional(),
  password: z.string().optional(),
  from: z.string().min(3),
  connectionTimeoutMs: z.number().int().min(1000).max(120_000),
  socketTimeoutMs: z.number().int().min(1000).max(300_000),
});

export interface TelegramConfig {
  enabled: boolean;
  mode: 'off' | 'polling' | 'webhook';
  token?: string;
  webhookSecret?: string;
  webhookUrl?: string;
  botUsername: string;
  apiBase: string;
}

export interface SmtpConfig {
  enabled: boolean;
  /** How mail leaves: an SMTP server (default) or Resend's HTTPS API. */
  provider?: 'smtp' | 'resend';
  /** Resend only. */
  apiKey?: string;
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from?: string;
  connectionTimeoutMs: number;
  socketTimeoutMs: number;
  /**
   * E-mail TEST MODE (EMAIL_ALLOWED_RECIPIENTS): when non-empty, e-mail is sent ONLY to these addresses (lower case, whole
   * address); every other recipient is skipped, never sent. Empty = normal delivery.
   */
  allowedRecipients: string[];
  /** EMAIL_DELIVERY_MODE as validated: `test` (allowlist only) or `live` (production only). Undefined = not chosen. */
  deliveryMode?: 'test' | 'live';
}

/** Whole-address, case-insensitive match against the test-mode allowlist. An empty list allows everyone (normal mode). */
export function recipientAllowed(cfg: Partial<Pick<SmtpConfig, 'allowedRecipients'>>, address: string | null | undefined): boolean {
  const list = cfg.allowedRecipients ?? [];
  if (!list.length) return true;
  return !!address && list.includes(address.trim().toLowerCase());
}

export interface LoadedConfig {
  telegram: TelegramConfig;
  smtp: SmtpConfig;
  /** Human-readable configuration problems; never contain secret values. */
  problems: string[];
}

/** Hosting dashboards keep quotes and spaces that .env files drop: `"re_abc" ` means re_abc. */
const tidyMailValues = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).map(([k, v]) => [k, /^(EMAIL|SMTP|RESEND)_/.test(k) ? v?.trim().replace(/^(["'])([^"']*)\1$/, '$2').trim() : v])) as NodeJS.ProcessEnv;

export function loadIntegrationsConfig(rawEnv: NodeJS.ProcessEnv = process.env): LoadedConfig {
  const env = tidyMailValues(rawEnv);
  const problems: string[] = [];

  // ── Telegram ──
  let telegram: TelegramConfig = { enabled: false, mode: 'off', botUsername: env.TELEGRAM_BOT_USERNAME || 'TravelAgencyEtBot', apiBase: 'https://api.telegram.org' };
  if (env.TELEGRAM_BOT_TOKEN) {
    const requested = (env.TELEGRAM_MODE || 'off').toLowerCase();
    const parsed = telegramSchema.safeParse({
      token: env.TELEGRAM_BOT_TOKEN,
      mode: requested,
      // The secret and URL only matter in webhook mode: polling (and off) ignore them, so a placeholder left in .env
      // cannot stop local development from starting.
      webhookSecret: requested === 'webhook' ? env.TELEGRAM_WEBHOOK_SECRET || undefined : undefined,
      webhookUrl: requested === 'webhook' ? env.TELEGRAM_WEBHOOK_URL || undefined : undefined,
      botUsername: env.TELEGRAM_BOT_USERNAME || undefined,
    });
    if (!parsed.success) {
      for (const i of parsed.error.issues) problems.push(`Telegram: ${i.path.join('.') || 'config'} ${i.message}`);
    } else {
      const t = parsed.data;
      if (t.mode === 'webhook' && (!t.webhookSecret || !t.webhookUrl)) {
        problems.push('Telegram: webhook mode needs TELEGRAM_WEBHOOK_SECRET and an https TELEGRAM_WEBHOOK_URL');
      } else {
        telegram = { enabled: t.mode !== 'off', mode: t.mode, token: t.token, webhookSecret: t.webhookSecret, webhookUrl: t.webhookUrl, botUsername: t.botUsername, apiBase: 'https://api.telegram.org' };
      }
    }
  }

  // ── E-mail (SMTP) ──  EMAIL_* names, with the older SMTP_* names as a fallback
  const pick = (a: string, b: string) => env[a] || env[b] || undefined;
  const allowRaw = (env.EMAIL_ALLOWED_RECIPIENTS ?? '').trim();
  const allowedRecipients = allowRaw ? [...new Set(allowRaw.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))] : [];
  const badAllowed = allowedRecipients.filter((a) => !/^[^\s@<>(),;:\"]+@[^\s@<>(),;:\"]+\.[a-z]{2,}$/.test(a));
  if (badAllowed.length) problems.push(`E-mail (SMTP): EMAIL_ALLOWED_RECIPIENTS has ${badAllowed.length} invalid address(es)`);
  let smtp: SmtpConfig = { enabled: false, port: 587, secure: false, connectionTimeoutMs: 5_000, socketTimeoutMs: 15_000, allowedRecipients };
  const provider = (env.EMAIL_PROVIDER || 'smtp').toLowerCase();
  const resend = provider === 'resend';
  const apiKey = resend ? (env.RESEND_API_KEY ?? '').trim() : undefined;
  const host = resend ? 'api.resend.com' : pick('EMAIL_HOST', 'SMTP_HOST');
  if (!['smtp', 'resend', 'off', 'none'].includes(provider)) {
    problems.push(`E-mail (SMTP): EMAIL_PROVIDER "${provider.slice(0, 20)}" is not supported (use "resend", or "smtp" for any other provider's SMTP relay)`);
  } else if (resend && !/^re_\w{8,}$/.test(apiKey!)) {
    problems.push('E-mail (Resend): RESEND_API_KEY is missing or does not look like a Resend key (re_...)');
  } else if (host && (resend || provider === 'smtp')) {
    const portRaw = resend ? '443' : pick('EMAIL_PORT', 'SMTP_PORT');
    const secure = resend || bool(pick('EMAIL_SECURE', 'SMTP_SECURE'), Number(portRaw) === 465);
    const rawFrom = pick('EMAIL_FROM', 'SMTP_FROM');
    // "Yasin Travel" + no-reply@x.com  ->  "Yasin Travel" <no-reply@x.com>.  CR/LF/quotes/angle brackets are removed from the name.
    const fromName = (env.EMAIL_FROM_NAME || '').replace(/[\r\n"<>]+/g, ' ').trim().slice(0, 100);
    const from = rawFrom && fromName && !rawFrom.includes('<') ? `"${fromName}" <${rawFrom.trim()}>` : rawFrom;
    const parsed = smtpSchema.safeParse({
      host,
      port: portRaw ? Number(portRaw) : secure ? 465 : 587,
      secure,
      user: resend ? undefined : pick('EMAIL_USERNAME', 'SMTP_USER'),
      password: resend ? undefined : pick('EMAIL_PASSWORD', 'SMTP_PASSWORD'),
      from,
      connectionTimeoutMs: env.EMAIL_CONNECTION_TIMEOUT_MS ? Number(env.EMAIL_CONNECTION_TIMEOUT_MS) : 5_000,
      socketTimeoutMs: env.EMAIL_SOCKET_TIMEOUT_MS ? Number(env.EMAIL_SOCKET_TIMEOUT_MS) : 15_000,
    });
    if (!parsed.success) {
      for (const i of parsed.error.issues) problems.push(`E-mail (SMTP): ${i.path.join('.') || 'config'} ${i.message}`);
    } else if (!!parsed.data.user !== !!parsed.data.password) {
      problems.push('E-mail (SMTP): EMAIL_USERNAME and EMAIL_PASSWORD must be set together');
    } else {
      // Delivery must be chosen EXPLICITLY, and unrestricted delivery needs two independent settings to agree:
      //   EMAIL_DELIVERY_MODE=test  -> only EMAIL_ALLOWED_RECIPIENTS (required, all valid) ever receive mail
      //   EMAIL_DELIVERY_MODE=live  -> every recipient, ONLY with NODE_ENV=production and no allowlist
      // Anything else (missing / unknown mode, live outside production, a missing or invalid allowlist) fails CLOSED:
      // the settings are kept so they can be checked, but nothing is sent. There is no override.
      const deliveryMode = (env.EMAIL_DELIVERY_MODE ?? '').trim().toLowerCase();
      const reason =
        deliveryMode !== 'test' && deliveryMode !== 'live'
          ? 'EMAIL_DELIVERY_MODE must be set to "test" (allowlisted recipients only) or "live" (production only)'
          : badAllowed.length
            ? 'EMAIL_ALLOWED_RECIPIENTS contains an invalid address'
            : deliveryMode === 'test' && !allowedRecipients.length
              ? 'EMAIL_DELIVERY_MODE=test needs EMAIL_ALLOWED_RECIPIENTS (your own address(es))'
              : deliveryMode === 'live' && env.NODE_ENV !== 'production'
                ? `EMAIL_DELIVERY_MODE=live is only allowed with NODE_ENV=production (NODE_ENV is "${(env.NODE_ENV || 'unset').slice(0, 20)}")`
                : deliveryMode === 'live' && allowedRecipients.length
                  ? 'EMAIL_DELIVERY_MODE=live must not have EMAIL_ALLOWED_RECIPIENTS (use test mode to restrict recipients)'
                  : null;
      const via = { provider: resend ? ('resend' as const) : ('smtp' as const), apiKey };
      const mode = deliveryMode === 'test' || deliveryMode === 'live' ? deliveryMode : undefined;
      if (reason) {
        smtp = { enabled: false, ...parsed.data, ...via, allowedRecipients, deliveryMode: mode };
        problems.push(`E-mail (SMTP): DISABLED - ${reason}`);
      } else {
        smtp = { enabled: true, ...parsed.data, ...via, allowedRecipients, deliveryMode: mode };
      }
    }
  }

  return { telegram, smtp, problems };
}

const isMailProblem = (p: string) => p.startsWith('E-mail');

/**
 * In production a half-configured Telegram bot stops the boot. Wrong e-mail settings do not: e-mail stays off (nothing is
 * sent, each message is recorded as SKIPPED) and the log says why, but staff can keep working.
 */
export function assertConfigForBoot(cfg: LoadedConfig, env: NodeJS.ProcessEnv = process.env) {
  const fatal = cfg.problems.filter((p) => !isMailProblem(p));
  if (env.NODE_ENV === 'production' && fatal.length) {
    throw new Error(`Invalid integration configuration:\n - ${fatal.join('\n - ')}`);
  }
}

@Injectable()
export class IntegrationsConfig {
  private readonly log = new Logger(IntegrationsConfig.name);
  readonly telegram: TelegramConfig;
  readonly smtp: SmtpConfig;
  readonly problems: string[];

  constructor() {
    const cfg = loadIntegrationsConfig(process.env);
    assertConfigForBoot(cfg);
    this.telegram = cfg.telegram;
    this.smtp = cfg.smtp;
    this.problems = cfg.problems;
    for (const p of cfg.problems) {
      if (isMailProblem(p) && process.env.NODE_ENV === 'production') this.log.error(`E-MAIL IS OFF until this setting is corrected: ${p}`);
      else this.log.warn(p);
    }
    if (this.smtp.enabled) {
      const n = this.smtp.allowedRecipients.length;
      if (n) this.log.warn(`E-mail TEST MODE: e-mail is sent ONLY to ${n} allowed recipient(s) (EMAIL_ALLOWED_RECIPIENTS); every other recipient is skipped`);
      else this.log.warn('E-mail LIVE delivery (EMAIL_DELIVERY_MODE=live, NODE_ENV=production): every customer can receive e-mail');
    }
  }
}
