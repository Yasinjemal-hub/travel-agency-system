import { randomUUID } from 'crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { CaseStatus, TelegramRequest } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { structuredLog } from '../../../common/logging/structured-log';
import { shortHash } from '../../../common/logging/redact';
import { TelegramChatsService } from '../../telegram-chats/telegram-chats.service';
import { contactPhone, TelegramContactsService } from '../../telegram-chats/telegram-contacts.service';
import { TOKEN_RE } from '../../telegram-chats/telegram-chat-rules';
import { IntegrationsConfig } from '../common/integrations.config';
import { STAFF_PAYLOAD_PREFIX, StaffTelegramLinkService } from '../common/staff-telegram-link.service';
import { askText, CHOICE_PREFIX, choiceText, noneText, parseOptionButton, parseRequestButton, stillOffered } from '../../inquiries/option-buttons';
import { isClosedStatus } from '../../inquiries/inquiry-status-machine';
import { AGENT_REQUEST, CALL_KEYBOARD, CALL_PREFIX, callRequest, fileText, MENU_KEYBOARD, menuButton, parseCallButton, phoneEnding, SentFile, sentFile, tooBig } from './contact-buttons';
import { ACTIVE_TRIPS, BookingTap, MAX_TRIPS, parseBookingButton, sameDeparture, TOLD, TOLD_PREFIX, tripsText } from './booking-buttons';
import { answersText, MAX_ANSWER, parseRequestTap, questionKeyboard, QUESTIONS, questionText, REQUEST_MS, requestText } from './flight-request';
import { ledgerBalance } from '../../payments/sale-balance';
import { CLOSED_SALE_STATUSES } from '../../sales/sale-status-machine';
import { FINISHED_STATUSES } from '../../support/support-status-machine';
import { TelegramProvider } from './telegram.provider';
import { AGENCY_NAME } from './telegram-templates';
import { TelegramRegistrationService } from '../../customer-portal/telegram-registration.service';
import { customerPortalEnabled, portalPageUrl } from '../../customer-portal/portal-config';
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
  optionNone: 'Thank you for telling us. What would suit you better: another date, time, airline or price? Write it here and an agent will look for other options.',
  askQuestion: 'Please write your question here. An agent will answer you in this chat.',
  /** The menu under the chat. */
  agentAsked: 'We have told our travel team, and an agent will reply to you here. You can already write what you need.',
  callWhen: (ending: string) => `When should we call you? We will use your number ending in ${ending}. If you prefer another number, write it here.`,
  callBooked: (time: string) => `Thank you! We have asked our travel team to call you in the ${time}. To change the time, tap another one.`,
  callNeedsPhone: 'We do not have your phone number yet. Please tap "Share my phone number" below, and an agent will contact you.',
  fileReceived: 'Thank you, we received your file. Our travel team can see it and will reply to you here.',
  fileTooBig: 'Sorry, this file is too large: we can receive files up to 20 MB here. Please send a smaller one, or a photo of it. We have told our travel team that you tried.',
  fileNotStored: 'Sorry, we have received many messages from you today and could not keep this file. Please try again tomorrow, or wait for an agent to contact you.',
  /** Under payment reminders, departure reminders and resolved support requests. */
  answerRepeated: 'We already have this answer.',
  paid: 'Thank you for telling us. Our travel team will check your payment and confirm it here. If you have a receipt, please send a photo of it in this chat.',
  payhelp: 'We have told our travel team, and an agent will help you here. You can already write your question.',
  paymentSettled: 'This booking is already fully paid. Thank you! If you have a question, just write to us here.',
  tripClosed: 'This booking is no longer active. If you need anything, just write to us here.',
  tripMoved: 'The flights of this booking have changed since this message. Tap "My trips" for the current times, or write to us here.',
  tripStarted: 'This flight has already departed. If you need anything, just write to us here.',
  ready: 'Great, have a good trip! If anything changes, tap "I need a change" or write to us here.',
  change: 'We have told our travel team. Please write here what you would like to change, and an agent will reply to you.',
  solved: 'Thank you, we are glad it is solved.',
  unsolved: 'We are sorry about that. We have told our team. Please write here what is still wrong.',
  caseOpen: 'We are already working on this request. If you want to add something, just write it here.',
  /** "My trips". */
  noTrips: 'You have no upcoming trips with us. To plan one, tap "New flight request".',
  tripsNeedLink: 'We can show your trips here once this chat is linked to your customer profile. Please ask an agent here for your personal link.',
  /** "New flight request". */
  requestStart: 'Let us find you a flight. We will ask you three short questions, then send your answers to our travel team.',
  requestSent: (answers: string, inChat: boolean) => `Thank you! We have sent your request to our travel team:\n\n${answers}\n\nThis is not a booking yet. An agent will ${inChat ? 'reply to you here' : 'contact you'}. If you want to add something, just write it.`,
  requestCancelled: 'Your request is cancelled. Nothing was sent.',
  requestEnded: 'This request has already ended. For a new one, tap "New flight request".',
  requestNotStored: 'Sorry, we have received many messages from you today and could not send this request. Please try again tomorrow, or wait for an agent to contact you.',
  askAgency: `Welcome to ${AGENCY_NAME}. To link this chat, please contact the agency for a new link.`,
} as const;

/** Telegram asks the person to confirm before the number is sent. */
export const SHARE_PHONE_KEYBOARD = { keyboard: [[{ text: 'Share my phone number', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };

/** The same request again within this time is not told to staff twice. */
const recently = () => new Date(Date.now() - 10 * 60_000);
const expired = (r: TelegramRequest) => Date.now() - r.updatedAt.getTime() >= REQUEST_MS;
/** The photos of one album arrive within seconds of each other. */
const ALBUM_MS = 60_000;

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
 *  - a tapped button (price options, talk to an agent, call me back) -> stored as the person's message, for the agents to act on
 *  - "New flight request" -> three questions; the answers reach the agents as one message
 *  - a photo, file or voice message -> stored as the person's message; staff open it from there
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

  /** The last update of each chat that is still being handled. */
  private readonly busy = new Map<string, Promise<void>>();

  /**
   * One chat's updates are handled one after the other, in the order they came: the photos of an album arrive as requests at
   * the same moment, and side by side each could open a chat of its own.
   */
  async handle(update: Record<string, any>): Promise<void> {
    const chat = (update.message ?? update.callback_query?.message ?? update.my_chat_member)?.chat?.id;
    if (chat === undefined) return this.process(update);
    return this.inTurn(String(chat), () => this.process(update));
  }

  private async inTurn(key: string, work: () => Promise<void>): Promise<void> {
    const turn = (this.busy.get(key) ?? Promise.resolve()).catch(() => undefined).then(work); // a failure is its own update's
    this.busy.set(key, turn);
    try {
      await turn;
    } finally {
      if (this.busy.get(key) === turn) this.busy.delete(key);
    }
  }

  private async process(update: Record<string, any>): Promise<void> {
    if (update.my_chat_member) return this.onMembership(update.my_chat_member);
    if (update.callback_query) return this.onButton(update.callback_query);
    const m = update.message;
    if (!m || m.chat?.type !== 'private' || !m.from || m.from.is_bot) return; // only private chats with real people
    const text: string = typeof m.text === 'string' ? m.text : '';
    const chatId = BigInt(m.chat.id);

    const start = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text);
    const menu = menuButton(text);
    // A command or a menu button ends an unfinished flight request; what was answered so far still reaches the agents (starting over replaces it).
    if (start || /^\/(help|stop)(?:@\w+)?\s*$/.test(text) || (menu && menu !== 'request')) await this.leaveRequest(chatId);
    if (start) return this.onStart(m, chatId, start[1]);
    if (/^\/help(?:@\w+)?\s*$/.test(text)) return this.onHelp(chatId);
    if (/^\/stop(?:@\w+)?\s*$/.test(text)) return this.onStop(chatId);
    if (m.contact) return this.onSharedPhone(m, chatId);
    const file = sentFile(m);
    if (file) return this.onFile(m, chatId, file);
    if (!text) return; // stickers, locations...: nothing to answer
    if (menu === 'agent') return this.onAskAgent(m, chatId);
    if (menu === 'call') return this.onAskCall(m, chatId);
    if (menu === 'trips') return this.onTrips(m, chatId);
    if (menu === 'request') return this.onNewRequest(m, chatId);

    const open = await this.prisma.telegramRequest.findUnique({ where: { chatId } });
    if (open?.lastMessageId === BigInt(m.message_id)) return this.askNext(chatId, open); // the same message once more
    if (open && !expired(open)) return this.onAnswer(chatId, open, text, m.message_id);
    if (open) await this.leaveRequest(chatId);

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
    if (isNew === true) await this.reply(chatId, REPLIES.conversationStarted, MENU_KEYBOARD);
    else if (isNew === null) await this.reply(chatId, REPLIES.received, MENU_KEYBOARD);
  }

  /** A tapped button. Telegram shows a waiting sign on it until it is answered, so it is answered whatever happens. */
  private async onButton(q: Record<string, any>) {
    if (q.message?.chat?.type !== 'private' || !q.from || q.from.is_bot) return;
    const chatId = BigInt(q.message.chat.id);
    const time = parseCallButton(q.data);
    const booking = parseBookingButton(q.data);
    const request = parseRequestTap(q.data);
    let note: string | undefined;
    try {
      if (!request) await this.leaveRequest(chatId); // "write your question here" must not be answered by the next question
      note = await (request ? this.onRequestTap(q, chatId, request) : booking ? this.onBooking(q, chatId, booking) : time ? this.onCallTime(q, chatId, time) : this.onOffer(q, chatId));
    } finally {
      await this.telegram.api?.answerCallbackQuery(String(q.id), note).catch(() => undefined); // too old to answer: the chat message says it all
    }
  }

  /**
   * INQ-05: a button under the price options. Its data only says which one: whether it is the customer's and still on offer
   * is read from the database. The answer reaches the agents as the customer's message; the inquiry, the option and the sale
   * are not touched, staff do that. Returns a short note for the customer's screen when nothing new was said.
   */
  private async onOffer(q: Record<string, any>, chatId: bigint): Promise<string | undefined> {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!chat?.isVerified || !chat.customerId) return void (await this.reply(chatId, REPLIES.notLinked));
    const customerId = chat.customerId;
    const say = (text: string) => this.reply(chatId, text, MENU_KEYBOARD);

    const tapped = parseOptionButton(q.data);
    const request = parseRequestButton(q.data);
    const select = { customerId: true, reference: true, status: true } as const;
    const option = tapped && (await this.prisma.inquiryOption.findUnique({ where: { id: tapped.optionId }, include: { inquiry: { select } } }));
    const inquiry = option ? option.inquiry : request && (await this.prisma.inquiry.findUnique({ where: { id: request.inquiryId }, select }));
    if (!inquiry || inquiry.customerId !== customerId) return void (await say(REPLIES.optionUnknown));
    const { reference, status } = inquiry;
    if (isClosedStatus(status)) return void (await say(REPLIES.optionClosed));

    if (request?.kind === 'ask') {
      await this.recordOnce(chatId, customerId, askText(reference), askText(reference), recently());
      return void (await say(REPLIES.askQuestion));
    }

    const valid = !option || stillOffered(option, tapped!.terms);
    const text = option ? choiceText(reference, tapped!.number, option, valid) : noneText(reference);
    // Only answers given since this message was sent count as a repeat: the same offer sent again later can be chosen again.
    const since = new Date(Number(q.message.date ?? 0) * 1000);
    if (!(await this.recordOnce(chatId, customerId, text, CHOICE_PREFIX(reference), since))) return REPLIES.optionRepeated;
    structuredLog(this.log, 'log', 'customer answered the price options', { chat: shortHash(chatId), customerId, reference, valid, chosen: !!option });
    if (!valid) return void (await say(REPLIES.optionOutdated));
    await this.tick(q, chatId);
    return void (await say(option ? REPLIES.optionChosen(text.slice(CHOICE_PREFIX(reference).length + 'I choose '.length)) : REPLIES.optionNone));
  }

  /**
   * Stores what a button says as the person's message, for the agents. False, and nothing stored, when their latest message
   * with this `prefix` since `since` already says it. Two quick taps are two updates that may be handled at the same time:
   * under the lock the second one sees the first.
   */
  private async recordOnce(chatId: bigint, customerId: string | null, text: string, prefix: string, since: Date, forInbox = true): Promise<boolean> {
    const isNew = await this.prisma.$transaction(async (tx) => {
      if (customerId) await tx.$queryRaw`SELECT id FROM telegram_chats WHERE chat_id = ${chatId} FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM telegram_contacts WHERE chat_id = ${chatId} FOR UPDATE`;
      const last = await tx.incomingMessage.findFirst({ where: { chatId, customerId, receivedAt: { gte: since }, text: { startsWith: prefix } }, orderBy: { receivedAt: 'desc' }, select: { text: true } });
      if (last?.text === text) return false;
      if (customerId) await tx.incomingMessage.create({ data: { chatId, customerId, text: text.slice(0, 4000), receivedAt: new Date() } });
      else await this.contacts!.addMessage(chatId, text);
      return true;
    });
    if (isNew && customerId && forInbox) await this.toInbox(customerId, text);
    return isNew;
  }

  private async toInbox(customerId: string, text: string) {
    try {
      await this.conversations?.handleInboundTelegram(customerId, text);
    } catch (err: any) {
      this.log.error(`Unified conversation error for a tapped button: ${err.message}`);
    }
  }

  /**
   * A button under a payment reminder, a departure reminder or "your support request is resolved". The booking, the payment and
   * the case are read, never changed: staff do that. Good news ("I'm ready", "Solved") is kept in the customer's history and
   * only reaches the agents' inbox when it takes back a problem they were told about.
   */
  private async onBooking(q: Record<string, any>, chatId: bigint, tap: BookingTap): Promise<string | undefined> {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!chat?.isVerified || !chat.customerId) return void (await this.reply(chatId, REPLIES.notLinked));
    const customerId = chat.customerId;
    const say = (text: string) => this.reply(chatId, text, MENU_KEYBOARD);

    let reference: string;
    if (tap.about === 'case') {
      const found = await this.prisma.supportCase.findFirst({ where: { id: tap.id, customerId }, select: { reference: true, status: true } });
      if (!found) return void (await say(REPLIES.optionUnknown));
      if (!(FINISHED_STATUSES as readonly CaseStatus[]).includes(found.status)) return void (await say(REPLIES.caseOpen));
      reference = found.reference;
    } else {
      const sale = await this.prisma.sale.findFirst({ where: { id: tap.id, customerId }, select: { id: true, reference: true, amountDue: true, ticketStatus: true, segments: { orderBy: { departAt: 'asc' }, take: 1, select: { departAt: true } } } });
      if (!sale) return void (await say(REPLIES.optionUnknown));
      if (CLOSED_SALE_STATUSES.includes(sale.ticketStatus)) return void (await say(REPLIES.tripClosed));
      if (tap.about === 'payment') {
        if ((await ledgerBalance(this.prisma, sale)).outstanding.lte(0)) return void (await say(REPLIES.paymentSettled));
      } else {
        const departAt = sale.segments[0]?.departAt;
        if (!departAt || !sameDeparture(tap.departAt, departAt)) return void (await say(REPLIES.tripMoved));
        if (departAt <= new Date()) return void (await say(REPLIES.tripStarted));
      }
      reference = sale.reference;
    }

    const prefix = TOLD_PREFIX[tap.about](reference);
    const problem = tap.kind === 'ready' ? 'change' : tap.kind === 'solved' ? 'unsolved' : null;
    const earlier = problem && (await this.prisma.incomingMessage.findFirst({ where: { chatId, customerId, text: { startsWith: prefix } }, orderBy: { receivedAt: 'desc' }, select: { text: true } }));
    const forInbox = !problem || (!!earlier && earlier.text === prefix + TOLD[problem]);
    // Only answers given since this message was sent count as a repeat: the next reminder can be answered again.
    if (!(await this.recordOnce(chatId, customerId, prefix + TOLD[tap.kind], prefix, new Date(Number(q.message.date ?? 0) * 1000), forInbox))) return REPLIES.answerRepeated;
    structuredLog(this.log, 'log', 'customer answered a reminder', { chat: shortHash(chatId), customerId, reference, answer: tap.kind });
    await this.tick(q, chatId);
    return void (await say(REPLIES[tap.kind]));
  }

  /** "My trips": only in a chat that is linked and in use, since it shows bookings. */
  private async onTrips(m: Record<string, any>, chatId: bigint) {
    const who = await this.requester(m.from, chatId);
    if (!who) return this.reply(chatId, REPLIES.notLinked);
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId }, select: { isActive: true } });
    if (!who.customerId || !chat?.isActive) return this.reply(chatId, REPLIES.tripsNeedLink, this.keyboardFor(who));
    const now = new Date();
    const sales = await this.prisma.sale.findMany({
      where: { customerId: who.customerId, ticketStatus: { in: ACTIVE_TRIPS }, segments: { some: { arriveAt: { gt: now } } } },
      select: { reference: true, pnr: true, ticketStatus: true, segments: { orderBy: { departAt: 'asc' }, select: { origin: true, destination: true, flightNo: true, departAt: true, arriveAt: true } } },
    });
    const next = (s: (typeof sales)[number]) => s.segments.find((x) => x.arriveAt > now)!.departAt.getTime();
    sales.sort((a, b) => next(a) - next(b));
    const url = portalPageUrl('trips');
    const text = sales.length ? tripsText(sales.slice(0, MAX_TRIPS), sales.length > MAX_TRIPS) : REPLIES.noTrips;
    return this.reply(chatId, `${text}${url ? `\n\nAll your bookings: ${url}` : ''}`, MENU_KEYBOARD);
  }

  /** "New flight request": the first question. Tapped again halfway, it starts over. */
  private async onNewRequest(m: Record<string, any>, chatId: bigint) {
    if (!(await this.requester(m.from, chatId))) return this.reply(chatId, REPLIES.notLinked);
    const old = await this.prisma.telegramRequest.findUnique({ where: { chatId } });
    if (old && expired(old)) await this.leaveRequest(chatId); // given up long ago, not started over
    const start = { id: randomUUID(), answers: [], lastMessageId: BigInt(m.message_id) };
    const open = await this.prisma.telegramRequest.upsert({ where: { chatId }, create: { chatId, ...start }, update: start });
    await this.reply(chatId, REPLIES.requestStart, MENU_KEYBOARD);
    return this.askNext(chatId, open);
  }

  private askNext = (chatId: bigint, open: Pick<TelegramRequest, 'id' | 'answers'>) => this.reply(chatId, questionText(open.answers.length), questionKeyboard(open.id, open.answers.length));

  private async onRequestTap(q: Record<string, any>, chatId: bigint, tap: NonNullable<ReturnType<typeof parseRequestTap>>): Promise<string | undefined> {
    const open = await this.prisma.telegramRequest.findUnique({ where: { chatId } });
    if (open?.id !== tap.requestId) return REPLIES.requestEnded; // also the second of two quick taps
    if (tap.people === null) {
      await this.prisma.telegramRequest.deleteMany({ where: { id: open.id } });
      return void (await this.reply(chatId, REPLIES.requestCancelled, MENU_KEYBOARD));
    }
    if (open.answers.length !== QUESTIONS.length - 1) return REPLIES.requestEnded;
    await this.tick(q, chatId);
    return void (await this.onAnswer(chatId, open, String(tap.people), q.message.message_id));
  }

  private async onAnswer(chatId: bigint, open: TelegramRequest, answer: string, messageId: number) {
    const answers = [...open.answers, answer.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER)];
    if (answers.length < QUESTIONS.length) {
      return this.askNext(chatId, await this.prisma.telegramRequest.update({ where: { id: open.id }, data: { answers, lastMessageId: BigInt(messageId) } }));
    }
    const sent = await this.sendRequest(chatId, open.id, answers);
    if (!sent) return;
    return this.reply(chatId, sent.stored ? REPLIES.requestSent(answersText(answers), !!sent.who.customerId) : REPLIES.requestNotStored, this.keyboardFor(sent.who));
  }

  /** The request leaves the bot's notes and reaches the agents in one step, so it can be neither lost nor sent twice. */
  private async sendRequest(chatId: bigint, id: string, answers: string[]) {
    const who = await this.known(chatId);
    const text = requestText(answers);
    const stored = await this.prisma.$transaction(async (tx) => {
      if (!(await tx.telegramRequest.deleteMany({ where: { id } })).count || !who) return null;
      if (!who.customerId) return (await this.contacts!.addMessage(chatId, text)).stored;
      await tx.incomingMessage.create({ data: { chatId, customerId: who.customerId, text } });
      return true;
    });
    if (stored === null || !who) return null;
    if (who.customerId) await this.toInbox(who.customerId, text);
    structuredLog(this.log, 'log', 'flight request from the bot', { chat: shortHash(chatId), customerId: who.customerId, answers: answers.length, stored });
    return { who, stored };
  }

  /** Requests nobody finished: staff get what was answered, even when the person never writes again. Runs every minute. */
  async sendForgotten(): Promise<void> {
    const rows = await this.prisma.telegramRequest.findMany({ where: { updatedAt: { lte: new Date(Date.now() - REQUEST_MS) } }, select: { chatId: true }, take: 50 });
    for (const { chatId } of rows) {
      await this.inTurn(String(chatId), async () => {
        const open = await this.prisma.telegramRequest.findUnique({ where: { chatId } }); // answered in the meantime?
        if (open && expired(open)) await this.leaveRequest(chatId);
      }).catch((e) => structuredLog(this.log, 'warn', 'unfinished flight request not sent', { chat: shortHash(chatId), message: (e as Error).message }));
    }
  }

  /** The person went on to something else: what they already answered is sent on, somebody still wants to fly. */
  private async leaveRequest(chatId: bigint) {
    const open = await this.prisma.telegramRequest.findUnique({ where: { chatId } });
    if (!open) return;
    if (open.answers.length) await this.sendRequest(chatId, open.id, open.answers);
    else await this.prisma.telegramRequest.deleteMany({ where: { id: open.id } });
  }

  /** Who a request comes from: a linked customer, or a person staff know only as a contact. Null for anyone else (a staff member's chat). */
  private async requester(from: Record<string, any>, chatId: bigint): Promise<{ customerId: string | null; phone: string | null } | null> {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (!(chat?.isVerified && chat.customerId) && !(await this.saveContact({ from }, chatId))) return null;
    return (await this.known(chatId)) ?? { customerId: null, phone: null };
  }

  /** The same from what is stored already, changing nothing about the person. */
  private async known(chatId: bigint): Promise<{ customerId: string | null; phone: string | null } | null> {
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    if (chat?.isVerified && chat.customerId) {
      const customer = await this.prisma.customer.findUnique({ where: { id: chat.customerId }, select: { phone: true } });
      return { customerId: chat.customerId, phone: customer?.phone ?? null };
    }
    const contact = await this.prisma.telegramContact.findUnique({ where: { chatId }, select: { phone: true } });
    return contact && { customerId: null, phone: contact.phone };
  }

  /** The menu for people it can serve; somebody who has not shared a number yet keeps that button instead. */
  private keyboardFor = (who: { customerId: string | null; phone: string | null }) => (who.customerId || who.phone ? MENU_KEYBOARD : SHARE_PHONE_KEYBOARD);

  /** "Talk to an agent". Always answered; staff are told once, however often it is tapped. */
  private async onAskAgent(m: Record<string, any>, chatId: bigint) {
    const who = await this.requester(m.from, chatId);
    if (!who) return this.reply(chatId, REPLIES.notLinked);
    await this.recordOnce(chatId, who.customerId, AGENT_REQUEST, AGENT_REQUEST, recently());
    const phone = (await this.settings?.get().catch(() => null))?.agencyPhone?.trim();
    return this.reply(chatId, `${REPLIES.agentAsked}${phone ? `\n\nYou can also call us: ${phone}` : ''}`, this.keyboardFor(who));
  }

  /** "Call me back": first the time of day. Staff are told when that is tapped. */
  private async onAskCall(m: Record<string, any>, chatId: bigint) {
    const who = await this.requester(m.from, chatId);
    if (!who) return this.reply(chatId, REPLIES.notLinked);
    if (!who.phone) return this.reply(chatId, REPLIES.callNeedsPhone, SHARE_PHONE_KEYBOARD);
    return this.reply(chatId, REPLIES.callWhen(phoneEnding(who.phone)), CALL_KEYBOARD);
  }

  private async onCallTime(q: Record<string, any>, chatId: bigint, time: NonNullable<ReturnType<typeof parseCallButton>>): Promise<string | undefined> {
    const who = await this.requester(q.from, chatId);
    if (!who) return void (await this.reply(chatId, REPLIES.notLinked));
    if (!who.phone) return void (await this.reply(chatId, REPLIES.callNeedsPhone, SHARE_PHONE_KEYBOARD));
    if (!(await this.recordOnce(chatId, who.customerId, callRequest(time, who.phone), CALL_PREFIX, new Date(Number(q.message.date ?? 0) * 1000)))) return REPLIES.optionRepeated;
    await this.tick(q, chatId);
    return void (await this.reply(chatId, REPLIES.callBooked(time), MENU_KEYBOARD));
  }

  /**
   * A photo, file or voice message. Only Telegram's reference is stored; staff open the file from the message. An album is one
   * update per photo: each is stored, and the person is thanked once.
   */
  private async onFile(m: Record<string, any>, chatId: bigint, file: SentFile) {
    const who = await this.requester(m.from, chatId);
    if (!who) return; // a staff member's own chat
    const { customerId } = who;
    const text = fileText(file, typeof m.caption === 'string' ? m.caption.trim() : '').slice(0, 4000);
    const ref = tooBig(file) ? undefined : file;
    const thanked = !!ref && !!(await this.prisma.telegramFile.findFirst({ where: { incoming: { chatId, receivedAt: { gt: new Date(Date.now() - ALBUM_MS) } } }, select: { id: true } }));

    let stored = true;
    if (customerId) {
      const row = await this.prisma.incomingMessage.create({ data: { chatId, customerId, text, ...(ref ? { file: { create: ref } } : {}) }, select: { file: { select: { id: true } } } });
      try {
        await this.conversations?.handleInboundTelegram(customerId, text, m.message_id, row.file?.id);
      } catch (err: any) {
        this.log.error(`Unified conversation error for a file: ${err.message}`);
      }
    } else stored = (await this.contacts!.addMessage(chatId, text, ref)).stored;
    structuredLog(this.log, 'log', 'incoming file', { chat: shortHash(chatId), customerId, kind: file.kind, stored: stored && !!ref });

    if (!thanked) await this.reply(chatId, !ref ? REPLIES.fileTooBig : stored ? REPLIES.fileReceived : REPLIES.fileNotStored, this.keyboardFor(who));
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
    return this.reply(chatId, REPLIES.phoneSaved, MENU_KEYBOARD);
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
      return this.reply(chatId, REPLIES.customerLinked, MENU_KEYBOARD);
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
      return this.reply(chatId, REPLIES.resumed, MENU_KEYBOARD);
    }
    const saved = !existing?.isVerified && (await this.saveContact(m, chatId));
    const askAgency = async () => (saved ? this.reply(chatId, await this.named(REPLIES.contactWelcome), SHARE_PHONE_KEYBOARD) : this.reply(chatId, await this.named(REPLIES.askAgency)));
    // Customers never log in (SRS section 2): with the portal closed there is nothing to register for and no link to send.
    if (!customerPortalEnabled()) return existing?.isVerified ? this.reply(chatId, REPLIES.stillLinked, MENU_KEYBOARD) : askAgency();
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
        case 'registered': return this.reply(chatId, await this.named(ALREADY_REGISTERED(out.portalUrl)), MENU_KEYBOARD);
        case 'linked-without-portal': return this.reply(chatId, REPLIES.linkedWithoutPortal, MENU_KEYBOARD);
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
    const chat = await this.prisma.telegramChat.findUnique({ where: { chatId } });
    return this.reply(chatId, `${contact}\n\n${REPLIES.help}`, chat?.isVerified && chat.customerId ? MENU_KEYBOARD : undefined);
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
