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
 *   SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASSWORD SMTP_FROM   (enables e-mail)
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
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from?: string;
}

export interface LoadedConfig {
  telegram: TelegramConfig;
  smtp: SmtpConfig;
  /** Human-readable configuration problems; never contain secret values. */
  problems: string[];
}

export function loadIntegrationsConfig(env: NodeJS.ProcessEnv = process.env): LoadedConfig {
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

  // ── SMTP ──
  let smtp: SmtpConfig = { enabled: false, port: 587, secure: false };
  if (env.SMTP_HOST) {
    const secure = bool(env.SMTP_SECURE, Number(env.SMTP_PORT) === 465);
    const parsed = smtpSchema.safeParse({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ? Number(env.SMTP_PORT) : secure ? 465 : 587,
      secure,
      user: env.SMTP_USER || undefined,
      password: env.SMTP_PASSWORD || undefined,
      from: env.SMTP_FROM,
    });
    if (!parsed.success) {
      for (const i of parsed.error.issues) problems.push(`SMTP: ${i.path.join('.') || 'config'} ${i.message}`);
    } else if (!!parsed.data.user !== !!parsed.data.password) {
      problems.push('SMTP: SMTP_USER and SMTP_PASSWORD must be set together');
    } else {
      smtp = { enabled: true, ...parsed.data };
    }
  }

  return { telegram, smtp, problems };
}

/** In production a half-configured integration is a deployment mistake: stop the boot instead of silently not sending. */
export function assertConfigForBoot(cfg: LoadedConfig, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === 'production' && cfg.problems.length) {
    throw new Error(`Invalid integration configuration:\n - ${cfg.problems.join('\n - ')}`);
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
    for (const p of cfg.problems) this.log.warn(p);
  }
}
