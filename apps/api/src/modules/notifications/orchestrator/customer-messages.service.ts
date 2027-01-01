import { Injectable, Logger, Optional } from '@nestjs/common';
import { NotificationChannel, NotificationStatus, NotificationType, Prisma } from '@prisma/client';
import { renderCustomerMessage } from './render-customer-message';
import { AgencySettings, SettingsService } from '../../settings/settings.service';
import { currentCorrelationId } from '../../../common/correlation/correlation';
import { structuredLog } from '../../../common/logging/structured-log';
import { ProviderRegistry } from '../../integrations/common/provider-registry';
import { PrismaService } from '../../../prisma/prisma.service';
import { CustomerMessageDraft } from '../../events/customer-messages.rules';
import { CustomerEmailDraft } from '../../events/customer-emails.rules';
import { renderEmail } from '../../integrations/email/email-templates';
import { portalPageUrl } from '../../customer-portal/portal-config';
import { AGENCY_NAME, escapeHtml } from '../../integrations/telegram/telegram-templates';
import { TELEGRAM_MAX_TEXT } from '../../integrations/telegram/telegram.provider';
import { accountsFor, reminderAccountsText } from '../../sales/payment-details';

/** Same shape check the SMTP provider applies; an address that fails it is never queued. */
export const EMAIL_ADDRESS = /^[^\s@<>(),;:\\"]+@[^\s@<>(),;:\\"]+\.[A-Za-z]{2,}$/;

export type EnqueueResult = 'QUEUED' | 'SKIPPED' | 'DUPLICATE';

/** Message types an administrator can switch off on the Settings screen (USR-05, TG-05, TG-06). */
export function disabledBySettings(type: NotificationType, s: AgencySettings | null): boolean {
  if (!s) return false;
  if (type === NotificationType.THANK_YOU) return !s.thankYouEnabled;
  if (type === NotificationType.PAYMENT_RECEIPT) return !s.paymentReceiptsEnabled;
  if (type === NotificationType.BOOKING_UPDATE) return !s.bookingUpdatesEnabled;
  if (type === NotificationType.PAYMENT_REMINDER) return !s.paymentRemindersEnabled;
  if (type === NotificationType.SUPPORT_CONFIRMATION) return !s.supportConfirmationsEnabled;
  if (type === NotificationType.INQUIRY_FOLLOW_UP) return !s.inquiryFollowUpsEnabled;
  if (type === NotificationType.PRE_DEPARTURE_REMINDER) return !s.departureRemindersEnabled;
  return false;
}

/**
 * Writes a message for a CUSTOMER into the existing customer outbound queue (`notifications`). It never sends:
 * the delivery worker does, later, outside any business transaction.
 *
 *  - no linked, verified, active Telegram chat  -> the row is stored as SKIPPED with a reason (visible, never silent)
 *  - the same idempotency key again             -> dropped by the unique index (no duplicate message)
 */
@Injectable()
export class CustomerMessagesService {
  private readonly log = new Logger(CustomerMessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  async enqueue(tx: Prisma.TransactionClient | PrismaService, draft: CustomerMessageDraft, eventId?: string): Promise<EnqueueResult> {
    const chat = await tx.telegramChat.findFirst({
      where: { customerId: draft.customerId, isVerified: true, isActive: true, status: 'active', chatId: { not: null } },
      select: { chatId: true },
      orderBy: { linkedAt: 'desc' },
    });

    const cfg = this.settings ? await this.settings.get() : null;
    const off = disabledBySettings(draft.type, cfg);
    const skip = off ? 'DISABLED_IN_SETTINGS' : chat ? null : 'NO_LINKED_CHAT';
    const text = await this.withAccounts(tx, draft, cfg, await renderCustomerMessage(tx, draft, cfg, this.log));

    const { count } = await tx.notification.createMany({
      data: [
        {
          type: draft.type,
          customerId: draft.customerId,
          chatId: chat?.chatId ?? null,
          body: text.body,
          parseMode: text.parseMode,
          templateId: text.templateId,
          ...(draft.buttons ? { buttons: draft.buttons as unknown as Prisma.InputJsonValue } : {}),
          status: skip ? NotificationStatus.SKIPPED : NotificationStatus.QUEUED,
          error: skip,
          failureKind: skip,
          relatedType: draft.relatedType,
          relatedId: draft.relatedId,
          idempotencyKey: draft.idempotencyKey,
          createdBy: draft.createdBy,
          correlationId: currentCorrelationId() ?? null,
        },
      ],
      skipDuplicates: true,
    });
    void eventId;
    if (count === 0) return 'DUPLICATE';
    return skip ? 'SKIPPED' : 'QUEUED';
  }

  /** CR-004, PAYD-07: the sale of a payment reminder and the accounts it can be paid into. */
  private async reminderAccounts(tx: Prisma.TransactionClient | PrismaService, draft: { type: NotificationType; relatedId: string }, cfg: AgencySettings | null) {
    if (draft.type !== NotificationType.PAYMENT_REMINDER || !cfg?.bankAccounts.length) return null;
    const sale = await tx.sale.findUnique({ where: { id: draft.relatedId }, select: { reference: true, currency: true } });
    const accounts = sale ? accountsFor(cfg, sale.currency) : [];
    return accounts.length ? { reference: sale!.reference, accounts } : null;
  }

  /** Put before the signature when the text ends with it; an edited template without one gets them at the end. */
  private async withAccounts<T extends { body: string; parseMode: string }>(tx: Prisma.TransactionClient | PrismaService, draft: CustomerMessageDraft, cfg: AgencySettings | null, text: T): Promise<T> {
    const pay = await this.reminderAccounts(tx, draft, cfg);
    if (!pay) return text;
    const html = text.parseMode === 'HTML';
    const safe = (s: string) => (html ? escapeHtml(s) : s);
    const block = safe(reminderAccountsText(pay.accounts, pay.reference));
    const signature = `\n${safe(cfg?.agencyName?.trim() || AGENCY_NAME)}`;
    const signed = text.body.endsWith(signature);
    const main = (signed ? text.body.slice(0, -signature.length) : text.body).trimEnd();
    const body = `${main}\n\n${block}${signed ? `\n${signature}` : ''}`;
    return body.length > TELEGRAM_MAX_TEXT ? text : { ...text, body }; // too long for one message: the reminder itself matters more
  }

  /**
   * Queues the E-MAIL copy of a customer message (same outbound queue, channel EMAIL). Preferences are honoured here
   * (a customer who opted out, has no valid address, or is inactive gets a visible SKIPPED row, never a send) and again
   * when the message is sent. The address itself is never stored on the row: the worker reads the customer's current one.
   * The unique idempotency key drops a repeat of the same message.
   *
   * Two things never put the business event at risk (the staff notifications and Telegram message of the same event
   * commit in the same transaction):
   *  - e-mail not configured (no EMAIL_HOST): a SKIPPED row `EMAIL_NOT_CONFIGURED`, so nothing piles up and floods out the
   *    day e-mail is switched on;
   *  - the template cannot be rendered: logged, and a SKIPPED row `RENDER_FAILED` (a retry would fail the same way).
   */
  async enqueueEmail(tx: Prisma.TransactionClient | PrismaService, draft: CustomerEmailDraft): Promise<EnqueueResult> {
    const c = await tx.customer.findUnique({ where: { id: draft.customerId }, select: { fullName: true, email: true, isActive: true, emailOptOut: true } });
    if (!c) return 'SKIPPED'; // the foreign key would refuse a row for a customer that does not exist
    const provider = this.registry.enabled(NotificationChannel.EMAIL);
    const cfg = this.settings ? await this.settings.get() : null;
    const off = disabledBySettings(draft.type, cfg);
    let skip: string | null = off
      ? 'DISABLED_IN_SETTINGS'
      : !provider
      ? 'EMAIL_NOT_CONFIGURED'
      : !c.isActive ? 'CUSTOMER_INACTIVE' : c.emailOptOut ? 'EMAIL_OPT_OUT' : !c.email || !EMAIL_ADDRESS.test(c.email.trim()) ? 'NO_EMAIL'
      : provider.allowsRecipient && !provider.allowsRecipient(c.email) ? 'TEST_MODE_RECIPIENT_BLOCKED' // e-mail test mode: never queued to send
      : null;

    const portalUrl = portalPageUrl(draft.link ?? 'login');
    const pay = await this.reminderAccounts(tx, draft, cfg);
    const data = { ...draft.data, ...(pay ? { accounts: pay.accounts.map((a) => ({ ...a })) } : {}), name: c.fullName, portalUrl, ...(cfg ? { agencyName: cfg.agencyName } : {}) };
    let rendered: { subject: string; text: string };
    try {
      rendered = renderEmail(draft.template, data as never);
    } catch (e) {
      structuredLog(this.log, 'error', 'customer e-mail could not be rendered; skipped', { template: draft.template, type: draft.type, relatedType: draft.relatedType, relatedId: draft.relatedId, error: String((e as Error)?.message ?? e).slice(0, 200) });
      rendered = { subject: '(not rendered)', text: '(the e-mail template could not be rendered)' };
      skip = 'RENDER_FAILED';
    }

    const { count } = await tx.notification.createMany({
      data: [
        {
          type: draft.type,
          channel: 'EMAIL',
          customerId: draft.customerId,
          subject: rendered.subject.slice(0, 200),
          emailTemplate: draft.template,
          emailData: data as Prisma.InputJsonValue,
          body: rendered.text,
          status: skip ? NotificationStatus.SKIPPED : NotificationStatus.QUEUED,
          error: skip,
          failureKind: skip,
          relatedType: draft.relatedType,
          relatedId: draft.relatedId,
          idempotencyKey: draft.idempotencyKey,
          createdBy: draft.createdBy,
          correlationId: currentCorrelationId() ?? null,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return 'DUPLICATE';
    return skip ? 'SKIPPED' : 'QUEUED';
  }
}
