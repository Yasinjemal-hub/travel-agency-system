import { REPLIES, SHARE_PHONE_KEYBOARD, TelegramUpdateHandler } from './telegram-update.handler';
import { TelegramWebhookGuard } from './telegram-webhook.controller';

const TOKEN43 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO12'; // 43 chars: a customer token
const STAFF_TOKEN = `staff_${TOKEN43}`;

function setup(over: { chat?: any; verify?: jest.Mock; staffVerify?: jest.Mock; onStart?: jest.Mock; linkByPhone?: jest.Mock; knownPhone?: string; conversations?: any; contacts?: any; selfRegistration?: boolean; agency?: { agencyName?: string; agencyPhone?: string } } = {}) {
  const sent: Array<[string, string]> = [];
  const prisma: any = {
    telegramChat: { findUnique: jest.fn().mockResolvedValue(over.chat ?? null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    incomingMessage: { create: jest.fn().mockResolvedValue({}) },
    telegramRequest: { findUnique: jest.fn().mockResolvedValue(null) },
    telegramContact: { findUnique: jest.fn().mockResolvedValue(over.knownPhone ? { phone: over.knownPhone } : null) },
  };
  const chats: any = { verify: over.verify ?? jest.fn().mockResolvedValue({}), linkByPhone: over.linkByPhone ?? jest.fn().mockResolvedValue(null) };
  const staffLinks: any = { verify: over.staffVerify ?? jest.fn().mockResolvedValue({ userId: 'u1' }), forgetChat: jest.fn().mockResolvedValue({ count: 1 }) };
  const telegram: any = { api: { sendMessage: jest.fn(async (chat: string, text: string) => sent.push([chat, text])) } };
  const registration: any = { onStart: over.onStart ?? jest.fn().mockResolvedValue({ kind: 'link', url: 'https://x.test/register/telegram/T', expiresAt: new Date(Date.now() + 30 * 60_000) }) };
  const handler = new TelegramUpdateHandler(prisma, chats, staffLinks, telegram, {} as any, registration, over.conversations, { get: async () => ({ telegramSelfRegistrationEnabled: over.selfRegistration ?? true, ...over.agency }) } as any, over.contacts);
  return { handler, prisma, chats, staffLinks, sent, registration };
}

const msg = (text: string | undefined, over: Record<string, any> = {}) => ({
  update_id: 1,
  message: { message_id: 1, chat: { id: 555, type: 'private' }, from: { id: 777, is_bot: false, username: 'abebe', first_name: 'Abebe' }, text, ...over },
});

describe('TelegramUpdateHandler', () => {
  const portalBefore = process.env.CUSTOMER_PORTAL_ENABLED;
  beforeEach(() => { process.env.CUSTOMER_PORTAL_ENABLED = 'true'; });
  afterAll(() => {
    if (portalBefore === undefined) delete process.env.CUSTOMER_PORTAL_ENABLED;
    else process.env.CUSTOMER_PORTAL_ENABLED = portalBefore;
  });

  describe('/start while the customer portal is closed (SRS section 2)', () => {
    beforeEach(() => { process.env.CUSTOMER_PORTAL_ENABLED = 'false'; });

    it('an unknown chat is sent to the agency even when self-registration was left on', async () => {
      const { handler, sent, registration } = setup({ selfRegistration: true });
      await handler.handle(msg('/start'));
      expect(registration.onStart).not.toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.askAgency]]);
    });

    it('a linked customer is welcomed back without a portal link', async () => {
      const onStart = jest.fn().mockResolvedValue({ kind: 'registered', portalUrl: 'https://x.test/portal/login' });
      const { handler, sent } = setup({ chat: { isVerified: true, customerId: 'cust-1' }, onStart });
      await handler.handle(msg('/start'));
      expect(sent).toEqual([['555', REPLIES.stillLinked]]);
      expect(sent[0][1]).not.toMatch(/portal|http/i);
    });

    it('a staff-issued link still links the chat', async () => {
      const { handler, chats, sent } = setup();
      await handler.handle(msg(`/start ${TOKEN43}`));
      expect(chats.verify).toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.customerLinked]]);
    });
  });

  describe('/start', () => {
    it('without a payload: detects the Telegram identity and sends a personal registration link; nothing is linked', async () => {
      const { handler, chats, staffLinks, sent, registration } = setup();
      await handler.handle(msg('/start', { from: { id: 777, is_bot: false, username: 'abebe', first_name: 'Abebe', last_name: 'K', language_code: 'am' } }));
      expect(registration.onStart).toHaveBeenCalledWith({ telegramUserId: 777n, chatId: 555n, username: 'abebe', firstName: 'Abebe', lastName: 'K', languageCode: 'am' });
      expect(sent).toHaveLength(1);
      expect(sent[0][1]).toContain('https://x.test/register/telegram/T');
      expect(chats.verify).not.toHaveBeenCalled();
      expect(staffLinks.verify).not.toHaveBeenCalled();
    });

    it('TG-02: with self-registration off, an unknown chat gets no link and is sent to the agency', async () => {
      const { handler, sent, registration } = setup({ selfRegistration: false });
      await handler.handle(msg('/start'));
      expect(registration.onStart).not.toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.askAgency]]);
    });

    it('without a payload, already registered: welcomes back with the portal link and issues no token', async () => {
      const { handler, sent } = setup({ onStart: jest.fn().mockResolvedValue({ kind: 'registered', portalUrl: 'https://x.test/portal/login' }) });
      await handler.handle(msg('/start'));
      expect(sent[0][1]).toContain('already registered');
      expect(sent[0][1]).toContain('https://x.test/portal/login');
    });

    it('without a payload, when registration fails: a polite error, no crash', async () => {
      const { handler, sent } = setup({ onStart: jest.fn().mockRejectedValue(new Error('db down')) });
      await handler.handle(msg('/start'));
      expect(sent).toEqual([['555', REPLIES.error]]);
    });

    it('with a customer token: runs the EXISTING customer verification as the bot, with the Telegram identity', async () => {
      const { handler, chats, sent } = setup();
      await handler.handle(msg(`/start ${TOKEN43}`));
      expect(chats.verify).toHaveBeenCalledWith(
        { token: TOKEN43, telegramUserId: '777', chatId: '555', username: 'abebe', firstName: 'Abebe', lastName: undefined },
        { id: null },
      );
      expect(sent).toEqual([['555', REPLIES.customerLinked]]);
    });

    it('with a staff token: links the staff chat instead', async () => {
      const { handler, chats, staffLinks, sent } = setup();
      await handler.handle(msg(`/start ${STAFF_TOKEN}`));
      expect(staffLinks.verify).toHaveBeenCalledWith(STAFF_TOKEN, 555n, 777n);
      expect(chats.verify).not.toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.staffLinked]]);
    });

    it.each([
      ['TOKEN_EXPIRED', REPLIES.expiredLink],
      ['CUSTOMER_ALREADY_LINKED', REPLIES.alreadyLinked],
      ['TELEGRAM_ACCOUNT_ALREADY_LINKED', REPLIES.alreadyLinked],
      ['INVALID_TOKEN', REPLIES.invalidLink],
      ['SOMETHING_UNEXPECTED', REPLIES.invalidLink], // never reveals whether a token existed
    ])('a refused link (%s) gets a friendly, non-revealing reply', async (code, reply) => {
      const verify = jest.fn().mockRejectedValue({ response: { code } });
      const { handler, sent } = setup({ verify });
      await handler.handle(msg(`/start ${TOKEN43}`));
      expect(sent).toEqual([['555', reply]]);
    });

    it('a malformed payload is refused without touching the database', async () => {
      const { handler, chats, staffLinks, sent } = setup();
      await handler.handle(msg('/start <script>alert(1)</script>'));
      await handler.handle(msg('/start short'));
      expect(chats.verify).not.toHaveBeenCalled();
      expect(staffLinks.verify).not.toHaveBeenCalled();
      expect(sent.every(([, t]) => t === REPLIES.invalidLink || t === REPLIES.greeting)).toBe(true);
    });

    it('accepts /start@BotName and extra spaces', async () => {
      const { handler, chats } = setup();
      await handler.handle(msg(`/start@TravelAgencyEtBot ${TOKEN43}  `));
      expect(chats.verify).toHaveBeenCalled();
    });

    it('a failing reply never fails the update (the link itself was handled)', async () => {
      const { handler } = setup();
      (handler as any).telegram.api.sendMessage = jest.fn().mockRejectedValue(new Error('blocked'));
      await expect(handler.handle(msg('/start'))).resolves.toBeUndefined();
    });
  });

  describe('messages from customers', () => {
    const linked = { chat: { isVerified: true, customerId: 'cust-1' } };
    const stored = (prisma: any) =>
      expect(prisma.incomingMessage.create).toHaveBeenCalledWith({ data: { chatId: 555n, customerId: 'cust-1', text: 'Can I change my seat?' } });

    it('a message that starts a new conversation is stored for the agents and acknowledged once', async () => {
      const conversations = { handleInboundTelegram: jest.fn().mockResolvedValue({ isNew: true }) };
      const { handler, prisma, sent } = setup({ ...linked, conversations });
      await handler.handle(msg('Can I change my seat?'));
      expect(conversations.handleInboundTelegram).toHaveBeenCalledWith('cust-1', 'Can I change my seat?', 1);
      stored(prisma);
      expect(sent).toEqual([['555', REPLIES.conversationStarted]]);
    });

    it('a message in an ongoing conversation is stored without an automatic reply (the agent answers in the chat)', async () => {
      const conversations = { handleInboundTelegram: jest.fn().mockResolvedValue({ isNew: false }) };
      const { handler, prisma, sent } = setup({ ...linked, conversations });
      await handler.handle(msg('Can I change my seat?'));
      stored(prisma);
      expect(sent).toEqual([]);
    });

    it('if the conversation cannot be recorded, the message is still stored and the customer still gets a receipt', async () => {
      const conversations = { handleInboundTelegram: jest.fn().mockRejectedValue(new Error('db down')) };
      const { handler, prisma, sent } = setup({ ...linked, conversations });
      await expect(handler.handle(msg('Can I change my seat?'))).resolves.toBeUndefined();
      stored(prisma);
      expect(sent).toEqual([['555', REPLIES.received]]);
    });

    it('without the conversation module the message is stored and acknowledged as before', async () => {
      const { handler, prisma, sent } = setup(linked);
      await handler.handle(msg('Can I change my seat?'));
      stored(prisma);
      expect(sent).toEqual([['555', REPLIES.received]]);
    });

    it('text from an unknown chat is NOT stored; the sender is told how to link', async () => {
      const { handler, prisma, sent } = setup({ chat: null });
      await handler.handle(msg('hello'));
      expect(prisma.incomingMessage.create).not.toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.notLinked]]);
    });

    it('an unverified chat is treated like an unknown one', async () => {
      const { handler, prisma } = setup({ chat: { isVerified: false, customerId: 'cust-1' } });
      await handler.handle(msg('hello'));
      expect(prisma.incomingMessage.create).not.toHaveBeenCalled();
    });

    it('very long text is bounded', async () => {
      const { handler, prisma } = setup({ chat: { isVerified: true, customerId: 'c' } });
      await handler.handle(msg('x'.repeat(10_000)));
      expect(prisma.incomingMessage.create.mock.calls[0][0].data.text).toHaveLength(4000);
    });
  });

  it('one chat is handled in order, a failed update does not hold up the next, and nothing is kept afterwards', async () => {
    const order: string[] = [];
    const conversations = { handleInboundTelegram: jest.fn(async (_c: string, text: string) => { if (text === 'a') await new Promise((r) => setTimeout(r, 30)); order.push(text); return { isNew: false }; }) };
    const { handler, prisma } = setup({ chat: { isVerified: true, customerId: 'c' }, conversations });
    prisma.incomingMessage.create.mockRejectedValueOnce(new Error('db down'));
    const results = await Promise.allSettled(['a', 'b', 'c'].map((t) => handler.handle(msg(t))));
    expect(order).toEqual(['a', 'b', 'c']);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
    expect((handler as any).busy.size).toBe(0);
  });

  describe('updates that are ignored', () => {
    it.each([
      ['group chats', msg('hi', { chat: { id: -100, type: 'group' } })],
      ['messages from bots', msg('hi', { from: { id: 9, is_bot: true } })],
      ['stickers (no text)', msg(undefined, { sticker: {} })],
      ['an update with no message', { update_id: 2 }],
    ])('%s', async (_n, update) => {
      const { handler, prisma, chats, sent } = setup({ chat: { isVerified: true, customerId: 'c' } });
      await handler.handle(update as any);
      expect(prisma.incomingMessage.create).not.toHaveBeenCalled();
      expect(chats.verify).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
    });
  });

  describe('the person blocks the bot', () => {
    const block = (status: string, type = 'private') => ({ update_id: 3, my_chat_member: { chat: { id: 555, type }, new_chat_member: { status } } });

    it.each(['kicked', 'left'])('status "%s": the customer chat and any staff link become unreachable', async (status) => {
      const { handler, prisma, staffLinks } = setup();
      await handler.handle(block(status));
      expect(prisma.telegramChat.updateMany).toHaveBeenCalledWith({ where: { chatId: 555n }, data: { status: 'blocked', isActive: false } });
      expect(staffLinks.forgetChat).toHaveBeenCalledWith(555n);
    });

    it('other membership changes do nothing', async () => {
      const { handler, prisma } = setup();
      await handler.handle(block('restricted'));
      expect(prisma.telegramChat.updateMany).not.toHaveBeenCalled();
    });

    describe('and unblocks it again (TC-TG-015)', () => {
      const linked = { id: 'chat-1', isVerified: true, customerId: 'cust-1', status: 'blocked' };
      const unblock = async (chat: any, lastStaffAction?: string) => {
        const { handler, prisma } = setup({ chat });
        prisma.auditLog = { findFirst: jest.fn().mockResolvedValue(lastStaffAction ? { action: lastStaffAction } : null) };
        await handler.handle(block('member'));
        return prisma.telegramChat.updateMany;
      };

      it.each([undefined, 'TELEGRAM_ACTIVATED'])('the customer is still linked and gets messages again (last staff action: %s)', async (action) => {
        expect(await unblock(linked, action)).toHaveBeenCalledWith({ where: { id: 'chat-1', status: 'blocked' }, data: { status: 'active', isActive: true } });
      });

      it('a chat that staff switched off stays off', async () => expect(await unblock(linked, 'TELEGRAM_DEACTIVATED')).not.toHaveBeenCalled());

      it.each([null, { ...linked, customerId: null }, { ...linked, isVerified: false }, { ...linked, status: 'active' }])('nothing changes for %j', async (chat) => expect(await unblock(chat)).not.toHaveBeenCalled());
    });

    it('group membership changes do nothing', async () => {
      const { handler, prisma } = setup();
      await handler.handle(block('kicked', 'supergroup'));
      expect(prisma.telegramChat.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('TelegramWebhookGuard (secret verification)', () => {
  const guard = (telegram: Record<string, unknown>) => new TelegramWebhookGuard({ telegram } as any);
  const ctx = (headers: Record<string, string>) => ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as any;
  const SECRET = 'a-very-long-webhook-secret-123';

  it('accepts the exact secret in webhook mode', () => {
    expect(guard({ mode: 'webhook', webhookSecret: SECRET }).canActivate(ctx({ 'x-telegram-bot-api-secret-token': SECRET }))).toBe(true);
  });

  it.each([
    ['a wrong secret', { mode: 'webhook', webhookSecret: SECRET }, { 'x-telegram-bot-api-secret-token': 'nope' }],
    ['a secret of the same length but different', { mode: 'webhook', webhookSecret: SECRET }, { 'x-telegram-bot-api-secret-token': 'b'.repeat(SECRET.length) }],
    ['no header', { mode: 'webhook', webhookSecret: SECRET }, {}],
    ['polling mode (the webhook is not in use)', { mode: 'polling', webhookSecret: SECRET }, { 'x-telegram-bot-api-secret-token': SECRET }],
    ['off mode', { mode: 'off', webhookSecret: SECRET }, { 'x-telegram-bot-api-secret-token': SECRET }],
    ['no secret configured (fails closed, even for an empty header)', { mode: 'webhook' }, { 'x-telegram-bot-api-secret-token': '' }],
  ])('refuses %s', (_n, cfg, headers) => {
    expect(() => guard(cfg).canActivate(ctx(headers as any))).toThrow(/Access denied/);
  });
});

describe('bot commands /help and /stop (TG)', () => {
  it('/help explains the commands', async () => {
    const { handler, sent } = setup();
    await handler.handle(msg('/help'));
    expect(sent[0][1]).toContain('/stop');
    expect(sent[0][1]).toContain('/start');
  });

  it('TC-TG-017: /help gives the agency contact details from Settings (SRS 5.3)', async () => {
    const { handler, sent } = setup({ agency: { agencyName: 'Blue Nile Travel', agencyPhone: '+251 11 555 0000' } });
    await handler.handle(msg('/help'));
    expect(sent[0][1]).toContain('Blue Nile Travel');
    expect(sent[0][1]).toContain('Phone: +251 11 555 0000');
  });

  it('/help still answers when no phone is set or the settings cannot be read', async () => {
    const { handler, sent } = setup();
    await handler.handle(msg('/help'));
    expect(sent[0][1]).not.toContain('Phone:');
    (handler as any).settings = { get: async () => { throw new Error('db down'); } };
    await handler.handle(msg('/help'));
    expect(sent[1][1]).toContain('/stop');
  });

  it('/stop opts the chat out of broadcasts only (TG-07) and confirms', async () => {
    const { handler, prisma, sent } = setup();
    await handler.handle(msg('/stop'));
    expect(prisma.telegramChat.updateMany).toHaveBeenCalledWith({ where: { chatId: 555n, isVerified: true }, data: { broadcastOptOut: true } });
    expect(sent).toEqual([['555', REPLIES.stopped]]);
  });

  it('bare /start on an opted-out verified chat switches updates back on (no registration link)', async () => {
    const { handler, prisma, sent, registration } = setup({ chat: { chatId: 555n, isVerified: true, status: 'active', broadcastOptOut: true } });
    await handler.handle(msg('/start'));
    expect(prisma.telegramChat.updateMany).toHaveBeenCalledWith({ where: { chatId: 555n }, data: { broadcastOptOut: false } });
    expect(registration.onStart).not.toHaveBeenCalled();
    expect(sent[0][1]).toMatch(/switched on again/);
  });
});

describe('people who are not linked yet (CR-002)', () => {
  const portalBefore = process.env.CUSTOMER_PORTAL_ENABLED;
  beforeEach(() => { process.env.CUSTOMER_PORTAL_ENABLED = 'false'; });
  afterAll(() => {
    if (portalBefore === undefined) delete process.env.CUSTOMER_PORTAL_ENABLED;
    else process.env.CUSTOMER_PORTAL_ENABLED = portalBefore;
  });
  const contacts = (saved = true, first = true) => ({ save: jest.fn().mockResolvedValue(saved), addMessage: jest.fn().mockResolvedValue({ stored: true, first }), setPhone: jest.fn().mockResolvedValue(undefined) });
  const card = (over: Record<string, unknown> = {}) => msg(undefined, { contact: { phone_number: '251911223344', user_id: 777, ...over } });
  const keyboardOf = (handler: any) => handler.telegram.api.sendMessage.mock.calls[0][3];

  it('/start saves the person and asks for the phone number', async () => {
    const c = contacts();
    const { handler, sent } = setup({ contacts: c });
    await handler.handle(msg('/start'));
    expect(c.save).toHaveBeenCalledWith({ telegramUserId: 777n, chatId: 555n, username: 'abebe', firstName: 'Abebe', lastName: undefined });
    expect(sent).toEqual([['555', REPLIES.contactWelcome]]);
    expect(keyboardOf(handler)).toBe(SHARE_PHONE_KEYBOARD);
  });

  it('/start with self-registration on saves the person and still sends the registration link', async () => {
    process.env.CUSTOMER_PORTAL_ENABLED = 'true';
    const c = contacts();
    const { handler, sent } = setup({ contacts: c });
    await handler.handle(msg('/start'));
    expect(c.save).toHaveBeenCalled();
    expect(sent[0][1]).toContain('/register/telegram/T');
  });

  it('a linked customer is not saved as a contact', async () => {
    const c = contacts();
    const { handler } = setup({ contacts: c, chat: { isVerified: true, customerId: 'cust-1' } });
    await handler.handle(msg('/start'));
    await handler.handle(msg('hello'));
    await handler.handle(card());
    expect(c.save).not.toHaveBeenCalled();
    expect(c.addMessage).not.toHaveBeenCalled();
    expect(c.setPhone).not.toHaveBeenCalled();
  });

  it('a message is stored, and answered only the first time', async () => {
    const one = setup({ contacts: contacts(true, true) });
    await one.handler.handle(msg('I want to fly to Dubai'));
    expect(one.sent).toEqual([['555', REPLIES.contactReceived]]);
    const c = contacts(true, false);
    const two = setup({ contacts: c });
    await two.handler.handle(msg('Next week'));
    expect(c.addMessage).toHaveBeenCalledWith(555n, 'Next week');
    expect(two.sent).toEqual([]);
  });

  it('keeps the sender\'s own phone number, and nobody else\'s', async () => {
    const c = contacts();
    const own = setup({ contacts: c });
    await own.handler.handle(card());
    expect(c.setPhone).toHaveBeenCalledWith(777n, '+251911223344');
    expect(own.sent).toEqual([['555', REPLIES.phoneSaved]]);
    for (const bad of [{ user_id: 888 }, { user_id: undefined }, { phone_number: '12' }]) {
      const other = contacts();
      const { handler, sent } = setup({ contacts: other });
      await handler.handle(card(bad));
      expect(other.setPhone).not.toHaveBeenCalled();
      expect(sent).toEqual([['555', REPLIES.phoneNotYours]]);
    }
  });

  it('a shared number links the chat, and what was written before reaches the agents', async () => {
    const linkByPhone = jest.fn().mockResolvedValue({ customerId: 'cust-1', created: true, messages: [{ text: 'To Dubai', fileId: null }, { text: '[Photo]', fileId: 'f1' }] });
    const conversations = { handleInboundTelegram: jest.fn().mockResolvedValue({ isNew: false }) };
    const { handler, sent } = setup({ contacts: contacts(), linkByPhone, conversations });
    await handler.handle(card());
    expect(linkByPhone).toHaveBeenCalledWith({ telegramUserId: 777n, chatId: 555n, username: 'abebe', firstName: 'Abebe', lastName: undefined }, '+251911223344');
    expect(conversations.handleInboundTelegram.mock.calls).toEqual([['cust-1', 'To Dubai', undefined, undefined], ['cust-1', '[Photo]', undefined, 'f1']]);
    expect(sent).toEqual([['555', REPLIES.contactLinked]]);
  });

  it('a number that is not the sender\'s own links nothing', async () => {
    const { handler, chats } = setup({ contacts: contacts() });
    await handler.handle(card({ user_id: 888 }));
    expect(chats.linkByPhone).not.toHaveBeenCalled();
  });

  it('/start links at once when the number is known already; a failure leaves the person a contact', async () => {
    process.env.CUSTOMER_PORTAL_ENABLED = 'false';
    const ok = setup({ contacts: contacts(), knownPhone: '+251911223344', linkByPhone: jest.fn().mockResolvedValue({ customerId: 'cust-1', created: false, messages: [] }) });
    await ok.handler.handle(msg('/start'));
    expect(ok.sent).toEqual([['555', REPLIES.contactLinked]]);
    const failed = setup({ contacts: contacts(), knownPhone: '+251911223344', linkByPhone: jest.fn().mockRejectedValue(new Error('db down')) });
    await failed.handler.handle(msg('/start'));
    expect(failed.sent).toEqual([['555', REPLIES.contactWelcome]]);
  });

  it('a staff member\'s own chat is not a contact', async () => {
    const c = contacts(false);
    const { handler, sent } = setup({ contacts: c });
    await handler.handle(msg('/start'));
    await handler.handle(msg('hello'));
    await handler.handle(card());
    expect(c.addMessage).not.toHaveBeenCalled();
    expect(c.setPhone).not.toHaveBeenCalled();
    expect(sent).toEqual([['555', REPLIES.askAgency], ['555', REPLIES.notLinked]]);
  });
});
