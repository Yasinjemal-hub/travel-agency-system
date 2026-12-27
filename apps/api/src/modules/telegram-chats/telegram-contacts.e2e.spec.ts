import { PrismaClient, UserRole } from '@prisma/client';
import { TelegramChatsService } from './telegram-chats.service';
import { contactPhone, MAX_CONTACT_MESSAGES_PER_DAY, TelegramContactsService } from './telegram-contacts.service';

describe('contactPhone', () => {
  it.each([
    ['251911223344', '+251911223344'],
    ['+251 911 223 344', '+251911223344'],
    ['971501234567', '+971501234567'],
    ['12', null],
    [undefined, null],
  ])('%s -> %s', (raw, phone) => expect(contactPhone(raw)).toBe(phone));
});

/** Against a REAL, disposable PostgreSQL (BENCH_DATABASE_URL with "bench" or "tmp" in its name). */
const url = process.env.BENCH_DATABASE_URL;
const d = url && /bench|tmp/i.test(url) ? describe : describe.skip;

d('Telegram contacts (real PostgreSQL, CR-002)', () => {
  const prisma = new PrismaClient();
  const contacts = new TelegramContactsService(prisma as any);
  const chats = new TelegramChatsService(prisma as any);
  const base = 6_000_000_000 + Math.floor(Math.random() * 1e8) * 10;
  const id = (n: number) => BigInt(base + n);
  const person = (n: number) => ({ telegramUserId: id(n), chatId: id(n), username: `tgc${base + n}`, firstName: 'Selam', lastName: `T${base + n}` });
  const find = async (n: number, role: UserRole = UserRole.ADMIN) => (await contacts.list({ page: 1, pageSize: 25, q: `tgc${base + n}` }, role)).data;
  const phone = `+2519${String(base).slice(-8)}`;
  let customerId: string;

  beforeAll(async () => {
    customerId = (await prisma.customer.create({ data: { fullName: 'Selam Contact', phone } })).id;
  });
  afterAll(async () => {
    const ids = [1, 2, 3, 4].map(id);
    await prisma.incomingMessage.deleteMany({ where: { chatId: { in: ids } } });
    await prisma.telegramChat.deleteMany({ where: { customerId } });
    await prisma.telegramContact.deleteMany({ where: { chatId: { in: ids } } });
    await prisma.customer.delete({ where: { id: customerId } });
    await prisma.$disconnect();
  });

  it('saves a person once, however often and however fast they press Start, with one event', async () => {
    await Promise.all([contacts.save(person(1)), contacts.save(person(1)), contacts.save(person(1))]);
    await contacts.save({ ...person(1), firstName: 'Selamawit' });
    const [c, ...rest] = await find(1);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ firstName: 'Selamawit', phone: null, customer: null, messages: [] });
    expect(await prisma.domainEvent.count({ where: { aggregateId: c.id } })).toBe(1);
  });

  it('shows the full Telegram id to administrators only', async () => {
    expect((await find(1))[0].telegramUserId).toBe(id(1).toString());
    expect((await find(1, UserRole.SALES_AGENT))[0].telegramUserId).toMatch(/^••••\d{4}$/);
  });

  it('stops storing messages at the daily limit', async () => {
    await contacts.save(person(2));
    await prisma.incomingMessage.createMany({ data: Array.from({ length: MAX_CONTACT_MESSAGES_PER_DAY - 1 }, () => ({ chatId: id(2), text: 'x' })) });
    expect(await contacts.addMessage(id(2), 'last')).toEqual({ stored: true, first: false });
    expect(await contacts.addMessage(id(2), 'too many')).toEqual({ stored: false, first: false });
  });

  it('a known phone number shows the customer but links nothing; the personal link does, and takes the messages along', async () => {
    await contacts.save(person(3));
    expect(await contacts.addMessage(id(3), 'I want to fly to Dubai')).toEqual({ stored: true, first: true });
    await contacts.setPhone(id(3), phone);
    expect((await find(3))[0]).toMatchObject({ phone, customer: { id: customerId, fullName: 'Selam Contact' }, messages: [{ text: 'I want to fly to Dubai' }] });
    expect((await contacts.list({ page: 1, pageSize: 25, q: phone.replace('+251', '0') }, UserRole.ADMIN)).total).toBe(1);
    expect(await prisma.telegramChat.count({ where: { customerId } })).toBe(0);

    const { token } = await chats.link(customerId, { id: null });
    await chats.verify({ token, telegramUserId: String(id(3)), chatId: String(id(3)) } as any, { id: null });
    expect(await find(3)).toEqual([]);
    expect(await prisma.incomingMessage.count({ where: { customerId, text: 'I want to fly to Dubai' } })).toBe(1);
  });

  it('a staff member\'s linked chat is not saved', async () => {
    const user = await prisma.user.create({ data: { name: 'Staff', email: `tgc${base}@test.local`, passwordHash: 'x', role: UserRole.SALES_AGENT } });
    await prisma.staffTelegramLink.create({ data: { userId: user.id, chatId: id(4), telegramUserId: id(4), linkedAt: new Date() } });
    expect(await contacts.save(person(4))).toBe(false);
    expect(await find(4)).toEqual([]);
    await prisma.user.delete({ where: { id: user.id } });
  });
});
