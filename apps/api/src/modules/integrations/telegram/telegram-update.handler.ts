import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { structuredLog } from '../../../common/logging/structured-log';
import { shortHash } from '../../../common/logging/redact';
import { TelegramChatsService } from '../../telegram-chats/telegram-chats.service';
import { contactPhone, TelegramContactsService } from '../../telegram-chats/telegram-contacts.service';
import { TOKEN_RE } from '../../telegram-chats/telegram-chat-rules';
import { IntegrationsConfig } from '../common/integrations.config';
import { STAFF_PAYLOAD_PREFIX, StaffTelegramLinkService } from '../common/staff-telegram-link.service';
import { CHOICE_PREFIX, choiceText, parseOptionButton, stillOffered } from '../../inquiries/option-buttons';
import { isClosedStatus } from '../../inquiries/inquiry-status-machine';
import { lockInquiryRow } from '../../inquiries/options-delivered';
import { TelegramProvider } from './telegram.provider';
import { AGENCY_NAME } from './telegram-templates';
import { TelegramRegistrationService } from '../../customer-portal/telegram-registration.service';
import { customerPortalEnabled } from '../../customer-portal/portal-config';
import { SettingsService } from '../../settings/settings.service';
import { ConversationsService } from '../../conversations/conversations.service';

/** What the bot says. Plain text, no user-controlled content except the customer's own first name, never in markup. */
export const REPLIES = {
  greeting: `Welcome to ${AGENCY_NAME}. To receive updates about your trip here, please open the personal link your travel agent gave you.`,
  customerLinked: 'Thank you! Your Telegram is now linked. We will send your trip updates here.',
  stillLinked: 'Welcome back! Your Telegram is linked. We will send your trip updates here, and you can write to us in this chat.',
  staffLinked: 'Done. This chat is now linked to your staff account. You can turn on Telegram notifications in your notification settings.',
  invalidLink: 'This link is invalid or has already been used. Please contact the agency for a new link.',
  expiredLink: 'This link has expired. Please contact the agency for a new link.',
  alreadyLinked: 'This Telegram account is already linked. Please contact your travel agent if you need help.',
  notLinked: 'This chat is not linked to a customer account yet. Please open the personal link your travel agent gave you.',
  received: 'Thank you, we received your message and will reply soon.',
  conversationStarted: 'Thank you! Your message has been received by our travel team. An agent will reply to you here shortly.',
  throttled: 'You have requested several registration links recently. Please wait a while and try again.',
  linkedWithoutPortal: 'Your Telegram is linked to a customer profile created by the agency. To get customer portal access, please contact your travel agent.',
  error: 'Sorry, something went wrong. Please try again in a moment.',
  /** Sent after the agency's name and contact details (see onHelp). */
  help: `Send a message here to reach our travel team.\n/stop - stop announcements and offers (trip messages still arrive)\n/start - turn them back on\n/help - this message`,
  stopped: 'You will no longer receive announcements and offers here. Messages about your own trips will still arrive. Send /start at any time to turn announcements back on.',
  resumed: 'Welcome back! Announcements are switched on again for this chat.',
  /** CR-002: the answer to somebody who is not linked to a customer yet. */
  contactWelcome: `Welcome to ${AGENCY_NAME}! Tell us here where and when you want to fly. Our travel agents can see your Telegram name and what you write.\n\nPlease also tap "Share my phone number" below, so that an agent can contact you.\n\nIf an agent gave you a personal link, open it to connect this chat.`,
  contactReceived: 'Thank you, our travel agents can see your message. Please tap "Share my phone number" below if you have not done so yet, so that an agent can contact you.',
  phoneSaved: 'Thank you! An agent will contact you on this number.',
  phoneNotYours: 'Please use the "Share my phone number" button to send your own number.',
  /** INQ-05: the answers to a tapped price option. A choice is a message to the agent, never a booking. */
  optionChosen: (choice: string) => `Thank you! You chose ${choice}\n\nThis is not a booking yet. An agent will confirm the seats and the price with you here. To change your mind, tap another option.`,
  optionOutdated: 'This offer has changed or expired. We have told our travel team, and an agent will send you a new one here.',
  optionClosed: 'This request is already completed or closed. If you need anything, just write to us here.',
  optionUnknown: 'This option is no longer available. Please write to us here and an agent will help you.',
  optionRepeated: 'We already have this choice.',
  askAgency: `Welcome to ${AGENCY_NAME}. To link this chat, please contact the agency for a new link.`,
} as const;

/** Telegram asks the person to confirm before the number is sent. */
export const SHARE_PHONE_KEYBOARD = { keyboard: [[{ text: 'Share my phone number', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
const REMOVE_KEYBOARD = { remove_keyboard: true };

export const minutesLeft = (d: Date) => Math.max(1, Math.round((d.getTime() - Date.now()) / 60000));

export const REGISTRATION_INVITE = (url: string, expiresAt: Date) =>
  `Welcome to ${AGENCY_NAME}!

Complete your customer registration using your personal link:

${url}

Your Telegram account will automatically be connected to your customer profile.

This link is personal, can be used once, and expires in ${minutesLeft(expiresAt)} minutes. Send /start again for a new link.`;

export const ALREADY_REGISTERED = (url: string) =>
  `Welcome back to ${AGENCY_NAME}!

Your account is already registered and linked to this Telegram account.

Open your customer portal:
${url}`;

const mapVerifyError = (e: any): string => {
  const code = e?.response?.code ?? e?.getResponse?.()?.code;
  if (code === 'TOKEN_EXPIRED') return REPLIES.expiredLink;
  if (code === 'CUSTOMER_ALREADY_LINKED' || code === 'TELEGRAM_ACCOUNT_ALREADY_LINKED' || code === 'TELEGRAM_ACCOUNT_IN_USE') return REPLIES.alreadyLinked;
  return REPLIES.invalidLink; // never reveal whether a token existed
};

/**
 * Interprets one Telegram update (from the webhook or from long polling; identical for both).
 *  - /start <token>         link a customer (existing verification) or a staff member (`staff_` tokens)
 *  - any text from a linked customer -> stored as an incoming message for the agents
 *  - /start, text or a shared phone number from anyone else -> kept as a Telegram contact for staff (CR-002)
 *  - a tapped price option     -> stored as the customer's message, for the agents to act on (INQ-05)
 *  - the user blocked / removed the bot -> that chat is marked unreachable (no more sends)
 */
@Injectable()
export class TelegramUpdateHandler {
  private readonly log = new Logger(TelegramUpdateHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chats: TelegramChatsService,
    private readonly staffLinks: StaffTelegramLinkService,
    private readonly telegram: TelegramProvider,
    private readonly config: IntegrationsConfig,
    private readonly registration: TelegramRegistrationService,
    @Optional() private readonly conversations?: ConversationsService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly contacts?: TelegramContactsService,
  ) {}

  async handle(update: Record<string, any>): Promise<void> {
    if (update.my_chat_member) return this.onMembership(update.my_chat_member);
    if (update.callback_query) return this.onButton(update.callback_query);
    const m = update.message;
    if (!m || m.chat?.type !== 'private' || !m.from || m.from.is_bot) return; // only private chats with real people
    const text: string = typeof m.text === 'string' ? m.text : '';
    const chatId = BigInt(m.chat.id);

    const start = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text);
    if (start) return this.onStart(m, chatId, start[1]);
    if (/^\/help(?:@\w+)?\s*$/.test(text)) return this.onHelp(chatId);
    if (/^\/stop(?:@\w+)?\s*$/.test(text)) return this.onStop(chatId);
    if (m.contact) return this.onSharedPhone(m, chatId);
    if (!text) return; // stickers, photos...: not handled in this phase

    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!chat || !chat.isVerified || !chat.customerId) {
      if (await this.saveContact(m, chatId)) {
        const { first } = await this.contacts!.addMessage(chatId, text);
        if (first) await this.reply(chatId, REPLIES.contactReceived, SHARE_PHONE_KEYBOARD); // once a day, not after every line
        return;
      }
      await this.reply(chatId, REPLIES.notLinked);
      return;
    }

    // Store in unified conversation system. `null` = the conversation step did not run (module absent or it failed).
    let isNew: boolean | null = null;
    if (this.conversations) {
      try {
        const convResult = await this.conversations.handleInboundTelegram(chat.customerId, text, m.message_id);
        isNew = convResult.isNew;
      } catch (err: any) {
        this.log.error(`Unified conversation error for incoming message: ${err.message}`);
      }
    }

    await this.prisma.incomingMessage.create({ data: { chatId, customerId: chat.customerId, text: text.slice(0, 4000) } });
    structuredLog(this.log, 'log', 'incoming customer message stored', { chat: shortHash(chatId), customerId: chat.customerId });

    // A new conversation is acknowledged once; inside an ongoing one the agent answers. If the conversation step did not
    // run, the customer still gets the plain receipt: the message is stored for the agents and must not go unanswered.
    if (isNew === true) await this.reply(chatId, REPLIES.conversationStarted);
    else if (isNew === null) await this.reply(chatId, REPLIES.received);
  }

  /** A tapped button. Telegram shows a waiting sign on it until it is answered, so it is answered whatever happens. */
  private async onButton(q: Record<string, any>) {
    if (q.message?.chat?.type !== 'private' || !q.from || q.from.is_bot) return;
    let note: string | undefined;
    try {
      note = await this.onOption(q, BigInt(q.message.chat.id));
    } finally {
      await this.telegram.api?.answerCallbackQuery(String(q.id), note).catch(() => undefined); // too old to answer: the chat message says it all
    }
  }

  /**
   * INQ-05: the customer tapped a price option. The button's data only says which option: whether it is theirs and still on
   * offer is read from the database. The choice reaches the agents as the customer's message; the inquiry, the option and
   * the sale are not touched, staff do that. Returns a short note for the customer's screen when nothing new was said.
   */
  private async onOption(q: Record<string, any>, chatId: bigint): Promise<string | undefined> {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!chat?.isVerified || !chat.customerId) return void (await this.reply(chatId, REPLIES.notLinked));
    const customerId = chat.customerId;

    const tapped = parseOptionButton(q.data);
    const option = tapped && (await this.prisma.inquiryOption.findUnique({ where: { id: tapped.optionId }, include: { inquiry: { select: { customerId: true, reference: true, status: true } } } }));
    if (!option || option.inquiry.customerId !== customerId) return void (await this.reply(chatId, REPLIES.optionUnknown));
    const { reference, status } = option.inquiry;
    if (isClosedStatus(status)) return void (await this.reply(chatId, REPLIES.optionClosed));

    const valid = stillOffered(option, tapped!.terms);
    const text = choiceText(reference, tapped!.number, option, valid);
    // Two quick taps are two updates that may be handled at the same time: under the lock the second one sees the first.
    // Only choices made since this message was sent count as a repeat: the same offer sent again later can be chosen again.
    const since = new Date(Number(q.message.date ?? 0) * 1000);
    const isNew = await this.prisma.$transaction(async (tx) => {
      await lockInquiryRow(tx, option.inquiryId);
      const last = await tx.incomingMessage.findFirst({ where: { chatId, customerId, receivedAt: { gte: since }, text: { startsWith: CHOICE_PREFIX(reference) } }, orderBy: { receivedAt: 'desc' }, select: { text: true } });
      if (last?.text === text) return false;
      await tx.incomingMessage.create({ data: { chatId, customerId, text, receivedAt: new Date() } });
      return true;
    });
    if (!isNew) return REPLIES.optionRepeated;

    try {
      await this.conversations?.handleInboundTelegram(customerId, text);
    } catch (err: any) {
      this.log.error(`Unified conversation error for a chosen option: ${err.message}`);
    }
    structuredLog(this.log, 'log', 'customer chose a price option', { chat: shortHash(chatId), customerId, inquiryId: option.inquiryId, valid });
    if (!valid) return void (await this.reply(chatId, REPLIES.optionOutdated));
    await this.tick(q, chatId);
    return void (await this.reply(chatId, REPLIES.optionChosen(text.slice(CHOICE_PREFIX(reference).length + 'I choose '.length))));
  }

  /** Marks the chosen button. The others stay, so the customer can still change their mind. */
  private async tick(q: Record<string, any>, chatId: bigint) {
    const rows = q.message.reply_markup?.inline_keyboard;
    if (!Array.isArray(rows)) return;
    const marked = rows.map((row: any[]) => row.map((b) => ({ ...b, text: `${b.callback_data === q.data ? '✅ ' : ''}${String(b.text).replace(/^✅ /, '')}` })));
    await this.telegram.api?.editButtons(chatId.toString(), q.message.message_id, marked).catch(() => undefined); // only a decoration
  }

  /** CR-002: remembers who wrote. False when contacts are not kept here, or for a staff member's own chat. */
  private async saveContact(m: Record<string, any>, chatId: bigint): Promise<boolean> {
    return !!(await this.contacts?.save({ telegramUserId: BigInt(m.from.id), chatId, username: m.from.username, firstName: m.from.first_name, lastName: m.from.last_name }));
  }

  /** A shared phone number. Only the sender's own: Telegram puts the owner's id on the card, and anybody can forward a card. */
  private async onSharedPhone(m: Record<string, any>, chatId: bigint) {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (chat?.isVerified || !(await this.saveContact(m, chatId))) return;
    const phone = m.contact.user_id === m.from.id ? contactPhone(m.contact.phone_number) : null;
    if (!phone) return this.reply(chatId, REPLIES.phoneNotYours, SHARE_PHONE_KEYBOARD);
    await this.contacts!.setPhone(BigInt(m.from.id), phone);
    structuredLog(this.log, 'log', 'telegram contact shared a phone number', { chat: shortHash(chatId) });
    return this.reply(chatId, REPLIES.phoneSaved, REMOVE_KEYBOARD);
  }

  private async onStart(m: Record<string, any>, chatId: bigint, payload?: string) {
    if (!payload) return this.onBareStart(m, chatId);
    if (!TOKEN_RE.test(payload) && !(payload.startsWith(STAFF_PAYLOAD_PREFIX) && payload.length <= 64)) return this.reply(chatId, REPLIES.invalidLink);

    const telegramUserId = BigInt(m.from.id);
    try {
      if (payload.startsWith(STAFF_PAYLOAD_PREFIX)) {
        await this.staffLinks.verify(payload, chatId, telegramUserId);
        structuredLog(this.log, 'log', 'staff telegram linked', { chat: shortHash(chatId) });
        return this.reply(chatId, REPLIES.staffLinked);
      }
      await this.chats.verify(
        { token: payload, telegramUserId: String(m.from.id), chatId: String(m.chat.id), username: m.from.username, firstName: m.from.first_name, lastName: m.from.last_name } as any,
        { id: null },
      );
      structuredLog(this.log, 'log', 'customer telegram linked', { chat: shortHash(chatId) });
      return this.reply(chatId, REPLIES.customerLinked);
    } catch (e) {
      structuredLog(this.log, 'warn', 'telegram link refused', { chat: shortHash(chatId), code: (e as any)?.response?.code });
      return this.reply(chatId, mapVerifyError(e));
    }
  }

  /** Bare /start: detect who this is (ids come from Telegram, never from a user-typed value) and send the right message. */
  private async onBareStart(m: Record<string, any>, chatId: bigint) {
    // Announcements the customer switched off with /stop: back on.
    const existing = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (existing?.isVerified && existing.broadcastOptOut) {
      await this.prisma.telegramChat.updateMany({ where: { chatId }, data: { broadcastOptOut: false } });
      structuredLog(this.log, 'log', 'telegram chat resumed by customer', { chat: shortHash(chatId) });
      return this.reply(chatId, REPLIES.resumed);
    }
    const saved = !existing?.isVerified && (await this.saveContact(m, chatId));
    const askAgency = async () => (saved ? this.reply(chatId, await this.named(REPLIES.contactWelcome), SHARE_PHONE_KEYBOARD) : this.reply(chatId, await this.named(REPLIES.askAgency)));
    // Customers never log in (SRS section 2): with the portal closed there is nothing to register for and no link to send.
    if (!customerPortalEnabled()) return existing?.isVerified ? this.reply(chatId, REPLIES.stillLinked) : askAgency();
    // TG-02: an unknown chat is only ever linked through a staff-issued link, unless self-registration is switched on.
    if (!existing?.isVerified && !(await this.settings?.get())?.telegramSelfRegistrationEnabled) return askAgency();
    try {
      const out = await this.registration.onStart({
        telegramUserId: BigInt(m.from.id),
        chatId,
        username: m.from.username,
        firstName: m.from.first_name,
        lastName: m.from.last_name,
        languageCode: m.from.language_code,
      });
      switch (out.kind) {
        case 'registered': return this.reply(chatId, await this.named(ALREADY_REGISTERED(out.portalUrl)));
        case 'linked-without-portal': return this.reply(chatId, REPLIES.linkedWithoutPortal);
        case 'throttled': return this.reply(chatId, REPLIES.throttled);
        case 'link': return this.reply(chatId, await this.named(REGISTRATION_INVITE(out.url, out.expiresAt)));
      }
    } catch (e) {
      structuredLog(this.log, 'error', 'registration start failed', { chat: shortHash(chatId), message: (e as Error).message });
      return this.reply(chatId, REPLIES.error);
    }
  }

  /** A bot text with the agency name from Settings in place of the built-in one. */
  private async named(text: string) {
    const name = (await this.settings?.get().catch(() => null))?.agencyName?.trim();
    return name ? text.replace(AGENCY_NAME, () => name) : text;
  }

  /** /help: the agency's contact details (SRS 5.3) and what the bot understands. */
  private async onHelp(chatId: bigint) {
    const cfg = await this.settings?.get().catch(() => null);
    const phone = cfg?.agencyPhone?.trim();
    const contact = [`This is the ${cfg?.agencyName?.trim() || AGENCY_NAME} assistant.`, ...(phone ? [`Phone: ${phone}`] : [])].join('\n');
    return this.reply(chatId, `${contact}\n\n${REPLIES.help}`);
  }

  /** /stop: no more broadcasts in this chat (also those already queued); messages about the customer's own trips go on. */
  private async onStop(chatId: bigint) {
    await this.prisma.telegramChat.updateMany({ where: { chatId, isVerified: true }, data: { broadcastOptOut: true } });
    structuredLog(this.log, 'log', 'telegram chat opted out by customer', { chat: shortHash(chatId) });
    return this.reply(chatId, REPLIES.stopped);
  }

  /** `my_chat_member`: the person blocked the bot (kicked) or left: nothing may be sent any more. Unblocking (member) undoes it. */
  private async onMembership(change: Record<string, any>) {
    if (change.chat?.type !== 'private') return;
    const status = change.new_chat_member?.status;
    const chatId = BigInt(change.chat.id);
    if (status === 'member') return this.onUnblocked(chatId);
    if (status !== 'kicked' && status !== 'left') return;
    await this.prisma.telegramChat.updateMany({ where: { chatId }, data: { status: 'blocked', isActive: false } });
    await this.staffLinks.forgetChat(chatId);
    structuredLog(this.log, 'log', 'telegram chat marked unreachable', { chat: shortHash(chatId) });
  }

  /** The customer is still linked, so messages go out again; a chat that staff switched off stays off until staff switch it on. */
  private async onUnblocked(chatId: bigint) {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!chat?.isVerified || !chat.customerId || chat.status !== 'blocked') return;
    const staff = await this.prisma.auditLog.findFirst({
      where: { entityType: 'telegram_chats', entityId: chat.id, action: { in: ['TELEGRAM_ACTIVATED', 'TELEGRAM_DEACTIVATED'] } },
      orderBy: { createdAt: 'desc' },
      select: { action: true },
    });
    if (staff?.action === 'TELEGRAM_DEACTIVATED') return;
    await this.prisma.telegramChat.updateMany({ where: { id: chat.id, status: 'blocked' }, data: { status: 'active', isActive: true } });
    structuredLog(this.log, 'log', 'telegram chat reachable again', { chat: shortHash(chatId) });
  }

  /** A reply is a courtesy: if it fails, the update itself was still handled and must not be retried. */
  private async reply(chatId: bigint, text: string, keyboard?: Record<string, unknown>) {
    try {
      await (keyboard ? this.telegram.api?.sendMessage(chatId.toString(), text, false, keyboard) : this.telegram.api?.sendMessage(chatId.toString(), text));
    } catch (e) {
      structuredLog(this.log, 'warn', 'telegram reply failed', { chat: shortHash(chatId), kind: (e as any)?.kind });
    }
  }
}
