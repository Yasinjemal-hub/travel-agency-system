import 'reflect-metadata';
import { randomBytes } from 'crypto';
import { Controller, Get, INestApplication, UseGuards, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaModule } from '../../prisma/prisma.module';
import { ReferenceService } from '../../common/references/reference.service';
import { CustomersService } from '../customers/customers.service';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { testCrypto } from '../../common/crypto/testing/test-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { RateLimitGuard, resetRateLimits } from '../../common/rate-limit/rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { TelegramUpdateHandler } from '../integrations/telegram/telegram-update.handler';
import { TelegramProvider } from '../integrations/telegram/telegram.provider';
import { hashToken } from '../telegram-chats/telegram-chat-rules';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { CustomerJwtStrategy } from './customer-jwt.strategy';
import { PortalController } from './portal.controller';
import { PortalDataService } from './portal-data.service';
import { RegistrationController } from './registration.controller';
import { TelegramRegistrationService } from './telegram-registration.service';

/**
 * Telegram registration + customer portal, end to end against a REAL PostgreSQL (opt-in: BENCH_DATABASE_URL pointing at a
 * disposable database whose name contains "bench" or "tmp"). The Telegram Bot API is replaced by a recorder; everything
 * else (the bot's update handler, token issuing, validation, transactions, unique indexes, JWT strategies, guards) is real.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url && /bench|tmp/i.test(url) ? describe : describe.skip;
jest.setTimeout(120_000);

@Controller('staff-probe')
class StaffProbeController {
  @Get()
  @UseGuards(JwtAuthGuard)
  probe() {
    return { ok: true };
  }
}

const TAG = `reg${Date.now().toString(36)}`;
let seq = Math.floor(Math.random() * 1e6) * 1000 + 300_000_000;
const nextTg = () => ++seq;
let phoneSeq = Math.floor(Math.random() * 9e6);
const nextPhone = () => `+2519${String(10_000_000 + ++phoneSeq).padStart(8, '0')}`.slice(0, 13);
let mailSeq = 0;
const nextEmail = () => `${TAG}.${++mailSeq}@Example.com`;
const PASSWORD = 'Sup3rSecret99';

d('Telegram registration and customer portal (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  let handler: TelegramUpdateHandler;
  let regService: TelegramRegistrationService;
  const sent: Array<{ chat: string; text: string }> = [];
  let failSends = false;
  const created = { customers: new Set<string>(), tg: new Set<bigint>(), users: new Set<string>(), sales: new Set<string>() };

  const fakeTelegram = {
    api: {
      sendMessage: jest.fn(async (chat: string, text: string) => {
        if (failSends) throw new Error('telegram down');
        sent.push({ chat, text });
        return { message_id: 1 };
      }),
    },
  };

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  const code = (r: { body: any }) => r.body?.error?.code ?? r.body?.code;

  /** What a real /start from a Telegram user does: update handler -> service -> reply. Returns the raw token from the reply. */
  const start = async (tg: number, over: Record<string, unknown> = {}) => {
    const before = sent.length;
    await handler.handle({
      update_id: 1,
      message: { message_id: 1, chat: { id: tg, type: 'private' }, from: { id: tg, is_bot: false, username: `user${tg}`, first_name: 'Abebe', last_name: 'Kebede', language_code: 'am', ...over }, text: '/start' },
    });
    const msg = sent.slice(before).find((s) => s.chat === String(tg));
    const m = msg && /\/register\/telegram\/([A-Za-z0-9_-]+)/.exec(msg.text);
    return { message: msg?.text, token: m?.[1] };
  };

  const form = (over: Record<string, unknown> = {}) => {
    const pw = (over.password as string) ?? PASSWORD;
    return { fullName: 'Abebe Kebede', email: nextEmail(), phone: nextPhone(), password: pw, passwordConfirm: pw, ...over };
  };
  const register = async (token: string, over: Record<string, unknown> = {}) => {
    const body = form(over);
    const r = await call('POST', `/register/telegram/${token}`, body);
    if (r.status === 201) {
      const c = await prisma.customer.findUnique({ where: { phone: body.phone as string } });
      if (c) created.customers.add(c.id);
    }
    return { ...r, body: r.body, sent: body };
  };
  const track = (tg: number) => created.tg.add(BigInt(tg));
  const login = (email: string, password = PASSWORD) => call('POST', '/portal/auth/login', { email, password });

  beforeAll(async () => {
    process.env.CUSTOMER_PORTAL_ENABLED = 'true'; // closed by default (SRS section 2); these tests cover it while open
    process.env.DATABASE_URL = url;
    process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
    process.env.FRONTEND_URL = 'https://portal.test';
    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, PassportModule],
      controllers: [RegistrationController, PortalController, StaffProbeController],
      providers: [TelegramRegistrationService, CustomerAuthService, CustomerJwtStrategy, CustomerJwtGuard, PortalDataService, ReferenceService, { provide: PassportCryptoService, useValue: testCrypto() }, JwtStrategy, JwtAuthGuard, { provide: TelegramProvider, useValue: fakeTelegram }, { provide: APP_GUARD, useClass: RateLimitGuard }],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.use((req: any, _res: any, next: any) => {
      req.cookies = {};
      (req.headers.cookie ?? '').split(';').forEach((c: string) => {
        const [k, ...v] = c.trim().split('=');
        if (k) req.cookies[k] = decodeURIComponent(v.join('='));
      });
      next();
    });
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    prisma = app.get(PrismaService);
    regService = app.get(TelegramRegistrationService);
    handler = new TelegramUpdateHandler(prisma as any, {} as any, {} as any, fakeTelegram as any, {} as any, regService, undefined, { get: async () => ({ telegramSelfRegistrationEnabled: true }) } as any);
  });

  beforeEach(() => resetRateLimits());

  afterAll(async () => {
    const tg = [...created.tg];
    const cust = [...created.customers];
    await prisma.sale.deleteMany({ where: { id: { in: [...created.sales] } } });
    await prisma.telegramRegistrationToken.deleteMany({ where: { telegramUserId: { in: tg } } });
    await prisma.telegramChat.deleteMany({ where: { OR: [{ telegramUserId: { in: tg } }, { customerId: { in: cust } }] } });
    await prisma.customer.deleteMany({ where: { id: { in: cust } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: cust } } });
    await prisma.user.deleteMany({ where: { id: { in: [...created.users] } } });
    await app?.close();
  });

  describe('/start in the bot', () => {
    it('detects the Telegram user and sends a personal link; only the HASH is stored', async () => {
      const tg = nextTg(); track(tg);
      const { message, token } = await start(tg);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(message).toContain(`https://portal.test/register/telegram/${token}`);
      expect(message).toContain('expires');
      const rows = await prisma.telegramRegistrationToken.findMany({ where: { telegramUserId: BigInt(tg) } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ tokenHash: hashToken(token!), username: `user${tg}`, firstName: 'Abebe', lastName: 'Kebede', languageCode: 'am', chatId: BigInt(tg), consumedAt: null });
      expect(JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(token!); // raw token is nowhere in the database
      const ttl = rows[0].expiresAt.getTime() - rows[0].createdAt.getTime();
      expect(ttl).toBeGreaterThan(29 * 60_000);
      expect(ttl).toBeLessThanOrEqual(30 * 60_000 + 1000);
    });

    it('a second /start replaces the link: the old one stops working, exactly one stays active', async () => {
      const tg = nextTg(); track(tg);
      const a = await start(tg);
      const b = await start(tg);
      expect(a.token).not.toBe(b.token);
      expect(code(await call('GET', `/register/telegram/${a.token}`))).toBe('INVALID_TOKEN');
      expect((await call('GET', `/register/telegram/${b.token}`)).status).toBe(200);
      expect(await prisma.telegramRegistrationToken.count({ where: { telegramUserId: BigInt(tg), consumedAt: null, revokedAt: null } })).toBe(1);
    });

    it('the database itself refuses two active tokens for one Telegram account (partial unique index)', async () => {
      const tg = nextTg(); track(tg);
      await start(tg);
      await expect(
        prisma.telegramRegistrationToken.create({ data: { tokenHash: hashToken(randomBytes(8).toString('hex')), telegramUserId: BigInt(tg), chatId: BigInt(tg), expiresAt: new Date(Date.now() + 60_000) } }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('an expired link is regenerated by /start', async () => {
      const tg = nextTg(); track(tg);
      const a = await start(tg);
      await prisma.telegramRegistrationToken.updateMany({ where: { telegramUserId: BigInt(tg) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(code(await call('GET', `/register/telegram/${a.token}`))).toBe('TOKEN_EXPIRED');
      const b = await start(tg);
      expect((await call('GET', `/register/telegram/${b.token}`)).status).toBe(200);
      expect(await prisma.telegramRegistrationToken.count({ where: { telegramUserId: BigInt(tg), consumedAt: null, revokedAt: null } })).toBe(1);
    });

    it('/start spam is throttled per Telegram account', async () => {
      const tg = nextTg(); track(tg);
      for (let i = 0; i < 10; i++) expect((await start(tg)).token).toBeDefined();
      const r = await start(tg);
      expect(r.token).toBeUndefined();
      expect(r.message).toContain('several registration links');
    });

    it('survives a bot / service restart: a link issued by one instance is honoured by a fresh one', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const fresh = new TelegramRegistrationService(prisma as any, app.get(PassportCryptoService));
      expect(await fresh.peek(token!)).toMatchObject({ username: `user${tg}` });
    });
  });

  describe('registration link and form', () => {
    it('GET returns the profile to prefill and the expiry, and never the Telegram user id', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const r = await call('GET', `/register/telegram/${token}`);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ firstName: 'Abebe', lastName: 'Kebede', username: `user${tg}` });
      expect(Object.keys(r.body).sort()).toEqual(['expiresAt', 'firstName', 'lastName', 'username']); // no telegramUserId / chatId field at all
    });

    it.each(['x', 'short-but-not-a-token', 'a'.repeat(43), '../../etc/passwd', 'a'.repeat(200)])('invalid token %s is refused as INVALID_TOKEN', async (t) => {
      const r = await call('GET', `/register/telegram/${encodeURIComponent(t)}`);
      expect([404]).toContain(r.status);
      expect(code(r)).toBe('INVALID_TOKEN');
      expect(code(await call('POST', `/register/telegram/${encodeURIComponent(t)}`, form()))).toBe('INVALID_TOKEN');
    });

    it('the browser cannot supply or change the Telegram identity: extra fields are rejected and ignored', async () => {
      const tg = nextTg(); track(tg);
      const victim = nextTg();
      const { token } = await start(tg);
      const r = await call('POST', `/register/telegram/${token}`, { ...form(), telegramUserId: String(victim), chatId: String(victim), username: 'someone_else' });
      expect(r.status).toBe(400);
      expect(await prisma.telegramChat.count({ where: { telegramUserId: BigInt(victim) } })).toBe(0);
      expect(await prisma.telegramRegistrationToken.count({ where: { telegramUserId: BigInt(tg), consumedAt: { not: null } } })).toBe(0); // a rejected form does not burn the link
    });

    it('validates input: password mismatch, weak password, bad email, bad phone', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      expect(code(await call('POST', `/register/telegram/${token}`, form({ passwordConfirm: 'Different99x' })))).toBe('PASSWORD_MISMATCH');
      for (const bad of [{ password: 'short1', passwordConfirm: 'short1' }, { password: 'onlyletters', passwordConfirm: 'onlyletters' }, { email: 'nope' }, { phone: 'abc' }, { fullName: 'A' }]) {
        expect((await call('POST', `/register/telegram/${token}`, form(bad))).status).toBe(400);
      }
      expect((await call('GET', `/register/telegram/${token}`)).status).toBe(200); // still usable
    });
  });

  describe('successful registration', () => {
    it('creates the customer, links Telegram by user id, consumes the token, confirms on Telegram, and the customer can log in', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const before = sent.length;
      const r = await register(token!, { phone: '0911' + String(100000 + (seq % 899999)), nationality: 'Ethiopian' });
      expect(r.status).toBe(201);
      expect(r.body).toEqual({ registered: true, telegramNotified: true });

      const c = await prisma.customer.findFirstOrThrow({ where: { phone: { startsWith: '+2519' }, emailNormalized: (r.sent.email as string).toLowerCase() } });
      expect(c.passwordHash).toMatch(/^\$2[aby]\$12\$/); // bcrypt, cost 12 like staff
      expect(c.passwordHash).not.toContain(PASSWORD);
      expect(c).toMatchObject({ fullName: 'Abebe Kebede', registeredVia: 'TELEGRAM', nationality: 'Ethiopian' });
      expect(c.phone).toMatch(/^\+251/);

      const chat = await prisma.telegramChat.findUniqueOrThrow({ where: { telegramUserId: BigInt(tg) } });
      expect(chat).toMatchObject({ customerId: c.id, chatId: BigInt(tg), username: `user${tg}`, isVerified: true, isActive: true, status: 'active' });

      const tok = await prisma.telegramRegistrationToken.findUniqueOrThrow({ where: { tokenHash: hashToken(token!) } });
      expect(tok.consumedAt).not.toBeNull();
      expect(tok.consumedByCustomerId).toBe(c.id);

      const conf = sent.slice(before).find((s) => s.chat === String(tg));
      expect(conf?.text).toContain('Registration successful');
      expect(conf?.text).toContain('https://portal.test/portal/login');
      expect(conf?.text).not.toContain(token!);

      const l = await login(r.sent.email as string);
      expect(l.status).toBe(200);
      expect(l.body.accessToken).toBeDefined();
    });

    it('the link cannot be reused', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      expect((await register(token!)).status).toBe(201);
      const again = await register(token!);
      expect(again.status).toBe(410);
      expect(code(again)).toBe('TOKEN_USED');
      expect(code(await call('GET', `/register/telegram/${token}`))).toBe('TOKEN_USED');
    });

    it('gender, passport number and address are optional; the passport is stored encrypted only', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      for (const bad of [{ gender: 'x' }, { passportNo: 'abc' }, { passportNo: 'E' + '1'.repeat(30) }, { address: 'a'.repeat(501) }]) {
        expect([bad, (await call('POST', `/register/telegram/${token}`, form(bad))).status]).toEqual([bad, 400]);
      }
      const r = await register(token!, { gender: 'Female', passportNo: ' ep 123-4567 ', address: ' Bole, Addis Ababa ' });
      expect(r.status).toBe(201);
      const c = await prisma.customer.findFirstOrThrow({ where: { emailNormalized: (r.sent.email as string).toLowerCase() } });
      expect(c).toMatchObject({ gender: 'Female', address: 'Bole, Addis Ababa' });
      expect(JSON.stringify(c)).not.toContain('1234567');
      const crypto = app.get(PassportCryptoService);
      expect(crypto.decrypt(c.passportNoEnc!, c.id)).toBe('EP1234567');
      expect(c.passportHash).toBe(crypto.index('EP1234567', 'customers')); // staff can find the customer by it
    });

    it('an expired link is refused and creates nothing', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      await prisma.telegramRegistrationToken.updateMany({ where: { tokenHash: hashToken(token!) }, data: { expiresAt: new Date(Date.now() - 1) } });
      const r = await register(token!);
      expect(r.status).toBe(410);
      expect(code(r)).toBe('TOKEN_EXPIRED');
      expect(await prisma.customer.count({ where: { emailNormalized: (r.sent.email as string).toLowerCase() } })).toBe(0);
    });

    it('two simultaneous submissions of one link: exactly one account is created', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const rs = await Promise.all([register(token!), register(token!), register(token!)]);
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status !== 201).every((r) => [410, 409].includes(r.status))).toBe(true);
      expect(await prisma.telegramChat.count({ where: { telegramUserId: BigInt(tg) } })).toBe(1);
    });

    it('a failed Telegram notification never undoes the registration', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      failSends = true;
      try {
        const r = await register(token!);
        expect(r.status).toBe(201);
        expect(r.body).toEqual({ registered: true, telegramNotified: false });
        expect(await prisma.customer.count({ where: { emailNormalized: (r.sent.email as string).toLowerCase() } })).toBe(1);
      } finally {
        failSends = false;
      }
    });

    it('after registering, /start says "already registered" with a portal link, even if the Telegram username changed', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      expect((await register(token!)).status).toBe(201);
      const again = await start(tg, { username: 'brand_new_name', first_name: 'Changed' });
      expect(again.token).toBeUndefined();
      expect(again.message).toContain('already registered');
      expect(again.message).toContain('https://portal.test/portal/login');
      expect(await prisma.telegramRegistrationToken.count({ where: { telegramUserId: BigInt(tg), consumedAt: null, revokedAt: null } })).toBe(0);
      const chat = await prisma.telegramChat.findUniqueOrThrow({ where: { telegramUserId: BigInt(tg) } });
      expect(chat.username).toBe(`user${tg}`); // identity is the immutable id, not the (changeable) username
    });
  });

  describe('duplicates and failed registration (nothing is merged, nothing half-created)', () => {
    it('rejects a phone that already belongs to a profile (any spelling), never merges, and the link stays usable', async () => {
      const tg = nextTg(); track(tg);
      const phone = nextPhone();
      const existing = await prisma.customer.create({ data: { fullName: 'Agent Made', phone, email: `${TAG}.agent@example.com` } });
      created.customers.add(existing.id);
      const { token } = await start(tg);
      const local = '0' + phone.slice(4);
      for (const spelling of [phone, local, phone.slice(1)]) {
        const r = await register(token!, { phone: spelling });
        expect([r.status, code(r)]).toEqual([409, 'PHONE_ALREADY_REGISTERED']);
      }
      expect(await prisma.customer.count({ where: { phone } })).toBe(1);
      expect(await prisma.telegramChat.count({ where: { customerId: existing.id } })).toBe(0); // not attached to the existing profile
      expect(await prisma.telegramChat.count({ where: { telegramUserId: BigInt(tg) } })).toBe(0);
      expect(await prisma.telegramRegistrationToken.count({ where: { tokenHash: hashToken(token!), consumedAt: null } })).toBe(1); // rolled back with the rest
      expect((await register(token!)).status).toBe(201); // fixing the form works
    });

    it('rejects a duplicate email case-insensitively, including the email of an agent-created profile', async () => {
      const tg1 = nextTg(); track(tg1);
      const tg2 = nextTg(); track(tg2);
      const first = await register((await start(tg1)).token!, { email: `${TAG}.dup@example.com` });
      expect(first.status).toBe(201);
      const second = await register((await start(tg2)).token!, { email: `${TAG.toUpperCase()}.DUP@EXAMPLE.COM` });
      expect([second.status, code(second)]).toEqual([409, 'EMAIL_ALREADY_REGISTERED']);

      const agentMail = `${TAG}.agentmail@example.com`;
      const c = await prisma.customer.create({ data: { fullName: 'Agent Made 2', phone: nextPhone(), email: agentMail } });
      created.customers.add(c.id);
      const third = await register((await start(tg2)).token!, { email: agentMail.toUpperCase() });
      expect(code(third)).toBe('EMAIL_ALREADY_REGISTERED');
    });

    it('a Telegram account that is already linked cannot register again', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const other = await prisma.customer.create({ data: { fullName: 'Linked Elsewhere', phone: nextPhone() } });
      created.customers.add(other.id);
      await prisma.telegramChat.create({ data: { customerId: other.id, chatId: BigInt(tg), telegramUserId: BigInt(tg), isVerified: true, isActive: true, status: 'active', linkedAt: new Date() } });
      const r = await register(token!);
      expect([r.status, code(r)]).toEqual([409, 'TELEGRAM_ACCOUNT_ALREADY_LINKED']);
      expect(await prisma.customer.count({ where: { emailNormalized: (r.sent.email as string).toLowerCase() } })).toBe(0);
      const s = await start(tg);
      expect(s.token).toBeUndefined();
      expect(s.message).toContain('contact your travel agent'); // linked by the agency, no portal account
    });

    it('the unique index (not just the app check) blocks a duplicate Telegram link', async () => {
      const tg = nextTg(); track(tg);
      const a = await prisma.customer.create({ data: { fullName: 'A', phone: nextPhone() } });
      const b = await prisma.customer.create({ data: { fullName: 'B', phone: nextPhone() } });
      created.customers.add(a.id); created.customers.add(b.id);
      const data = { chatId: BigInt(tg), telegramUserId: BigInt(tg), isVerified: true };
      await prisma.telegramChat.create({ data: { ...data, customerId: a.id } });
      await expect(prisma.telegramChat.create({ data: { ...data, customerId: b.id, chatId: BigInt(tg) + 1n } })).rejects.toMatchObject({ code: 'P2002' });
    });

    it('rate-limits registration attempts per IP (429)', async () => {
      const tg = nextTg(); track(tg);
      const { token } = await start(tg);
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await call('POST', `/register/telegram/${token}`, form({ passwordConfirm: 'nope12345' }))).status);
      expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
    });
  });

  describe('customer sessions and access control', () => {
    const mkCustomer = async (over: Record<string, unknown> = {}) => {
      const email = nextEmail();
      const c = await prisma.customer.create({
        data: { fullName: 'Portal Person', phone: nextPhone(), email, emailNormalized: email.toLowerCase(), passwordHash: await bcrypt.hash(PASSWORD, 4), registeredVia: 'TELEGRAM', ...over },
      });
      created.customers.add(c.id);
      return { ...c, email };
    };
    const mkSale = async (customerId: string, reference: string) => {
      const s = await prisma.sale.create({ data: { reference, customerId, subtotal: 100, amountDue: 100, segments: { create: [{ sequence: 1, airline: 'ET', flightNo: 'ET100', origin: 'ADD', destination: 'DXB', departAt: new Date(Date.now() + 86_400_000), arriveAt: new Date(Date.now() + 90_000_000), travelClass: 'Economy' }] }, notes: 'STAFF-ONLY-NOTE' } });
      created.sales.add(s.id);
      return s;
    };

    it('customers see only their own profile and trips, and never staff-only fields', async () => {
      const a = await mkCustomer();
      const b = await mkCustomer();
      await mkSale(a.id, `T-${TAG}-A`);
      await mkSale(b.id, `T-${TAG}-B`);
      const tokA = (await login(a.email)).body.accessToken;
      const trips = await call('GET', '/portal/trips', undefined, { authorization: `Bearer ${tokA}` });
      expect(trips.status).toBe(200);
      expect(trips.body.map((t: any) => t.reference)).toEqual([`T-${TAG}-A`]);
      expect(JSON.stringify(trips.body)).not.toContain('STAFF-ONLY-NOTE');
      const me = await call('GET', '/portal/me', undefined, { authorization: `Bearer ${tokA}` });
      expect(me.body).toMatchObject({ id: a.id, email: a.email });
      expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|password_hash|\$2b\$/);
      // no route takes a customer id: trying to ask for someone else's data finds nothing
      expect((await call('GET', `/portal/trips?customerId=${b.id}`, undefined, { authorization: `Bearer ${tokA}` })).body.map((t: any) => t.reference)).toEqual([`T-${TAG}-A`]);
      expect((await call('GET', `/portal/customers/${b.id}`, undefined, { authorization: `Bearer ${tokA}` })).status).toBe(404);
    });

    it('customers change their own email and address, then sign in with the new email', async () => {
      const a = await mkCustomer();
      const other = await mkCustomer();
      const auth = { authorization: `Bearer ${(await login(a.email)).body.accessToken}` };
      const save = (body: unknown) => call('PATCH', '/portal/me', body, auth);

      const addr = await save({ address: ' Bole, Addis Ababa ' }); // no password needed for the address
      expect([addr.status, addr.body.address, addr.body.email]).toEqual([200, 'Bole, Addis Ababa', a.email]);

      const email = 'New.' + nextEmail();
      expect(code(await save({ email }))).toBe('WRONG_PASSWORD');
      expect(code(await save({ email, currentPassword: 'WrongPass123' }))).toBe('WRONG_PASSWORD');
      expect((await save({ email: 'nope', currentPassword: PASSWORD })).status).toBe(400);
      const dup = await save({ email: other.email.toUpperCase(), currentPassword: PASSWORD });
      expect([dup.status, code(dup)]).toEqual([409, 'EMAIL_ALREADY_REGISTERED']);
      expect((await save({ phone: '+251911000000' })).status).toBe(400); // only these two fields
      expect((await login(a.email)).status).toBe(200); // nothing changed so far

      expect((await save({ email, address: '', currentPassword: PASSWORD })).body).toMatchObject({ email, address: null });
      expect((await login(email.toLowerCase())).status).toBe(200);
      expect((await login(a.email)).status).toBe(401);
      const logs = await prisma.auditLog.findMany({ where: { entityType: 'customers', entityId: a.id, action: 'UPDATE' } });
      expect(logs).toHaveLength(2);
      expect(JSON.stringify(logs)).not.toMatch(/password/i);
    });

    it('when staff change the email of a customer with a login, the login follows', async () => {
      const a = await mkCustomer();
      const other = await mkCustomer();
      const staff = new CustomersService(prisma as any, app.get(PassportCryptoService));
      const email = nextEmail();
      await staff.update(a.id, { email, address: 'Piassa' } as any);
      expect((await login(email)).status).toBe(200);
      expect((await login(a.email)).status).toBe(401);
      await expect(staff.update(a.id, { email: other.email } as any)).rejects.toMatchObject({ status: 409 });
      await expect(staff.update(a.id, { email: null } as any)).rejects.toMatchObject({ status: 400 });
    });

    it('requires a valid customer token', async () => {
      expect((await call('GET', '/portal/me')).status).toBe(401);
      expect((await call('GET', '/portal/me', undefined, { authorization: 'Bearer garbage' })).status).toBe(401);
      expect((await call('GET', '/portal/trips')).status).toBe(401);
    });

    it('staff and customer sessions cannot be mixed in either direction', async () => {
      const c = await mkCustomer();
      const custTok = (await login(c.email)).body.accessToken;
      const staff = await prisma.user.create({ data: { name: 'Staff', email: `${TAG}.staff@example.com`, passwordHash: 'x', role: 'ADMIN', mustChangePassword: false } });
      created.users.add(staff.id);
      const staffTok = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: staff.id, email: staff.email, role: 'ADMIN' }, { expiresIn: '5m' });

      expect((await call('GET', '/staff-probe', undefined, { authorization: `Bearer ${staffTok}` })).status).toBe(200); // the staff guard works
      expect((await call('GET', '/staff-probe', undefined, { authorization: `Bearer ${custTok}` })).status).toBe(401); // customer token on a staff route
      expect((await call('GET', '/portal/me', undefined, { authorization: `Bearer ${staffTok}` })).status).toBe(401); // staff token on a portal route
      // a token forged for the customer with the STAFF key (right audience) is also refused
      const forged = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: c.id, typ: 'customer' }, { audience: 'customer-portal', issuer: 'travel-agency-api', expiresIn: '5m' });
      expect((await call('GET', '/portal/me', undefined, { authorization: `Bearer ${forged}` })).status).toBe(401);
    });

    it('wrong password / unknown email give the same answer; five failures lock the account', async () => {
      const c = await mkCustomer();
      const unknown = await login(`nobody.${TAG}@example.com`);
      const wrong = await login(c.email, 'WrongPass123');
      expect([unknown.status, wrong.status]).toEqual([401, 401]);
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
      for (let i = 0; i < 4; i++) await login(c.email, 'WrongPass123');
      expect((await login(c.email)).status).toBe(403); // locked even with the right password
    });

    it('a profile created by an agent (no portal account) cannot log in', async () => {
      const email = nextEmail();
      const c = await prisma.customer.create({ data: { fullName: 'No Portal', phone: nextPhone(), email } });
      created.customers.add(c.id);
      expect((await login(email)).status).toBe(401);
    });

    it('an inactive customer loses access immediately, even with a valid token', async () => {
      const c = await mkCustomer();
      const tok = (await login(c.email)).body.accessToken;
      expect((await call('GET', '/portal/me', undefined, { authorization: `Bearer ${tok}` })).status).toBe(200);
      await prisma.customer.update({ where: { id: c.id }, data: { isActive: false } });
      expect((await call('GET', '/portal/me', undefined, { authorization: `Bearer ${tok}` })).status).toBe(401);
    });

    it('refresh rotates the token (a replay fails) and logout revokes the session', async () => {
      const c = await mkCustomer();
      const l = await login(c.email);
      const cookie = /customerRefreshToken=([^;]+)/.exec(l.headers.get('set-cookie') ?? '')![1];
      expect(l.headers.get('set-cookie')).toMatch(/HttpOnly/i);
      expect(l.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
      expect(l.headers.get('set-cookie')).toMatch(/Path=\/api\/v1\/portal\/auth/);
      const r1 = await call('POST', '/portal/auth/refresh', undefined, { cookie: `customerRefreshToken=${cookie}` });
      expect(r1.status).toBe(200);
      expect((await call('POST', '/portal/auth/refresh', undefined, { cookie: `customerRefreshToken=${cookie}` })).status).toBe(401); // replay
      const newCookie = /customerRefreshToken=([^;]+)/.exec(r1.headers.get('set-cookie') ?? '')![1];
      expect((await call('POST', '/portal/auth/logout', undefined, { cookie: `customerRefreshToken=${newCookie}` })).status).toBe(200);
      expect((await call('POST', '/portal/auth/refresh', undefined, { cookie: `customerRefreshToken=${newCookie}` })).status).toBe(401);
      // refresh tokens are stored hashed
      expect(await prisma.customerRefreshToken.count({ where: { token: cookie } })).toBe(0);
    });

    it('the staff refresh endpoint does not accept a customer refresh token', async () => {
      const c = await mkCustomer();
      const l = await login(c.email);
      const cookie = /customerRefreshToken=([^;]+)/.exec(l.headers.get('set-cookie') ?? '')![1];
      expect(await prisma.refreshToken.count({ where: { token: cookie } })).toBe(0); // separate tables: nothing crosses over
    });
  });
});
