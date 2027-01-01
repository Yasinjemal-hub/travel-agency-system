import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AGENCY_NAME } from '../integrations/telegram/telegram-templates';

/**
 * USR-05 / TPL-04 / INQ-08: agency settings, stored as key -> JSON in `settings`. Every value has a default, so a fresh
 * database works before anyone opens the Settings screen. Reads are cached briefly (the scheduler asks often); every
 * write clears the cache, so a change applies to messages scheduled after it (TPL-04).
 */
/** CR-004: an account of the agency that customers pay into. */
export interface BankAccount {
  bankName: string;
  accountName: string;
  accountNumber: string;
  currency: string;
}

export interface AgencySettings {
  agencyName: string;
  agencyPhone: string;
  agencyLogoUrl: string;
  defaultCurrency: string;
  /** Currencies staff may record (SAL-10). */
  currencies: string[];
  /** CR-004: sent to customers as payment details. */
  bankAccounts: BankAccount[];
  timezone: string;
  /** INQ-08: an inquiry with no response for longer than this is overdue (default 2 hours). */
  inquiryOverdueHours: number;
  /** TG-06: hours before the first departure (several allowed, e.g. 72, 24, 3). */
  reminderIntervalsHours: number[];
  departureRemindersEnabled: boolean;
  /** TG-05: the thank-you message on Ticket Issued. */
  thankYouEnabled: boolean;
  /** Payment receipts sent when a payment is confirmed. */
  paymentReceiptsEnabled: boolean;
  /** Booking cancelled, flights changed, money refunded. */
  bookingUpdatesEnabled: boolean;
  /** Upcoming and overdue payment reminders. */
  paymentRemindersEnabled: boolean;
  /** "We received your request" when a support case is opened. */
  supportConfirmationsEnabled: boolean;
  /** The e-mail to a customer whose inquiry is still unanswered. */
  inquiryFollowUpsEnabled: boolean;
  /**
   * Off (the default, TG-02): a chat is linked only through a staff-issued link, and a bare /start answers "ask the
   * agency for a link". On: a new customer's bare /start gets a customer-portal registration link; this needs the portal
   * to be open as well (CUSTOMER_PORTAL_ENABLED).
   */
  telegramSelfRegistrationEnabled: boolean;
  /** CR-001 (WEB-05): visitors may send inquiries from the website. Off: the form says to contact the agency. */
  websiteInquiriesEnabled: boolean;
  /** SUP-05: escalate an unresolved case after this many hours, per priority. */
  supportEscalationHours: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT', number>;
  /** SUP-03: a Resolved case is closed automatically after this many days. */
  supportAutoCloseDays: number;
  /** SAL-09: mark Travel Completed this many days after the last segment's arrival. */
  travelCompletedAfterDays: number;
}

export const SETTING_DEFAULTS: AgencySettings = {
  agencyName: AGENCY_NAME,
  agencyPhone: '',
  agencyLogoUrl: '',
  defaultCurrency: process.env.DEFAULT_CURRENCY?.trim() || 'ETB',
  currencies: ['ETB', 'USD'],
  bankAccounts: [],
  timezone: process.env.TIMEZONE?.trim() || 'Africa/Addis_Ababa',
  inquiryOverdueHours: 2,
  reminderIntervalsHours: [24],
  departureRemindersEnabled: true,
  thankYouEnabled: true,
  paymentReceiptsEnabled: true,
  bookingUpdatesEnabled: true,
  paymentRemindersEnabled: true,
  supportConfirmationsEnabled: true,
  inquiryFollowUpsEnabled: true,
  telegramSelfRegistrationEnabled: false,
  websiteInquiriesEnabled: true,
  supportEscalationHours: { LOW: 72, MEDIUM: 24, HIGH: 8, URGENT: 2 },
  supportAutoCloseDays: 7,
  travelCompletedAfterDays: 1,
};

/** Storage key of each setting (snake_case, as seeded). */
export const SETTING_KEYS: Record<keyof AgencySettings, string> = {
  agencyName: 'agency_name',
  agencyPhone: 'agency_phone',
  agencyLogoUrl: 'agency_logo_url',
  defaultCurrency: 'default_currency',
  currencies: 'currencies',
  bankAccounts: 'bank_accounts',
  timezone: 'timezone',
  inquiryOverdueHours: 'inquiry_overdue_threshold_hours',
  reminderIntervalsHours: 'reminder_intervals_hours',
  departureRemindersEnabled: 'departure_reminders_enabled',
  thankYouEnabled: 'thank_you_enabled',
  paymentReceiptsEnabled: 'payment_receipts_enabled',
  bookingUpdatesEnabled: 'booking_updates_enabled',
  paymentRemindersEnabled: 'payment_reminders_enabled',
  supportConfirmationsEnabled: 'support_confirmations_enabled',
  inquiryFollowUpsEnabled: 'inquiry_follow_ups_enabled',
  telegramSelfRegistrationEnabled: 'telegram_self_registration_enabled',
  websiteInquiriesEnabled: 'website_inquiries_enabled',
  supportEscalationHours: 'support_escalation_hours',
  supportAutoCloseDays: 'support_auto_close_days',
  travelCompletedAfterDays: 'travel_completed_after_days',
};

const CACHE_MS = 15_000;

/** "1234567890:AAH...xyz" -> "1234…xyz" (SEC-07: the token itself never leaves the server). */
export function maskSecret(v: string | undefined | null): string | null {
  if (!v) return null;
  const t = v.trim();
  if (t.length <= 8) return '••••';
  return `${t.slice(0, 4)}••••••${t.slice(-3)}`;
}

@Injectable()
export class SettingsService {
  private cache: { at: number; value: AgencySettings } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<AgencySettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const rows = await this.prisma.setting.findMany();
    const byKey = new Map(rows.map((r) => [r.key, r.value]));
    const value = { ...SETTING_DEFAULTS } as AgencySettings;
    for (const [field, key] of Object.entries(SETTING_KEYS) as Array<[keyof AgencySettings, string]>) {
      const raw = byKey.get(key);
      if (raw === undefined) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed !== null && typeof parsed === typeof SETTING_DEFAULTS[field]) (value as any)[field] = parsed;
      } catch {
        // a hand-edited row holding a bare string (not JSON) is still usable for a text setting
        if (typeof SETTING_DEFAULTS[field] === 'string' && raw.trim()) (value as any)[field] = raw.trim();
      }
    }
    this.cache = { at: Date.now(), value };
    return value;
  }

  /** What the Settings screen shows: the values plus read-only facts about the bot (token masked). */
  async view() {
    const settings = await this.get();
    return {
      ...settings,
      telegram: {
        botUsername: process.env.TELEGRAM_BOT_USERNAME || null,
        botTokenMasked: maskSecret(process.env.TELEGRAM_BOT_TOKEN),
        mode: process.env.TELEGRAM_MODE || 'off',
        note: 'The bot token is configured on the server (environment), never stored in the database.',
      },
    };
  }

  async update(patch: Partial<AgencySettings>, actor: { id: string }, ip?: string | null) {
    const before = await this.get();
    patch = { ...patch };
    if (patch.currencies) patch.currencies = [...new Set(patch.currencies)];
    if (patch.reminderIntervalsHours) patch.reminderIntervalsHours = [...new Set(patch.reminderIntervalsHours)];
    if (patch.currencies || patch.defaultCurrency) {
      const currencies = patch.currencies ?? before.currencies;
      const main = patch.defaultCurrency ?? before.defaultCurrency;
      if (!currencies.includes(main)) {
        throw new BadRequestException({ code: 'DEFAULT_CURRENCY_NOT_ENABLED', message: `The default currency ${main} must be one of the currencies in use (${currencies.join(', ')})` });
      }
    }
    if (patch.bankAccounts) {
      const currencies = patch.currencies ?? before.currencies;
      const wrong = patch.bankAccounts.find((a) => !currencies.includes(a.currency));
      if (wrong) throw new BadRequestException({ code: 'CURRENCY_NOT_ENABLED', message: `Bank account ${wrong.accountNumber}: ${wrong.currency} is not one of the currencies in use (${currencies.join(', ')})` });
    }
    const changed: Partial<AgencySettings> = {};
    for (const [field, val] of Object.entries(patch) as Array<[keyof AgencySettings, unknown]>) {
      if (val === undefined || val === null || !(field in SETTING_KEYS)) continue;
      if (JSON.stringify(val) === JSON.stringify(before[field])) continue;
      (changed as any)[field] = val;
    }
    const fields = Object.keys(changed) as Array<keyof AgencySettings>;
    if (fields.length === 0) return this.view();

    await this.prisma.$transaction(async (tx) => {
      for (const f of fields) {
        const key = SETTING_KEYS[f];
        const value = JSON.stringify(changed[f]);
        await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
    });
    this.cache = null;

    // SEC-05: settings changes with before/after values.
    await this.audit.log({
      userId: actor.id,
      action: 'SETTINGS_UPDATED',
      entityType: 'settings',
      entityId: null,
      before: Object.fromEntries(fields.map((f) => [f, before[f]])),
      after: Object.fromEntries(fields.map((f) => [f, changed[f]])),
      ipAddress: ip ?? null,
    });
    return this.view();
  }

  /**
   * Synchronous read for hot paths that cannot await (list presentation): the cached value, or the defaults before the
   * first load. A stale cache triggers a background refresh, so a change shows within seconds.
   */
  peek(): AgencySettings {
    if (!this.cache || Date.now() - this.cache.at >= CACHE_MS) void this.get().catch(() => undefined);
    return this.cache?.value ?? SETTING_DEFAULTS;
  }

  /** For tests. */
  clearCache() {
    this.cache = null;
  }
}
