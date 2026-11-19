import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { TelegramChatsModule } from './telegram-chats.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { hashToken } from './telegram-chat-rules';

/**
 * Telegram Chat Management end to end against a REAL PostgreSQL (opt-in, disposable DB: name contains "bench"/"tmp").
 * JWT verification is replaced by headers; the bot-secret guard, permission guard, validation, service,
 * unique indexes and advisory locks are all real. Every row created here is removed afterwards.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;
jest.setTimeout(60_000);

class HeaderJwtGuard {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const id = req.headers['x-test-user'];
    const role = req.headers['x-test-role'];
    if (!id || !role) return false;
    req.user = { id, role };
    return true;
  }
}

const SECRET = 'test-bot-secret-0123456789abcdef';
const TAG = `tg2e${Date.now().toString(36)}`;
let idSeq = Math.floor(Math.random() * 1e6) * 1000 + 100_000_000;
const nextId = () => String(++idSeq);

d('Telegram Chat Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  const customerIds: string[] = [];

  const call = async (method: string, path: string, who: U | null, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const bot = (method: string, path: string, body?: unknown, secret: string | null = SECRET) =>
    call(method, path, null, body, secret ? { 'x-telegram-bot-secret': secret } : {});
  const code = (r: { body: any }) => r.body?.error?.code ?? r.body?.code;

  let phone = 0;
  const newCustomer = async () => {
    const c = await prisma.customer.create({ data: { fullName: `${TAG} Customer`, phone: `+2517${String(Date.now() % 1e7).padStart(7, '0')}${String(++phone).padStart(2, '0')}` } });
    customerIds.push(c.id);
    return c.id;
  };
  const issue = async (customerId: string, who = users.admin) => call('POST', '/telegram-chats/link', who, { customerId });
  const verify = (token: string, over: Record<string, unknown> = {}) =>
    bot('POST', '/telegram-chats/verify', { token, telegramUserId: nextId(), chatId: nextId(), username: 'abebe_b', firstName: 'Abebe', lastName: 'Bikila', ...over });
  /** A fully linked customer. */
  const linked = async () => {
    const customerId = await newCustomer();
    const l = await issue(customerId);
    const tgId = nextId();
    const v = await verify(l.body.token, { telegramUserId: tgId, chatId: tgId });
    expect(v.status).toBe(201);
    return { customerId, chatRowId: v.body.id as string, tgId, token: l.body.token as string };
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    process.env.TELEGRAM_BOT_SECRET = SECRET;
    prisma = new PrismaClient({ datasourceUrl: url });
    for (const [key, role] of [['admin', UserRole.ADMIN], ['manager', UserRole.MANAGER], ['agent', UserRole.SALES_AGENT], ['support', UserRole.SUPPORT_AGENT], ['finance', UserRole.FINANCE_OFFICER]] as const) {
      const u = await prisma.user.create({ data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive: true, mustChangePassword: false } });
      users[key] = { id: u.id, role };
    }
    const mod = await Test.createTestingModule({ imports: [PrismaModule, TelegramChatsModule], providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideGuard(JwtAuthGuard)
      .useClass(HeaderJwtGuard)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(users).map((u) => u.id);
    const chatIds = (await prisma.telegramChat.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } })).map((c) => c.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: chatIds } }, { userId: { in: userIds } }] } });
    await prisma.telegramChat.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── link ─────────────────────────

  describe('POST /telegram-chats/link', () => {
    it('issues a one-time deep-link token; only its hash is stored; the row starts pending and unverified', async () => {
      const customerId = await newCustomer();
      const r = await issue(customerId);
      expect(r.status).toBe(201);
      expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(r.body.deepLink).toContain(`?start=${r.body.token}`);
      expect(new Date(r.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
      const row = await prisma.telegramChat.findUniqueOrThrow({ where: { id: r.body.id } });
      expect(row).toMatchObject({ customerId, isVerified: false, status: 'pending', chatId: null, telegramUserId: null });
      expect(row.linkCode).toBe(hashToken(r.body.token));
      expect(row.linkCode).not.toBe(r.body.token);
    });

    it('never writes the token to the audit log (neither the explicit entry nor the generic interceptor)', async () => {
      const customerId = await newCustomer();
      const r = await issue(customerId);
      const rows = await prisma.auditLog.findMany({ where: { entityId: r.body.id } });
      expect(rows.map((x) => x.action)).toEqual(['TELEGRAM_LINK_ISSUED']);
      expect(rows[0].userId).toBe(users.admin.id);
      expect(JSON.stringify(rows)).not.toContain(r.body.token);
    });

    it('a new link revokes the previous unused one', async () => {
      const customerId = await newCustomer();
      const first = await issue(customerId);
      const second = await issue(customerId);
      expect(await prisma.telegramChat.count({ where: { customerId } })).toBe(1);
      expect(code(await verify(first.body.token))).toBe('INVALID_TOKEN');
      expect((await verify(second.body.token)).status).toBe(201);
    });

    it('refuses a customer that already has a verified account, and an unknown customer', async () => {
      const { customerId } = await linked();
      const r = await issue(customerId);
      expect(r.status).toBe(409);
      expect(code(r)).toBe('CUSTOMER_ALREADY_LINKED');
      expect((await call('POST', '/telegram-chats/link', users.admin, { customerId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
      expect((await call('POST', '/telegram-chats/link', users.admin, { customerId: 'nope' })).status).toBe(400);
    });

    it('concurrent link requests for one customer leave exactly one live token', async () => {
      const customerId = await newCustomer();
      const rs = await Promise.all(Array.from({ length: 6 }, () => issue(customerId)));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect(await prisma.telegramChat.count({ where: { customerId } })).toBe(1);
    });
  });

  // ───────────────────────── verify ─────────────────────────

  describe('POST /telegram-chats/verify', () => {
    it('binds the verified Telegram identity to the customer, consumes the token and returns masked ids', async () => {
      const customerId = await newCustomer();
      const l = await issue(customerId);
      const tg = nextId();
      const v = await verify(l.body.token, { telegramUserId: tg, chatId: tg });
      expect(v.status).toBe(201);
      expect(v.body).toMatchObject({ customerId, isVerified: true, isActive: true, status: 'active', username: 'abebe_b', firstName: 'Abebe', lastName: 'Bikila' });
      expect(v.body.telegramUserId).toBe(`••••${tg.slice(-4)}`);
      expect(JSON.stringify(v.body)).not.toContain(tg);
      const row = await prisma.telegramChat.findUniqueOrThrow({ where: { id: v.body.id } });
      expect(row.linkCode).toBeNull();
      expect(row.linkCodeExpiresAt).toBeNull();
      expect(row.chatId?.toString()).toBe(tg);
      expect(row.telegramUserId?.toString()).toBe(tg);
      expect(row.linkedAt).not.toBeNull();
    });

    it('a token works once: replaying it is refused', async () => {
      const customerId = await newCustomer();
      const l = await issue(customerId);
      expect((await verify(l.body.token)).status).toBe(201);
      const again = await verify(l.body.token);
      expect(again.status).toBe(400);
      expect(code(again)).toBe('INVALID_TOKEN');
    });

    it('records who/what in the audit trail without ids or the token', async () => {
      const { chatRowId, tgId, token } = await linked();
      const rows = await prisma.auditLog.findMany({ where: { entityId: chatRowId } });
      expect(rows.map((r) => r.action).sort()).toEqual(['TELEGRAM_LINK_ISSUED', 'TELEGRAM_VERIFIED']);
      const blob = JSON.stringify(rows);
      expect(blob).not.toContain(tgId);
      expect(blob).not.toContain(token);
      expect(rows.find((r) => r.action === 'TELEGRAM_VERIFIED')!.userId).toBeNull(); // done by the bot
    });

    it.each([
      ['an unknown but well-formed token', () => 'Z'.repeat(43)],
      ['the hash of a real token (a leaked database value is not a token)', async () => hashToken((await issue(await newCustomer())).body.token)],
    ])('rejects %s', async (_n, mk) => {
      const r = await verify(await (mk as any)());
      expect(r.status).toBe(400);
      expect(code(r)).toBe('INVALID_TOKEN');
    });

    it.each([['too short', 'abc'], ['illegal characters', 'a'.repeat(20) + "' OR '1'='1"], ['too long', 'a'.repeat(65)], ['empty', '']])(
      'rejects a malformed token (%s) with 400 before touching the database',
      async (_n, token) => {
        expect((await verify(token)).status).toBe(400);
      },
    );

    it('rejects an expired token with 410 and does not link', async () => {
      const customerId = await newCustomer();
      const l = await issue(customerId);
      await prisma.telegramChat.update({ where: { id: l.body.id }, data: { linkCodeExpiresAt: new Date(Date.now() - 1000) } });
      const r = await verify(l.body.token);
      expect(r.status).toBe(410);
      expect(code(r)).toBe('TOKEN_EXPIRED');
      const row = await prisma.telegramChat.findUniqueOrThrow({ where: { id: l.body.id } });
      expect(row.isVerified).toBe(false);
      expect(row.chatId).toBeNull();
      // and a fresh link replaces the dead one
      expect((await verify((await issue(customerId)).body.token)).status).toBe(201);
    });

    it('honours TELEGRAM_LINK_TOKEN_TTL_MINUTES', async () => {
      process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES = '5';
      try {
        const r = await issue(await newCustomer());
        const ms = new Date(r.body.expiresAt).getTime() - Date.now();
        expect(ms).toBeGreaterThan(4 * 60_000);
        expect(ms).toBeLessThanOrEqual(5 * 60_000);
      } finally {
        delete process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES;
      }
    });

    it('still accepts a legacy raw link code issued by the customers module', async () => {
      const customerId = await newCustomer();
      const legacy = 'abcdef0123456789abcdef0123456789';
      await prisma.telegramChat.create({ data: { customerId, status: 'pending', linkCode: legacy, linkCodeExpiresAt: new Date(Date.now() + 60_000) } });
      const v = await verify(legacy);
      expect(v.status).toBe(201);
      expect(v.body.isVerified).toBe(true);
    });

    it('a customer deactivated after the link was issued cannot be linked', async () => {
      const customerId = await newCustomer();
      const l = await issue(customerId);
      await prisma.customer.update({ where: { id: customerId }, data: { isActive: false } });
      expect(code(await verify(l.body.token))).toBe('INVALID_TOKEN');
    });

    it.each([
      ['telegramUserId 0', { telegramUserId: 0 }],
      ['negative telegramUserId', { telegramUserId: -5 }],
      ['non-numeric telegramUserId', { telegramUserId: 'abc' }],
      ['fractional chatId', { chatId: 1.5 }],
      ['client-chosen customerId', { customerId: '00000000-0000-4000-8000-000000000000' }],
      ['missing chatId', { chatId: undefined }],
    ])('validation: %s -> 400', async (_n, over) => {
      const l = await issue(await newCustomer());
      expect((await verify(l.body.token, over)).status).toBe(400);
      // the token was not burnt by a rejected request
      expect((await verify(l.body.token)).status).toBe(201);
    });
  });

  // ───────────────────────── bot authentication ─────────────────────────

  describe('only the bot can verify', () => {
    it('refuses a missing or wrong secret, and staff JWTs, on verify and profile', async () => {
      const l = await issue(await newCustomer());
      const body = { token: l.body.token, telegramUserId: nextId(), chatId: nextId() };
      expect((await bot('POST', '/telegram-chats/verify', body, null)).status).toBe(403);
      expect((await bot('POST', '/telegram-chats/verify', body, 'wrong-secret-0123456789abcdef')).status).toBe(403);
      expect((await bot('POST', '/telegram-chats/verify', body, SECRET.slice(0, -1))).status).toBe(403);
      expect((await call('POST', '/telegram-chats/verify', users.admin, body)).status).toBe(403); // not even an administrator
      expect((await bot('PATCH', '/telegram-chats/profile', { telegramUserId: nextId(), username: 'x' }, null)).status).toBe(403);
      const row = await prisma.telegramChat.findUniqueOrThrow({ where: { id: l.body.id } });
      expect(row.isVerified).toBe(false);
    });

    it('fails closed when no bot secret is configured (or it is too short)', async () => {
      const l = await issue(await newCustomer());
      const body = { token: l.body.token, telegramUserId: nextId(), chatId: nextId() };
      for (const configured of [undefined, 'short']) {
        if (configured === undefined) delete process.env.TELEGRAM_BOT_SECRET;
        else process.env.TELEGRAM_BOT_SECRET = configured;
        try {
          expect((await bot('POST', '/telegram-chats/verify', body, configured ?? 'anything')).status).toBe(403);
        } finally {
          process.env.TELEGRAM_BOT_SECRET = SECRET;
        }
      }
    });
  });

  // ───────────────────────── duplicates ─────────────────────────

  describe('duplicate links', () => {
    it('one Telegram account cannot be linked to a second customer', async () => {
      const first = await linked();
      const other = await issue(await newCustomer());
      const r = await verify(other.body.token, { telegramUserId: first.tgId, chatId: nextId() });
      expect(r.status).toBe(409);
      expect(code(r)).toBe('TELEGRAM_ACCOUNT_ALREADY_LINKED');
      const r2 = await verify(other.body.token, { telegramUserId: nextId(), chatId: first.tgId }); // same chat, different user id
      expect(code(r2)).toBe('TELEGRAM_ACCOUNT_ALREADY_LINKED');
      expect((await prisma.telegramChat.findFirstOrThrow({ where: { customerId: first.customerId } })).isVerified).toBe(true);
    });

    it('after unlinking, the same Telegram account can be linked to another customer', async () => {
      const first = await linked();
      expect((await call('DELETE', `/telegram-chats/${first.chatRowId}`, users.admin)).status).toBe(200);
      const l = await issue(await newCustomer());
      expect((await verify(l.body.token, { telegramUserId: first.tgId, chatId: first.tgId })).status).toBe(201);
    });

    it('concurrent verification of ONE token: exactly one succeeds', async () => {
      const l = await issue(await newCustomer());
      const rs = await Promise.all(Array.from({ length: 6 }, () => verify(l.body.token)));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 400)).toHaveLength(5);
    });

    it('concurrent verification of one Telegram account against two customers: exactly one wins', async () => {
      const a = await issue(await newCustomer());
      const b = await issue(await newCustomer());
      const tg = nextId();
      const rs = await Promise.all([a, b].map((l) => verify(l.body.token, { telegramUserId: tg, chatId: tg })));
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.telegramChat.count({ where: { telegramUserId: BigInt(tg) } })).toBe(1);
    });

    it('the database refuses a second verified chat for one customer', async () => {
      const { customerId } = await linked();
      await expect(
        prisma.telegramChat.create({ data: { customerId, isVerified: true, chatId: BigInt(nextId()), telegramUserId: BigInt(nextId()), status: 'active', linkedAt: new Date() } }),
      ).rejects.toThrow();
    });
  });

  // ───────────────────────── read, profile, status, unlink ─────────────────────────

  describe('retrieve', () => {
    it('administrators see full identifiers; every other role sees them masked', async () => {
      const { customerId, tgId } = await linked();
      const admin = await call('GET', `/telegram-chats/customer/${customerId}`, users.admin);
      expect(admin.status).toBe(200);
      expect(admin.body.chat).toMatchObject({ telegramUserId: tgId, chatId: tgId, isVerified: true });
      for (const who of ['agent', 'manager', 'support', 'finance']) {
        const r = await call('GET', `/telegram-chats/customer/${customerId}`, users[who]);
        expect(r.status).toBe(200);
        expect(r.body.chat.telegramUserId).toBe(`••••${tgId.slice(-4)}`);
        expect(JSON.stringify(r.body)).not.toContain(tgId);
      }
    });

    it('shows an outstanding link without ever exposing the token or its hash', async () => {
      const customerId = await newCustomer();
      const l = await issue(customerId);
      const r = await call('GET', `/telegram-chats/customer/${customerId}`, users.agent);
      expect(r.body.chat).toBeNull();
      expect(r.body.pendingLink.expired).toBe(false);
      const blob = JSON.stringify(r.body);
      expect(blob).not.toContain(l.body.token);
      expect(blob).not.toContain(hashToken(l.body.token));
    });

    it('404 for an unknown customer, 400 for a malformed id, 403 unauthenticated', async () => {
      expect((await call('GET', '/telegram-chats/customer/00000000-0000-4000-8000-000000000000', users.admin)).status).toBe(404);
      expect((await call('GET', '/telegram-chats/customer/xyz', users.admin)).status).toBe(400);
      expect((await call('GET', `/telegram-chats/customer/${await newCustomer()}`, null)).status).toBe(403);
    });
  });

  describe('update profile (bot)', () => {
    it('refreshes names of a verified account and audits before/after without identifiers', async () => {
      const { chatRowId, tgId } = await linked();
      const r = await bot('PATCH', '/telegram-chats/profile', { telegramUserId: tgId, username: 'new_name', firstName: '  Abebe   B. ' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ username: 'new_name', firstName: 'Abebe B.', lastName: 'Bikila' });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: chatRowId, action: 'TELEGRAM_PROFILE_UPDATED' } });
      expect(audit.before).toContain('abebe_b');
      expect(audit.after).toContain('new_name');
      expect(`${audit.before}${audit.after}`).not.toContain(tgId);
    });

    it('404 for an unknown account, 400 for no changes', async () => {
      expect((await bot('PATCH', '/telegram-chats/profile', { telegramUserId: nextId(), username: 'x' })).status).toBe(404);
      const { tgId } = await linked();
      expect((await bot('PATCH', '/telegram-chats/profile', { telegramUserId: tgId })).status).toBe(400);
    });

    it('cannot touch an unverified (pending) row', async () => {
      const customerId = await newCustomer();
      await issue(customerId);
      expect((await bot('PATCH', '/telegram-chats/profile', { telegramUserId: nextId(), username: 'x' })).status).toBe(404);
    });
  });

  describe('active / inactive', () => {
    it('toggles, keeps legacy status in step, audits once, and a repeat is a no-op', async () => {
      const { chatRowId } = await linked();
      const off = await call('PATCH', `/telegram-chats/${chatRowId}/status`, users.agent, { isActive: false, reason: 'Customer asked to stop' });
      expect(off.status).toBe(200);
      expect(off.body).toMatchObject({ isActive: false, status: 'blocked', isVerified: true });
      await call('PATCH', `/telegram-chats/${chatRowId}/status`, users.agent, { isActive: false });
      const on = await call('PATCH', `/telegram-chats/${chatRowId}/status`, users.admin, { isActive: true });
      expect(on.body).toMatchObject({ isActive: true, status: 'active' });
      const actions = (await prisma.auditLog.findMany({ where: { entityId: chatRowId }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
      expect(actions.filter((a) => a === 'TELEGRAM_DEACTIVATED')).toHaveLength(1);
      expect(actions).toContain('TELEGRAM_ACTIVATED');
      const deact = await prisma.auditLog.findFirstOrThrow({ where: { entityId: chatRowId, action: 'TELEGRAM_DEACTIVATED' } });
      expect(deact.after).toContain('Customer asked to stop');
    });

    it('rejects a pending chat, a non-boolean value and an unknown id', async () => {
      const l = await issue(await newCustomer());
      expect((await call('PATCH', `/telegram-chats/${l.body.id}/status`, users.admin, { isActive: false })).status).toBe(409);
      const { chatRowId } = await linked();
      expect((await call('PATCH', `/telegram-chats/${chatRowId}/status`, users.admin, { isActive: 'false' })).status).toBe(400);
      expect((await call('PATCH', '/telegram-chats/00000000-0000-4000-8000-000000000000/status', users.admin, { isActive: true })).status).toBe(404);
    });
  });

  describe('DELETE /telegram-chats/:id (unlink)', () => {
    it('unlinks a verified account, audits it with masked data, and frees the customer to link again', async () => {
      const { customerId, chatRowId, tgId } = await linked();
      const r = await call('DELETE', `/telegram-chats/${chatRowId}`, users.agent);
      expect(r.status).toBe(200);
      expect(await prisma.telegramChat.count({ where: { id: chatRowId } })).toBe(0);
      const a = await prisma.auditLog.findFirstOrThrow({ where: { entityId: chatRowId, action: 'TELEGRAM_UNLINKED' } });
      expect(a.userId).toBe(users.agent.id);
      expect(a.before).not.toContain(tgId);
      expect((await issue(customerId)).status).toBe(201);
    });

    it('revokes a pending link so its token stops working', async () => {
      const l = await issue(await newCustomer());
      expect((await call('DELETE', `/telegram-chats/${l.body.id}`, users.admin)).body.message).toMatch(/revoked/i);
      expect(code(await verify(l.body.token))).toBe('INVALID_TOKEN');
    });

    it('404 for an unknown id, 400 for a malformed one; a second delete is 404', async () => {
      const { chatRowId } = await linked();
      await call('DELETE', `/telegram-chats/${chatRowId}`, users.admin);
      expect((await call('DELETE', `/telegram-chats/${chatRowId}`, users.admin)).status).toBe(404);
      expect((await call('DELETE', '/telegram-chats/not-a-uuid', users.admin)).status).toBe(400);
    });
  });

  // ───────────────────────── authorization ─────────────────────────

  describe('authorization of staff routes (CUSTOMERS permissions)', () => {
    it('unauthenticated requests are refused everywhere', async () => {
      const id = '00000000-0000-4000-8000-000000000000';
      expect((await call('POST', '/telegram-chats/link', null, { customerId: id })).status).toBe(403);
      expect((await call('PATCH', `/telegram-chats/${id}/status`, null, { isActive: true })).status).toBe(403);
      expect((await call('DELETE', `/telegram-chats/${id}`, null)).status).toBe(403);
    });

    it('finance (read-only on customers) can read but cannot link, change status or unlink', async () => {
      const { customerId, chatRowId } = await linked();
      expect((await call('GET', `/telegram-chats/customer/${customerId}`, users.finance)).status).toBe(200);
      expect((await call('POST', '/telegram-chats/link', users.finance, { customerId: await newCustomer() })).status).toBe(403);
      expect((await call('PATCH', `/telegram-chats/${chatRowId}/status`, users.finance, { isActive: false })).status).toBe(403);
      expect((await call('DELETE', `/telegram-chats/${chatRowId}`, users.finance)).status).toBe(403);
      expect(await prisma.telegramChat.count({ where: { id: chatRowId, isActive: true } })).toBe(1);
    });

    it('a forbidden link request creates no row', async () => {
      const customerId = await newCustomer();
      await call('POST', '/telegram-chats/link', users.finance, { customerId });
      expect(await prisma.telegramChat.count({ where: { customerId } })).toBe(0);
    });
  });
});
