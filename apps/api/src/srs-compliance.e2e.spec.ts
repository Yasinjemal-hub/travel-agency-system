import 'reflect-metadata';
import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { NotificationChannel, PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'crypto';
import * as ExcelJS from 'exceljs';
import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { eatToday } from './common/utils/eat-date';
import { ProviderError } from './modules/integrations/common/provider-error';
import { SettingsService, SETTING_DEFAULTS } from './modules/settings/settings.service';
import { CustomerMessagesService } from './modules/notifications/orchestrator/customer-messages.service';
import { CustomerDeliveryService } from './modules/notifications/delivery/customer-delivery.service';
import { syncDepartureReminders } from './modules/scheduler/departure-schedule';
import { AGENCY_NAME } from './modules/integrations/telegram/telegram-templates';

/**
 * The requirements added for SRS compliance, through the REAL application module with real logins and a disposable
 * PostgreSQL (opt-in: BENCH_DATABASE_URL, name must contain "bench"/"tmp"). Report figures are checked in a year no other
 * suite uses, so the expected numbers are exact.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;
jest.setTimeout(120_000);

const TAG = `srs${Date.now().toString(36)}`;
const PASSWORD = 'Passw0rd#1234';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const plus = (n: number) => new Date(Date.parse(`${eatToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
type Who = 'admin' | 'manager' | 'agent' | 'agent2' | 'support' | 'finance';

d('SRS compliance (real app, real JWT, real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  let uploads: string;
  const ids = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;

  const raw = (method: string, path: string, who: Who | null, body?: unknown) =>
    fetch(`${base}/api/v1${path}`, {
      method,
      headers: { ...(body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}) },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  const call = async (method: string, path: string, who: Who | null, body?: unknown) => {
    const res = await raw(method, path, who, body);
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const phone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const newCustomer = (name: string) => prisma.customer.create({ data: { fullName: `${TAG} ${name}`, phone: phone() } });
  let chatSeq = BigInt(Date.now()) * 1000n;
  const link = (customerId: string, over: Record<string, unknown> = {}) => {
    const chatId = ++chatSeq;
    return prisma.telegramChat.create({ data: { customerId, chatId, telegramUserId: chatId, status: 'active', isVerified: true, isActive: true, linkedAt: new Date(), ...over } });
  };
  const newSale = async (customerId: string, over: Record<string, unknown> = {}, departAt = new Date(Date.now() + 10 * 864e5), route: [string, string] = ['ADD', 'DXB'], airline = 'Ethiopian Airlines') =>
    prisma.sale.create({
      data: {
        reference: `SRS-${randomUUID().slice(0, 12)}`,
        customerId,
        salesAgentId: ids.agent,
        subtotal: 1000,
        amountDue: 1000,
        currency: 'ETB',
        segments: { create: [{ sequence: 1, airline, flightNo: 'ET600', origin: route[0], destination: route[1], departAt, arriveAt: new Date(departAt.getTime() + 4 * 3_600_000), travelClass: 'Economy' }] },
        passengers: { create: [{ fullName: 'Abebe Bikila', firstName: 'Abebe', lastName: 'Bikila', passengerType: 'adult' }] },
        ...over,
      } as any,
    });

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    process.env.DATABASE_URL = url;
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.PASSPORT_ENCRYPTION_OLD_KEYS;
    process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
    uploads = await mkdtemp(join(tmpdir(), 'srs-uploads-'));
    process.env.UPLOAD_DIR = uploads;

    prisma = new PrismaClient({ datasourceUrl: url });
    const roles: Record<Who, UserRole> = { admin: 'ADMIN', manager: 'MANAGER', agent: 'SALES_AGENT', agent2: 'SALES_AGENT', support: 'SUPPORT_AGENT', finance: 'FINANCE_OFFICER' };
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const { AppModule } = await import('./app.module');
    const { HttpExceptionFilter } = await import('./common/filters/http-exception.filter');
    const { BigIntInterceptor } = await import('./common/interceptors/bigint.interceptor');
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new BigIntInterceptor()); // as main.ts does
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    for (const who of Object.keys(roles) as Who[]) {
      const email = `${TAG}-${who}@test.local`;
      ids[who] = (await prisma.user.create({ data: { name: `${TAG} ${who}`, email, passwordHash, role: roles[who], isActive: true, mustChangePassword: false } })).id;
      const r = await call('POST', '/auth/login', null, { email, password: PASSWORD });
      expect([who, r.status]).toEqual([who, 200]);
      tokens[who] = r.body.accessToken;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    // Other suites count upcoming sales and queued messages: leave none of ours behind.
    if (prisma) {
      const customers = (await prisma.customer.findMany({ where: { fullName: { startsWith: TAG } }, select: { id: true } })).map((c) => c.id);
      await prisma.notification.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.sale.updateMany({ where: { customerId: { in: customers }, ticketStatus: { notIn: ['CANCELLED', 'REFUNDED'] } }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date() } });
      await prisma.customer.updateMany({ where: { id: { in: customers } }, data: { isActive: false } });
      await prisma.user.updateMany({ where: { id: { in: Object.values(ids) } }, data: { isActive: false } });
      await prisma.$disconnect();
    }
    if (uploads) await rm(uploads, { recursive: true, force: true });
  }, 60_000);

  // ───────────── USR-04 ─────────────

  it('USR-04: the API itself answers 403 for actions a role may not do, and 401 without a session', async () => {
    const some = randomUUID();
    const refused: Array<[Who, string, string, unknown?]> = [
      ['agent', 'GET', '/users'],
      ['agent', 'GET', '/audit-logs'],
      ['agent', 'GET', '/messages'],
      ['finance', 'POST', '/broadcasts/preview', { audience: { everyone: true }, body: 'x' }],
      ['support', 'POST', '/broadcasts/preview', { audience: { everyone: true }, body: 'x' }],
      ['support', 'GET', '/reports/sales-by-airline'],
      ['support', 'GET', '/reports/sales'],
      ['finance', 'GET', '/reports/support-performance'],
      ['agent', 'GET', '/reports/payment-receipts'],
      ['support', 'GET', '/reports/payment-receipts'],
      ['finance', 'POST', `/support-cases/${some}/escalate`, { escalatedTo: some, reason: 'reason' }],
      ['manager', 'PATCH', '/settings', { agencyName: 'x' }],
    ];
    for (const [who, method, path, body] of refused) expect([who, path, (await call(method, path, who, body)).status]).toEqual([who, path, 403]);
    for (const path of ['/messages', '/dashboard', '/reports/sales-by-airline', `/files/${some}`]) expect([path, (await call('GET', path, null)).status]).toEqual([path, 401]);
  });

  it('USR-04: every endpoint that needs a permission refuses every role without it (TC-USR-006, TC-TG-012)', async () => {
    const { PERMISSION_CHECK_KEY } = await import('./common/decorators/require-permission.decorator');
    const { hasPermission } = await import('./common/constants/permissions.matrix');
    const { resetRateLimits } = await import('./common/rate-limit/rate-limit.guard');
    const roles: Record<string, UserRole> = { admin: 'ADMIN', manager: 'MANAGER', agent: 'SALES_AGENT', support: 'SUPPORT_AGENT', finance: 'FINANCE_OFFICER' };
    const first = (x: string | string[]) => (Array.isArray(x) ? x[0] : x);
    const refused: string[] = [];
    const open: string[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const { metatype } of module.controllers.values()) {
        const type = metatype as any;
        for (const name of Object.getOwnPropertyNames(type.prototype)) {
          const handler = type.prototype[name];
          const need = typeof handler === 'function' && Reflect.getMetadata(PERMISSION_CHECK_KEY, handler);
          if (!need) continue;
          const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
          const path = `/${[first(Reflect.getMetadata(PATH_METADATA, type)), first(Reflect.getMetadata(PATH_METADATA, handler))].join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '').replace(/:\w+/g, randomUUID());
          for (const [who, role] of Object.entries(roles)) {
            if (hasPermission(role, need.area, need.action)) continue;
            resetRateLimits();
            const { status } = await call(method, path, who as Who, method === 'GET' ? undefined : {});
            (status === 403 ? refused : open).push(`${who} ${method} ${path} ${status}`);
          }
        }
      }
    }
    expect(open).toEqual([]);
    expect(refused.length).toBeGreaterThan(100);
    expect(refused.some((x) => x.startsWith('agent POST /broadcasts'))).toBe(true);
  }, 120_000);

  it('USR-04: finance corrects payments but not sales (TC-USR-007)', async () => {
    const s = await newSale((await newCustomer('Finance')).id);
    const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount: 100, method: 'CASH' });
    expect((await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
    expect((await call('PATCH', `/sales/${s.id}`, 'finance', { version: 1, pnr: 'ABC123' })).status).toBe(403);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).pnr).toBeNull();
  });

  // ───────────── SAL-05, SEC-08 ─────────────

  describe('attachments (SAL-05, SAL-03, SUP-01, SEC-08)', () => {
    let saleId: string;
    let caseId: string;
    const upload = (path: string, who: Who, content: Buffer, name = 'ticket.pdf', type = 'application/pdf') => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(content)], { type }), name);
      return call('POST', path, who, form);
    };
    beforeAll(async () => {
      const c = await newCustomer('Files');
      saleId = (await newSale(c.id)).id;
      const r = await call('POST', '/support-cases', 'agent', { customerId: c.id, subject: `${TAG} lost bag`, description: 'bag' });
      expect(r.status).toBe(201);
      caseId = r.body.id;
    });

    it('stores, lists, serves and removes a file; the audit trail names it', async () => {
      const up = await upload(`/sales/${saleId}/attachments`, 'agent', PDF, '../../evil/ticket.pdf');
      expect(up.status).toBe(201);
      expect(up.body).toMatchObject({ mimeType: 'application/pdf', sizeBytes: PDF.length, uploadedBy: { id: ids.agent } });
      expect(up.body.fileName).not.toMatch(/[\\/]/);
      expect(up.body).not.toHaveProperty('storagePath');

      const res = await raw('GET', `/files/${up.body.id}`, 'agent');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/pdf');
      expect(res.headers.get('content-disposition')).toMatch(/^(attachment|inline)/);
      expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
      expect((await call('GET', `/sales/${saleId}/attachments`, 'manager')).body.data.map((f: any) => f.id)).toEqual([up.body.id]);

      expect((await call('DELETE', `/files/${up.body.id}`, 'finance')).status).toBe(403); // not the uploader
      expect((await call('DELETE', `/files/${up.body.id}`, 'agent')).status).toBe(200);
      expect((await call('GET', `/files/${up.body.id}`, 'agent')).status).toBe(404);
      const files = (await readdir(uploads, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
      expect(files).toHaveLength(0);
      const actions = (await prisma.auditLog.findMany({ where: { entityId: saleId }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['ATTACHMENT_ADDED', 'ATTACHMENT_REMOVED']));
    });

    it('refuses other types whatever the name says, empty files and files over 10 MB', async () => {
      const path = `/sales/${saleId}/attachments`;
      const html = await upload(path, 'agent', Buffer.from('<html><script>alert(1)</script></html>'), 'ticket.pdf');
      expect([html.status, html.body.error.code]).toEqual([400, 'FILE_TYPE_NOT_ALLOWED']);
      expect((await upload(path, 'agent', Buffer.alloc(0))).status).toBe(400);
      expect([400, 413]).toContain((await upload(path, 'agent', Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]))).status);
      expect((await call('GET', path, 'agent')).body.data).toHaveLength(0);
    });

    it('a file is as visible as its record: 404 for another agent, 403 for a role without access', async () => {
      const up = await upload(`/sales/${saleId}/attachments`, 'agent', PDF);
      expect((await call('GET', `/files/${up.body.id}`, 'agent2')).status).toBe(404);
      expect((await call('GET', `/sales/${saleId}/attachments`, 'agent2')).status).toBe(404);
      expect((await upload(`/sales/${saleId}/attachments`, 'agent2', PDF)).status).toBe(404);
      expect((await upload(`/sales/${saleId}/attachments`, 'support', PDF)).status).toBe(403);
      expect((await raw('GET', `/files/${up.body.id}`, null)).status).toBe(401);
    });

    it('a payment receipt is listed on its sale; a support case takes files too', async () => {
      const pay = await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: 100, method: 'CASH' });
      expect(pay.status).toBe(201);
      const receipt = await upload(`/payments/${pay.body.payment.id}/attachments`, 'finance', PDF, 'receipt.pdf');
      expect(receipt.status).toBe(201);
      expect((await call('GET', `/sales/${saleId}/attachments`, 'finance')).body.data.map((f: any) => f.id)).toContain(receipt.body.id);
      const photo = await upload(`/support-cases/${caseId}/attachments`, 'support', PDF, 'tag.pdf');
      expect(photo.status).toBe(201);
      expect((await raw('GET', `/files/${photo.body.id}`, 'finance')).status).toBe((await call('GET', `/support-cases/${caseId}`, 'finance')).status);
    });

    it('SAL-03: the agent\'s receipt reaches finance and the receipts report, and stays once the payment is confirmed', async () => {
      const paidAt = '2019-05-05T09:00:00.000Z'; // a day no other test uses
      const record = async () => (await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: 50, method: 'BANK_TRANSFER', paidAt })).body.payment;
      const [paid, bare, rejected] = [await record(), await record(), await record()];
      expect((await call('PATCH', `/payments/${rejected.id}/status`, 'finance', { status: 'CANCELLED', reason: 'Recorded by mistake' })).status).toBe(200);
      const file = (await upload(`/payments/${paid.id}/attachments`, 'agent', PDF, 'slip.pdf')).body;
      expect(file.canRemove).toBe(true);
      expect((await call('GET', `/payments/${paid.id}/attachments`, 'finance')).body.data).toMatchObject([{ id: file.id, ownerId: paid.id }]);
      expect((await raw('GET', `/files/${file.id}`, 'finance')).status).toBe(200);

      expect((await call('PATCH', `/payments/${paid.id}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
      expect((await call('GET', `/payments/${paid.id}/attachments`, 'agent')).body.data[0].canRemove).toBe(false);
      expect((await call('DELETE', `/files/${file.id}`, 'agent')).status).toBe(403);

      for (const who of ['admin', 'manager', 'finance'] as Who[]) {
        const r = (await call('GET', '/reports/payment-receipts?from=2019-05-05&to=2019-05-05', who)).body;
        expect(r.totals).toEqual({ Payments: 2, 'With receipt': 1, 'Missing receipt': 1 });
        expect(r.rows.find((x: any) => x.paymentId === paid.id)).toMatchObject({ status: 'CONFIRMED', receiptCount: 1, receipt: file.fileName, amount: '50.00' });
        expect(r.rows.find((x: any) => x.paymentId === bare.id)).toMatchObject({ receiptCount: 0, receipt: 'Missing' });
      }
      const csv = await (await raw('GET', '/reports/payment-receipts?from=2019-05-05&to=2019-05-05&format=csv', 'finance')).text();
      expect(csv).toContain(file.fileName);
      expect(csv).not.toContain(paid.id);
      expect((await call('DELETE', `/files/${file.id}`, 'manager')).status).toBe(200);
    });
  });

  // ───────────── TG-07, TG-08, TG-10, PER-02 ─────────────

  describe('broadcasts (TG-07, TG-10, PER-02)', () => {
    const sentTo = new Map<string, number>();
    let calls = 0;
    let limitEvery = 0;
    const provider = {
      name: 'fake',
      channel: NotificationChannel.TELEGRAM,
      isEnabled: () => true,
      async send(m: any) {
        calls++;
        if (limitEvery && calls % limitEvery === 0) throw new ProviderError('RATE_LIMITED', 'Too Many Requests', { code: '429', retryAfterMs: 2000 });
        const to = String(m.address);
        sentTo.set(to, (sentTo.get(to) ?? 0) + 1);
        return { providerMessageId: String(calls) };
      },
      async health() {
        return { ok: true };
      },
    };
    let delivery: any;
    beforeAll(async () => {
      const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
      const { CustomerDeliveryService } = await import('./modules/notifications/delivery/customer-delivery.service');
      app.get(ProviderRegistry).register(provider as any);
      delivery = app.get(CustomerDeliveryService);
      // Telegram's real pace (40 ms between messages) would make this test take minutes; the throttle has its own tests.
      delivery.throttle = { acquire: async () => 0 };
    });
    // The moving clock below can leave the 429 pause ahead of the real time (on a fast machine): later tests must not inherit it.
    afterAll(() => {
      delivery.pausedUntil.TELEGRAM = 0;
    });
    /** Runs the worker with a moving clock until the broadcast has nothing waiting. */
    const drain = async (id: string) => {
      let now = Date.now() + 1000;
      for (let i = 0; i < 2000; i++) {
        await delivery.processDue(500, new Date(now));
        now += 3000;
        if (!(await prisma.notification.count({ where: { broadcastId: id, status: { in: ['QUEUED', 'SENDING'] } } }))) return;
      }
      throw new Error('the broadcast did not finish');
    };

    it('previews the audience, sends once after confirmation, honours /stop, and is audited', async () => {
      const [a, b, c, e] = await Promise.all(['Reach', 'Reach two', 'NoChat', 'Stopped'].map(newCustomer));
      const chatA = await link(a.id);
      const chatB = await link(b.id);
      await link(e.id, { broadcastOptOut: true });
      const msg = { audience: { customerIds: [a.id, b.id, c.id, e.id] }, body: 'Dear {customer_name}, our office is closed on Friday.' };
      const pre = await call('POST', '/broadcasts/preview', 'manager', msg);
      expect(pre.status).toBe(200);
      expect(pre.body).toMatchObject({ total: 4, reachable: 2, noChat: 1, optedOut: 1 });
      expect(pre.body.sampleText).toContain(TAG);

      const id = randomUUID();
      const wrong = await call('POST', '/broadcasts', 'manager', { ...msg, id, title: 'Closed', confirmedRecipients: 3 });
      expect([wrong.status, wrong.body.error.code]).toEqual([409, 'AUDIENCE_CHANGED']);
      const dto = { ...msg, id, title: 'Closed', confirmedRecipients: 2 };
      const both = await Promise.all([call('POST', '/broadcasts', 'manager', dto), call('POST', '/broadcasts', 'manager', dto)]);
      expect(both.map((r) => r.status)).toEqual([201, 201]); // a double click
      expect(await prisma.notification.count({ where: { broadcastId: id } })).toBe(2);
      await prisma.telegramChat.update({ where: { id: chatB.id }, data: { broadcastOptOut: true } }); // /stop while it waits

      await drain(id);
      expect(sentTo.get(String(chatA.chatId))).toBe(1);
      expect(sentTo.has(String(chatB.chatId))).toBe(false);
      expect((await call('GET', `/broadcasts/${id}`, 'manager')).body.delivery).toEqual({ waiting: 0, sent: 1, failed: 0, skipped: 1 });
      expect(await prisma.auditLog.count({ where: { entityId: id, action: 'BROADCAST_SENT', userId: ids.manager } })).toBe(1);
      const log = await call('GET', `/messages?broadcastId=${id}&status=SENT`, 'manager');
      expect(log.body.data).toHaveLength(1);
      expect(log.body.data[0]).toMatchObject({ customer: { id: a.id }, status: 'SENT', sentBy: { id: ids.manager } });
    });

    it('selects by flight: airline, destination and departure days must match the same flight', async () => {
      const [x, y, z] = await Promise.all(['Flyer', 'Other airline', 'Cancelled'].map(newCustomer));
      await Promise.all([x, y, z].map((c) => link(c.id)));
      const airline = `Air ${TAG}`;
      const at = new Date(`${plus(20)}T21:30:00Z`); // 00:30 the next day in Addis Ababa
      await newSale(x.id, {}, at, ['ADD', 'NBO'], airline);
      await newSale(y.id, {}, at, ['ADD', 'NBO']);
      await newSale(z.id, { ticketStatus: 'CANCELLED', cancelledAt: new Date() }, at, ['ADD', 'NBO'], airline);
      const count = async (audience: object) => (await call('POST', '/broadcasts/preview', 'manager', { audience, body: 'x' })).body.total;
      expect(await count({ airline })).toBe(1);
      expect(await count({ airline, destination: 'NBO', departFrom: plus(21), departTo: plus(21) })).toBe(1);
      expect(await count({ airline, departTo: plus(20) })).toBe(0);
      expect(await count({ airline, destination: 'DXB' })).toBe(0);
      const none = await call('POST', '/broadcasts/preview', 'manager', { audience: {}, body: 'x' });
      expect([none.status, none.body.error.code]).toEqual([400, 'AUDIENCE_REQUIRED']);
    });

    it.each([[500, 100], [5000, 1000]])('%i recipients with rate-limit answers: everyone gets it exactly once', async (n, every) => {
      const airline = `Bulk ${n} ${TAG}`;
      const made = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), fullName: `${TAG} bulk ${i}`, phone: `+9${String(n).padStart(4, '0')}${String(Date.now()).slice(-5)}${String(i).padStart(4, '0')}` }));
      await prisma.customer.createMany({ data: made });
      const chats = made.map((c) => ({ customerId: c.id, chatId: ++chatSeq, telegramUserId: chatSeq, status: 'active', isVerified: true, isActive: true, linkedAt: new Date() }));
      await prisma.telegramChat.createMany({ data: chats });
      const sales = made.map((c, i) => ({ id: randomUUID(), reference: `B${TAG.slice(-6)}${n}-${i}`, customerId: c.id, subtotal: 1, amountDue: 1, currency: 'ETB' }));
      await prisma.sale.createMany({ data: sales });
      const departAt = new Date(Date.now() + 30 * 864e5);
      await prisma.saleSegment.createMany({ data: sales.map((s) => ({ saleId: s.id, sequence: 1, airline, flightNo: 'ET1', origin: 'ADD', destination: 'DXB', departAt, arriveAt: new Date(departAt.getTime() + 36e5), travelClass: 'Y' })) });

      const id = randomUUID();
      const started = Date.now();
      const r = await call('POST', '/broadcasts', 'admin', { id, title: 'Bulk', audience: { airline }, body: 'Hello {customer_name}', confirmedRecipients: n });
      expect(r.status).toBe(201);
      expect(Date.now() - started).toBeLessThan(20_000); // the request only queues
      expect(r.body.delivery.waiting).toBe(n);

      calls = 0;
      limitEvery = every;
      await drain(id);
      limitEvery = 0;
      expect(calls).toBeGreaterThan(n); // some were answered 429 and tried again
      expect((await call('GET', `/broadcasts/${id}`, 'admin')).body.delivery).toEqual({ waiting: 0, sent: n, failed: 0, skipped: 0 });
      expect(chats.filter((c) => sentTo.get(String(c.chatId)) !== 1)).toHaveLength(0);
    }, 600_000);
  });

  // ───────────── RPT-01 to RPT-10 ─────────────

  describe('reports (RPT-02 to RPT-10)', () => {
    let customerId: string;
    let year: number;
    let q: string;
    beforeAll(async () => {
      for (year = 1950; await prisma.sale.count({ where: { saleDate: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } } }); year++);
      q = `from=${year}-03-01&to=${year}-03-31`;
      customerId = (await newCustomer('Reports')).id;
      const sale = (day: string, amount: number, currency: string, dest: string, airline: string, over = {}) =>
        newSale(customerId, { saleDate: new Date(`${year}-${day}`), subtotal: amount, amountDue: amount, currency, ...over }, new Date(`${year}-04-01T08:00:00Z`), ['ADD', dest], airline);
      const s1 = await sale('03-01', 1000.1, 'ETB', 'DXB', 'Ethiopian Airlines');
      await sale('03-01', 2000.2, 'ETB', 'NBO', 'Ethiopian Airlines', { salesAgentId: ids.agent2 });
      await sale('03-31', 300, 'USD', 'DXB', 'Emirates');
      await sale('04-01', 9999, 'ETB', 'DXB', 'Ethiopian Airlines'); // outside the period
      await sale('03-10', 500, 'ETB', 'DXB', 'Ethiopian Airlines', { ticketStatus: 'CANCELLED', cancelledAt: new Date(`${year}-03-31T20:59:00Z`), cancellationReason: 'Visa refused' });
      await prisma.payment.create({ data: { paymentReference: `P1-${TAG}`, saleId: s1.id, amount: 400.1, currency: 'ETB', method: 'CASH', status: 'CONFIRMED', confirmedAt: new Date(`${year}-03-02T09:00:00Z`), paidAt: new Date(`${year}-03-02T08:00:00Z`) } });
      await prisma.payment.create({ data: { paymentReference: `P2-${TAG}`, saleId: s1.id, amount: 100, currency: 'ETB', method: 'CASH', status: 'PENDING', paidAt: new Date(`${year}-03-02T08:00:00Z`) } });
    });
    const report = async (key: string, who: Who = 'manager', extra = '') => {
      const r = await call('GET', `/reports/${key}?${q}${extra}`, who);
      expect([key, r.status]).toEqual([key, 200]);
      return r.body;
    };

    it('RPT-04 / RPT-05: grouped sales add up, per currency, without cancelled sales', async () => {
      const airline = await report('sales-by-airline');
      expect(airline.rows).toEqual([
        { period: `01/03/${year}`, airline: 'Ethiopian Airlines', sales: 2, passengers: 2, amount: '3000.30', currency: 'ETB' },
        { period: `31/03/${year}`, airline: 'Emirates', sales: 1, passengers: 1, amount: '300.00', currency: 'USD' },
      ]);
      expect(airline.totals).toEqual({ Sales: 3, Passengers: 3, 'Total (ETB)': '3000.30', 'Total (USD)': '300.00' });
      expect((await report('sales-by-airline', 'manager', '&interval=month')).rows[0].period).toBe(`03/${year}`);
      const dest = await report('sales-by-destination');
      expect(dest.rows.map((r: any) => [r.destination, r.currency, r.amount])).toEqual(expect.arrayContaining([['DXB', 'ETB', '1000.10'], ['DXB', 'USD', '300.00'], ['NBO', 'ETB', '2000.20']]));
      expect(dest.totals).toEqual(airline.totals);
    });

    it('RPT-04 / RPT-05: one airline or one destination; rows, totals and choices agree', async () => {
      const byAirline = await report('sales-by-airline', 'manager', '&airline=Emirates');
      expect(byAirline.rows.map((r: any) => r.airline)).toEqual(['Emirates']);
      expect(byAirline.totals).toEqual({ Sales: 1, Passengers: 1, 'Total (USD)': '300.00' });
      expect(byAirline.choices).toEqual({ airlines: ['Emirates', 'Ethiopian Airlines'], destinations: ['DXB', 'NBO'] });
      const byPlace = await report('sales-by-destination', 'manager', '&destination=NBO');
      expect(byPlace.rows.map((r: any) => r.destination)).toEqual(['NBO']);
      expect(byPlace.filters).toContain('Destination: NBO');
      expect((await report('sales-by-airline', 'manager', '&destination=DXB&airline=Ethiopian%20Airlines')).totals).toEqual({ Sales: 1, Passengers: 1, 'Total (ETB)': '1000.10' });
      expect((await report('sales-by-airline', 'agent2')).choices).toEqual({ airlines: ['Ethiopian Airlines'], destinations: ['NBO'] }); // own sales only
    });

    it('a sales agent sees only their own sales', async () => {
      expect((await report('sales-by-airline', 'agent2')).totals).toEqual({ Sales: 1, Passengers: 1, 'Total (ETB)': '2000.20' });
    });

    it('RPT-06 / RPT-08: balances count confirmed payments only; cancellations carry their reason', async () => {
      const pending = await report('pending-payments');
      expect(pending.rows.map((r: any) => [r.amountDue, r.paid, r.balance, r.currency])).toEqual(expect.arrayContaining([['1000.10', '400.10', '600.00', 'ETB'], ['300.00', '0.00', '300.00', 'USD']]));
      expect(pending.totals).toMatchObject({ Sales: 3, 'Balance (ETB)': '2600.20', 'Balance (USD)': '300.00' });
      const cancelled = await report('cancelled-refunded');
      expect(cancelled.rows).toHaveLength(1);
      expect(cancelled.rows[0]).toMatchObject({ date: `31/03/${year}`, reason: 'Visa refused', amountDue: '500.00', refunded: '0.00' });
      const history = await report('customer-history', 'manager', `&customerId=${customerId}`);
      expect(history.totals).toMatchObject({ Sales: 4, 'Sales total (ETB)': '3000.30', 'Net paid (ETB)': '400.10' });
      expect((await call('GET', `/reports/customer-history?${q}`, 'manager')).body.error.code).toBe('CUSTOMER_REQUIRED');
    });

    it('SAL-04 / RPT-08: a part refund on a sale that goes ahead is in the refund report, on the day of the refund', async () => {
      const s = await newSale(customerId, { ticketStatus: 'PAID', saleDate: new Date(`${year}-06-01`) });
      const row = (over: { paidAt: Date; [key: string]: unknown }) => prisma.payment.create({ data: { saleId: s.id, currency: 'ETB', method: 'CASH', status: 'CONFIRMED', confirmedAt: over.paidAt, ...over } as any });
      const original = await row({ paymentReference: `P3-${TAG}`, amount: 1000, paidAt: new Date(`${year}-06-02T08:00:00Z`) });
      await row({ paymentReference: `P4-${TAG}`, amount: -50, isRefund: true, refundOfId: original.id, statusReason: 'Date change penalty', paidAt: new Date(`${year}-06-10T08:00:00Z`) });
      const get = async (from: string, to: string) => (await call('GET', `/reports/cancelled-refunded?from=${year}-${from}&to=${year}-${to}`, 'finance')).body;
      const june = await get('06-01', '06-30');
      expect(june.rows).toHaveLength(1);
      expect(june.rows[0]).toMatchObject({ date: `10/06/${year}`, reference: s.reference, status: 'PAID', reason: 'Date change penalty', amountDue: '1000.00', refunded: '50.00' });
      expect((await get('06-01', '06-09')).rows).toHaveLength(0);
    });

    it('RPT-07: departures list every passenger with the reminder state', async () => {
      const s = await newSale(customerId, { ticketStatus: 'TICKET_ISSUED', issuedAt: new Date() }, new Date(Date.now() + 2 * 864e5));
      const rows = (await call('GET', '/reports/upcoming-departures', 'manager')).body.rows.filter((r: any) => r.reference === s.reference);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ passenger: 'Abebe Bikila', route: 'ADD-DXB', reminder: 'Not scheduled' });
    });

    it('RPT-02 / RPT-09: inquiry conversion and support performance answer for the period', async () => {
      const inq = (day: string, status: string) =>
        prisma.inquiry.create({ data: { reference: `IQ-${randomUUID().slice(0, 12)}`, customerId, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: new Date(`${year}-06-01`), adults: 1, channel: 'phone', status: status as any, createdAt: new Date(day) } as any });
      // The database checks at commit that a converted inquiry has its sale, so both are written together.
      const won = await inq(`${year}-03-31T20:59:00Z`, 'IN_PROGRESS'); // 23:59 in Addis Ababa
      const sold = await newSale(customerId, { saleDate: new Date(`${year}-09-01`) });
      await prisma.$transaction([
        prisma.sale.update({ where: { id: sold.id }, data: { inquiryId: won.id } }),
        prisma.inquiry.update({ where: { id: won.id }, data: { status: 'CONVERTED_TO_SALE' } }),
      ]);
      await inq(`${year}-03-05T08:00:00Z`, 'CLOSED');
      await inq(`${year}-03-31T21:00:00Z`, 'CLOSED'); // already April there
      expect((await report('inquiry-summary')).totals).toEqual({ Inquiries: 2, 'Converted to sale': 1, 'Conversion rate': '50.0%' });

      const category = await prisma.supportCategory.findFirstOrThrow();
      const opened = new Date(`${year}-03-05T08:00:00Z`);
      await prisma.supportCase.create({
        data: { reference: `SC-${randomUUID().slice(0, 12)}`, customerId, subject: 'x', description: 'x', channel: 'phone', categoryId: category.id, assignedTo: ids.support, status: 'RESOLVED', createdAt: opened, firstResponseAt: new Date(opened.getTime() + 36e5), resolvedAt: new Date(opened.getTime() + 3 * 36e5) } as any,
      });
      expect((await report('support-performance', 'support')).totals).toEqual({ 'Cases opened': 1, Resolved: 1, Escalated: 0, 'Average first response (hours)': '1.0', 'Average resolution (hours)': '3.0' });
    });

    it('RPT-10: Excel and CSV hold the rows and totals of the screen; PDF is a PDF; each export is audited', async () => {
      const screen = await report('sales-by-airline');
      const before = await prisma.auditLog.count({ where: { action: 'REPORT_EXPORTED', userId: ids.manager } });
      const file = async (format: string) => {
        const res = await raw('GET', `/reports/sales-by-airline?${q}&format=${format}`, 'manager');
        expect([format, res.status]).toEqual([format, 200]);
        return Buffer.from(await res.arrayBuffer());
      };
      const book = new ExcelJS.Workbook();
      await book.xlsx.load((await file('xlsx')) as any);
      const cells: string[][] = [];
      book.worksheets[0].eachRow((row) => {
        const line: string[] = [];
        row.eachCell((c) => line.push(String(c.value)));
        cells.push(line);
      });
      const same = (cell: string, want: unknown) => cell === String(want) || (cell !== '' && Number(cell.replace(/,/g, '')) === Number(want));
      for (const r of screen.rows) {
        const want = screen.columns.map((c: any) => r[c.key]);
        expect(cells.some((line) => line.length >= want.length && want.every((w: unknown, i: number) => same(line[i], w)))).toBe(true);
      }
      const csv = (await file('csv')).toString('utf8');
      const agency = (await call('GET', '/settings', 'admin')).body.agencyName as string;
      expect(agency).toBeTruthy();
      // Addis Ababa is UTC+3 all year; the minute may turn while the files are made.
      const hours = [0, 60_000].map((ms) => new Date(Date.now() - ms + 3 * 3_600_000).toISOString().slice(11, 13));
      expect(hours).toContain(/Generated At:.*?(\d\d):\d\d/.exec(csv)?.[1]);
      for (const text of [agency, ...screen.filters, ...Object.keys(screen.totals)]) {
        expect(csv).toContain(text);
        expect(cells.flat().join('\n')).toContain(text);
      }
      for (const r of screen.rows) expect(csv).toContain(String(r.amount));
      expect((await file('pdf')).subarray(0, 5).toString()).toBe('%PDF-');
      expect(await prisma.auditLog.count({ where: { action: 'REPORT_EXPORTED', userId: ids.manager } })).toBe(before + 3);
    });

    it('refuses a period that ends before it starts, and unknown reports', async () => {
      const r = await call('GET', '/reports/sales-by-airline?from=2026-02-01&to=2026-01-01', 'manager');
      expect([r.status, r.body.error.code]).toEqual([400, 'INVALID_DATE_RANGE']);
      expect((await call('GET', '/reports/nothing-here', 'manager')).status).toBe(404);
    });

    it('RPT-01: each dashboard card shows the total of the list it opens', async () => {
      for (const who of ['manager', 'agent'] as const) {
        const r = await call('GET', '/dashboard', who);
        expect(r.status).toBe(200);
        const { cards, period } = r.body;
        const total = async (path: string) => (await call('GET', path, who)).body.total;
        expect(cards.customers).toBe(await total('/customers?pageSize=1'));
        expect(cards.inquiries).toBe(await total(`/inquiries?pageSize=1&createdFrom=${period.from}&createdTo=${period.to}`));
        expect(cards.pendingInquiries).toBe(await total('/inquiries?pageSize=1&awaiting=true'));
        expect(cards.confirmedSales).toBe(await total(`/sales?pageSize=1&confirmed=true&saleDateFrom=${period.from}&saleDateTo=${period.to}`));
        expect(cards.ticketsIssued).toBe(await total(`/sales?pageSize=1&issuedFrom=${period.from}&issuedTo=${period.to}`));
        expect(cards.openCases).toBe(await total('/support-cases?pageSize=1&open=true'));
        expect(cards.pendingPayments).toBe((await call('GET', '/reports/pending-payments', who)).body.rows.length);
      }
      const support = (await call('GET', '/dashboard', 'support')).body;
      expect(support.cards.pendingPayments).toBeNull();
      expect(support.salesTotals).toEqual([]);
      expect(support.recentSales.every((s: any) => s.amountDue === null)).toBe(true);
    });
  });

  // ───────────── SAL-08, TG-05 ─────────────

  it('SAL-08 / TG-05: changing the flights moves the reminders; the price stays; history keeps the reason', async () => {
    const c = await newCustomer('Moved');
    await link(c.id);
    const s = await newSale(c.id, { ticketStatus: 'TICKET_ISSUED', issuedAt: new Date() });
    const flight = (days: number) => ({ airline: 'Ethiopian Airlines', flightNo: 'ET 602', origin: 'ADD', destination: 'DXB', departAt: `${plus(days)}T08:00:00.000Z`, arriveAt: `${plus(days)}T12:00:00.000Z`, travelClass: 'Economy' });
    const move = (version: number, days: number, who: Who = 'agent') => call('POST', `/sales/${s.id}/reschedule`, who, { version, reason: 'Airline changed the time', segments: [flight(days)] });
    expect((await move(s.version, 12, 'agent2')).status).toBe(404);
    const first = await move(s.version, 12);
    expect([200, 201]).toContain(first.status);
    expect(Number(first.body.amountDue)).toBe(1000);
    expect((await move(s.version, 13)).status).toBe(409); // based on an old version
    const second = await move(first.body.version, 15);
    expect([200, 201]).toContain(second.status);
    const rows = (await call('GET', `/sales/${s.id}/reminders`, 'agent')).body.data as any[];
    const waiting = rows.filter((r) => r.status === 'QUEUED');
    expect(waiting.length).toBeGreaterThan(0);
    for (const r of waiting) expect(new Date(r.scheduledFor).getTime()).toBeGreaterThan(Date.parse(`${plus(12)}T08:00:00Z`) - 1); // not the times of the old departure
    expect(rows.some((r) => r.status === 'CANCELLED')).toBe(true);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: s.id, action: 'RESCHEDULE' } });
    expect(log.after).toContain('Airline changed the time');
  });

  it('SEC-04: SQL and wildcard characters in a search are plain text; a bad body names its fields (TC-NFR-006)', async () => {
    const c = await newCustomer("O'Brien 100%_x\\y");
    const s = await newSale(c.id);
    const inq = (await call('POST', '/inquiries', 'agent', { customerId: c.id, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 1, channel: 'phone' })).body;
    for (const [path, id] of [['/sales', s.id], ['/inquiries', inq.id], ['/customers', c.id]]) {
      const find = async (q: string) => {
        const r = await call('GET', `${path}?q=${encodeURIComponent(q)}`, 'manager');
        expect([path, q, r.status]).toEqual([path, q, 200]);
        return r.body.data.map((x: any) => x.id);
      };
      for (const q of ["' OR 1=1 --", "'; DROP TABLE sales; --", `${TAG} %brien`, `${TAG} O_Brien`]) expect([path, q, await find(q)]).toEqual([path, q, []]);
      for (const q of [`${TAG} O'Brien`, `${TAG} O'Brien 100%_x\\y`]) expect([path, q, await find(q)]).toEqual([path, q, [id]]);
    }
    const bad = await call('POST', '/inquiries', 'agent', { adults: 'many' });
    expect(bad.status).toBe(400);
    for (const field of ['customerId', 'adults', 'origin']) expect(JSON.stringify(bad.body)).toContain(field);
  });

  it('PER-01: sales and inquiries are found by name, phone, PNR and reference, with the right totals and only for the right people', async () => {
    const c = await newCustomer('Searchable Person');
    const inq = (await call('POST', '/inquiries', 'agent', { customerId: c.id, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 1, channel: 'phone' })).body;
    const pnr = randomBytes(3).toString('hex').toUpperCase();
    const s = await newSale(c.id, { pnr, inquiryId: inq.id });
    const usd = await newSale(c.id, { currency: 'USD' });
    const find = async (path: string, q: string, who: Who = 'manager') => {
      const { body } = await call('GET', `${path}?q=${encodeURIComponent(q)}`, who);
      return { ids: body.data.map((x: any) => x.id).sort(), total: body.total };
    };
    const both = { ids: [s.id, usd.id].sort(), total: 2 };
    const one = { ids: [s.id], total: 1 };
    const phone = `${c.phone.slice(0, 7)} ${c.phone.slice(7, 10)}-${c.phone.slice(10)}`;
    expect(await find('/sales', `${TAG} searchable`)).toEqual(both);
    expect(await find('/sales', phone)).toEqual(both);
    expect(await find('/sales', pnr.toLowerCase())).toEqual(one);
    expect(await find('/sales', s.reference)).toEqual(one);
    expect(await find('/sales', inq.reference)).toEqual(one);
    expect(await find('/sales', `${TAG} searchable`, 'agent2')).toEqual({ ids: [], total: 0 });
    for (const q of [`${TAG} searchable`, phone, inq.reference]) expect(await find('/inquiries', q)).toEqual({ ids: [inq.id], total: 1 });
    expect(await find('/inquiries', `${TAG} searchable`, 'agent2')).toEqual({ ids: [], total: 0 });
  });

  it('SAL-04 / SAL-08: cancelling an issued sale stops its reminder for good; the refund closes the sale and is in the report', async () => {
    const c = await newCustomer('Cancelled trip');
    await link(c.id);
    const s = await newSale(c.id, { pnr: 'ABC123' });
    const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount: 1000, method: 'CASH' });
    expect((await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
    const now = async () => (await call('GET', `/sales/${s.id}`, 'agent')).body;
    const paid = await now();
    const tickets = paid.passengers.map((x: any) => ({ passengerId: x.id, ticketNumber: String(++chatSeq).slice(-13).padStart(13, '7') }));
    expect((await call('POST', `/sales/${s.id}/issue-tickets`, 'agent', { version: paid.version, tickets })).status).toBeLessThan(300);
    const reminders = async () => ((await call('GET', `/sales/${s.id}/reminders`, 'agent')).body.data as any[]).map((r) => r.status);
    expect(await reminders()).toEqual(['QUEUED']);

    const status = async (body: object) => call('PATCH', `/sales/${s.id}/status`, 'manager', { version: (await now()).version, ...body });
    expect((await status({ status: 'CANCELLED', reason: 'Customer changed plans' })).status).toBe(200);
    expect(await reminders()).toEqual(['CANCELLED']);
    expect((await status({ status: 'REFUNDED' })).status).toBeGreaterThanOrEqual(400); // no refund entry yet
    expect((await call('POST', `/payments/${p.body.payment.id}/refund`, 'finance', { amount: 1000, reason: 'Trip cancelled' })).status).toBe(201);
    expect((await status({ status: 'REFUNDED' })).status).toBe(200);
    expect((await now()).ticketStatus).toBe('REFUNDED');

    // the time of the reminder comes and goes
    const { DepartureRemindersService } = await import('./modules/scheduler/departure-reminders.service');
    const due = new Date(Date.now() + 9 * 864e5 + 60_000);
    await app.get(DepartureRemindersService, { strict: false }).runDue(due);
    expect(await prisma.domainEvent.count({ where: { aggregateId: s.id, type: 'sale.departure_reminder' } })).toBe(0);
    expect(await reminders()).toEqual(['CANCELLED']);

    const rows = (await call('GET', `/reports/cancelled-refunded?from=${eatToday()}&to=${eatToday()}`, 'finance')).body.rows.filter((r: any) => r.reference === s.reference);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'REFUNDED', refunded: '1000.00' });
  });

  it('the customer is told once about a flight change, a cancellation and a refund, on Telegram; a trip that is over is corrected quietly', async () => {
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    const c = await newCustomer('Told');
    await link(c.id);
    const told = async () => {
      await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
      return (await prisma.notification.findMany({ where: { customerId: c.id, type: 'BOOKING_UPDATE', channel: 'TELEGRAM' }, orderBy: { createdAt: 'asc' } })).map((n) => `${n.status} ${n.body.split('\n\n')[0]}`);
    };
    const flight = (departAt: Date) => ({ airline: 'Ethiopian Airlines', flightNo: 'ET612', origin: 'ADD', destination: 'DXB', departAt: departAt.toISOString(), arriveAt: new Date(departAt.getTime() + 4 * 36e5).toISOString(), travelClass: 'Economy' });
    const s = await newSale(c.id);
    const move = (id: string, version: number, departAt: Date) => call('POST', `/sales/${id}/reschedule`, 'agent', { version, reason: 'INTERNAL airline mail', segments: [flight(departAt)] });
    const later = new Date(Date.now() + 12 * 864e5);
    const moved = await move(s.id, 1, later);
    expect(moved.status).toBeLessThan(300);
    expect((await move(s.id, moved.body.version, later)).status).toBeLessThan(300); // the same flights: nothing new to say
    const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount: 1000, method: 'CASH' });
    await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' });
    const { version } = (await call('GET', `/sales/${s.id}`, 'manager')).body;
    expect((await call('PATCH', `/sales/${s.id}/status`, 'manager', { version, status: 'CANCELLED', reason: 'INTERNAL fraud check' })).status).toBe(200);
    expect((await call('POST', `/payments/${p.body.payment.id}/refund`, 'finance', { amount: 400, reason: 'INTERNAL fee kept' })).status).toBe(201);
    const messages = await told();
    expect(messages).toHaveLength(3);
    expect(messages.every((m) => m.startsWith('QUEUED ') && !m.includes('INTERNAL'))).toBe(true);
    expect(messages.join()).toContain('ET612');
    expect(messages.join()).toContain(`Your booking ${s.reference} (ADD-DXB) has been cancelled`);
    expect(messages.join()).toContain(`A refund of 400.00 ETB for booking ${s.reference}`);

    const over = await newSale(c.id, {}, new Date(Date.now() - 5 * 864e5));
    expect((await move(over.id, 1, new Date(Date.now() - 6 * 864e5))).status).toBeLessThan(300);
    expect(await told()).toHaveLength(3);
  });

  it('SAL-07: a sale that owes money again after a part refund cannot be issued until it is paid', async () => {
    const c = await newCustomer('Part refund');
    const s = await newSale(c.id, { pnr: 'ABC123' });
    const pay = async (amount: number) => {
      const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount, method: 'CASH' });
      expect(p.status).toBe(201);
      expect((await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
      return p.body.payment.id as string;
    };
    const paid = await pay(1000);
    expect((await call('POST', `/payments/${paid}/refund`, 'finance', { amount: 50, reason: 'Date change penalty' })).status).toBe(201);
    const issue = async () => {
      const now = (await call('GET', `/sales/${s.id}`, 'agent')).body;
      const tickets = now.passengers.map((p: any, i: number) => ({ passengerId: p.id, ticketNumber: String(BigInt(Date.now()) + BigInt(i)).padStart(13, '7') }));
      return call('POST', `/sales/${s.id}/issue-tickets`, 'agent', { version: now.version, tickets });
    };
    const refused = await issue();
    expect([refused.status, refused.body.error?.code]).toEqual([400, 'ISSUE_REQUIRES_PAID']);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).ticketStatus).toBe('PAID');
    await pay(50);
    expect((await issue()).status).toBeLessThan(300);
  });

  // ───────────── INQ-04, INQ-05 ─────────────

  it('INQ-04 / INQ-05: options are corrected, removed and sent one by one', async () => {
    const c = await newCustomer('Options');
    await link(c.id);
    const inq = (await call('POST', '/inquiries', 'agent', { customerId: c.id, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 2, channel: 'phone' })).body;
    const option = (airline: string, fareAdult: number) => ({ airline, flightNumbers: 'ET 600', departAt: `${plus(30)}T08:00:00.000Z`, arriveAt: `${plus(30)}T12:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult, currency: 'ETB' });
    await call('PATCH', `/inquiries/${inq.id}/status`, 'agent', { status: 'IN_PROGRESS' });
    const a = (await call('POST', `/inquiries/${inq.id}/options`, 'agent', option('Ethiopian Airlines', 100))).body;
    const b = (await call('POST', `/inquiries/${inq.id}/options`, 'agent', option('Emirates', 300))).body;
    const x = (await call('POST', `/inquiries/${inq.id}/options`, 'agent', option('Flydubai', 400))).body;
    const fixed = await call('PATCH', `/inquiries/${inq.id}/options/${a.id}`, 'agent', option('Ethiopian Airlines', 150));
    expect([fixed.status, Number(fixed.body.totalPrice)]).toEqual([200, 300]); // 2 adults, calculated by the server
    expect((await call('PATCH', `/inquiries/${inq.id}/options/${a.id}`, 'agent2', option('X', 1))).status).toBe(403);
    expect((await call('DELETE', `/inquiries/${inq.id}/options/${x.id}`, 'agent')).status).toBe(200);
    const sent = await call('POST', `/inquiries/${inq.id}/send-options`, 'agent', { optionIds: [b.id] });
    expect(sent.status).toBe(200);
    const [row] = await prisma.notification.findMany({ where: { relatedId: inq.id, type: 'PRICE_RESPONSE' } });
    expect(row.body).toContain('Emirates');
    expect(row.body).not.toContain('Ethiopian Airlines');
  });

  it('INQ-05: the options arrive as buttons; a tap tells staff the choice once and changes nothing else', async () => {
    const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
    const { TelegramProvider } = await import('./modules/integrations/telegram/telegram.provider');
    const { TelegramUpdateHandler, REPLIES } = await import('./modules/integrations/telegram/telegram-update.handler');
    const registry = app.get(ProviderRegistry);
    const provider = app.get(TelegramProvider);
    const before = { api: provider.api, registered: registry.get('TELEGRAM') };
    const sent: any[] = [];
    const replies: string[] = [];
    const notes: Array<string | undefined> = [];
    const keyboards: any[] = [];
    let refuseHtmlTo = ''; // the plain-text resend of a refused template must keep its buttons
    registry.register({ channel: 'TELEGRAM', name: 'fake', isEnabled: () => true, health: async () => ({ ok: true }), send: async (m: any) => {
      if (m.format === 'html' && m.address === refuseHtmlTo) { refuseHtmlTo = ''; throw new ProviderError('PERMANENT', 'x', { code: 'PARSE_ENTITIES' }); }
      sent.push(m);
      return { providerMessageId: '77' };
    } });
    (provider as any).api = { sendMessage: async (_c: string, t: string) => replies.push(t), answerCallbackQuery: async (_id: string, t?: string) => { notes.push(t); throw new Error('query is too old'); }, editButtons: async (_c: string, _m: number, k: any) => keyboards.push(k) };
    try {
      const c = await newCustomer('Taps');
      const chat = await link(c.id);
      refuseHtmlTo = String(chat.chatId); // messages other tests left waiting are sent too
      const other = await link((await newCustomer('Other')).id);
      const inq = (await call('POST', '/inquiries', 'agent', { customerId: c.id, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 2, channel: 'phone' })).body;
      const dto = (airline: string, fareAdult: number) => ({ airline, flightNumbers: 'ET 600', departAt: `${plus(30)}T08:00:00.000Z`, arriveAt: `${plus(30)}T12:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult, currency: 'ETB' });
      await call('PATCH', `/inquiries/${inq.id}/status`, 'agent', { status: 'IN_PROGRESS' });
      const a = (await call('POST', `/inquiries/${inq.id}/options`, 'agent', dto('Ethiopian Airlines', 150))).body;
      const b = (await call('POST', `/inquiries/${inq.id}/options`, 'agent', dto('Emirates', 300))).body;

      // the API answers are what they were: nothing about buttons
      const KEYS = ['canSendViaTelegram', 'customerName', 'message', 'optionIds', 'recipientChatId', 'renderedText'];
      expect(Object.keys((await call('GET', `/inquiries/${inq.id}/preview-options`, 'agent')).body).sort()).toEqual(KEYS);
      const res = await call('POST', `/inquiries/${inq.id}/send-options`, 'agent');
      expect([Object.keys(res.body).sort(), Object.keys(res.body.preview).sort()]).toEqual([['alreadyQueued', 'message', 'preview'], KEYS]);

      await prisma.notification.updateMany({ where: { relatedId: inq.id }, data: { parseMode: 'HTML' } });
      await app.get(CustomerDeliveryService).processDue(1000, new Date(Date.now() + 1000));
      const message = sent.find((m) => m.address === String(chat.chatId));
      expect(message.format).toBe('text');
      expect(message.buttons.map((x: any) => x.text)).toEqual(['Option 1: 300 ETB, Ethiopian Airlines', 'Option 2: 600 ETB, Emirates', '❓ Ask about these options', 'None of these suit me']);

      const sentAt = Math.floor(Date.now() / 1000) - 1;
      const tap = (data: string, chatId = chat.chatId!, date = sentAt) =>
        app.get(TelegramUpdateHandler).handle({ update_id: 1, callback_query: { id: 'q', data, from: { id: Number(chatId), is_bot: false }, message: { message_id: 77, date, chat: { id: Number(chatId), type: 'private' }, reply_markup: { inline_keyboard: message.buttons.map((x: any) => [{ text: x.text, callback_data: x.data }]) } } } });
      const stored = async () => (await prisma.incomingMessage.findMany({ where: { customerId: c.id }, orderBy: { receivedAt: 'asc' } })).map((m) => m.text);
      const [one, two, ask, none] = message.buttons.map((x: any) => x.data as string);
      const state = async () => JSON.stringify([await prisma.inquiry.findUnique({ where: { id: inq.id } }), await prisma.inquiryOption.findMany({ where: { inquiryId: inq.id }, orderBy: { id: 'asc' } }), await prisma.sale.count({ where: { customerId: c.id } })]);
      const untouched = await state();

      await Promise.all([tap(two), tap(two)]); // a double tap
      const choice = await stored();
      expect(choice).toHaveLength(1);
      expect(choice[0]).toContain(`[${inq.reference}] I choose option 2: Emirates (ET 600)`);
      expect(choice[0]).toContain('600 ETB');
      expect((await prisma.message.findMany({ where: { senderCustomerId: c.id } })).map((m) => m.body)).toEqual(choice); // the agents' inbox
      expect(replies).toHaveLength(1);
      expect(replies[0]).toContain('not a booking yet');
      expect([...notes].sort()).toEqual([REPLIES.optionRepeated, undefined]); // every tap is answered
      expect(keyboards[0].flat().map((x: any) => x.text)).toEqual(['Option 1: 300 ETB, Ethiopian Airlines', '✅ Option 2: 600 ETB, Emirates', '❓ Ask about these options', 'None of these suit me']);

      await tap(one); // changed their mind, and back again
      await tap(two);
      expect((await stored()).map((t) => /option (\d)/.exec(t)![1])).toEqual(['2', '1', '2']);
      await tap(two, chat.chatId!, Math.floor(Date.now() / 1000) + 5); // the same offer sent again later
      expect(await stored()).toHaveLength(4);

      const last = () => replies.at(-1);
      const ticks = keyboards.length;
      await Promise.all([tap(ask), tap(ask)]); // a question: told to staff once, answered every time, the choice stays ticked
      expect(last()).toBe(REPLIES.askQuestion);
      expect(keyboards).toHaveLength(ticks);
      expect((await stored()).slice(4)).toEqual([`I have a question about the options for ${inq.reference}.`]);
      await tap(none); // takes the place of the choice, and can be taken back
      expect(last()).toBe(REPLIES.optionNone);
      expect(keyboards.at(-1).flat().filter((x: any) => x.text.startsWith('✅')).map((x: any) => x.text)).toEqual(['✅ None of these suit me']);
      await tap(none);
      expect(notes.at(-1)).toBe(REPLIES.optionRepeated);
      await tap(two);
      expect((await stored()).slice(5)).toEqual([`[${inq.reference}] None of these options suit me. Please send me others.`, expect.stringContaining('I choose option 2')]);
      for (const x of [ask, none]) {
        await tap(x, other.chatId!); // somebody else's inquiry
        expect(last()).toBe(REPLIES.optionUnknown);
      }
      await tap(two, other.chatId!); // somebody else's option, invented data, an unknown chat
      expect(last()).toBe(REPLIES.optionUnknown);
      await tap('anything');
      expect(last()).toBe(REPLIES.optionUnknown);
      await tap(two, 4242n);
      expect(last()).toBe(REPLIES.notLinked);
      expect(await prisma.incomingMessage.count({ where: { chatId: { in: [other.chatId!, 4242n] } } })).toBe(0);
      expect(await stored()).toHaveLength(7);
      expect(await state()).toBe(untouched);

      await prisma.inquiryOption.update({ where: { id: a.id }, data: { totalPrice: 999 } }); // corrected after it was sent
      await tap(one);
      expect(last()).toBe(REPLIES.optionOutdated);
      expect((await stored()).at(-1)).toMatch(/option 1, but that offer has changed/);
      expect((await stored()).at(-1)).not.toContain('999');
      await prisma.inquiryOption.delete({ where: { id: b.id } });
      await tap(two);
      expect(last()).toBe(REPLIES.optionUnknown);
      await prisma.inquiry.update({ where: { id: inq.id }, data: { status: 'CANCELLED' } });
      await tap(one);
      expect(last()).toBe(REPLIES.optionClosed);
      await tap(ask);
      expect(last()).toBe(REPLIES.optionClosed);
      expect(await stored()).toHaveLength(8);
    } finally {
      registry.register(before.registered ?? provider);
      (provider as any).api = before.api;
    }
  });

  it('the menu and files: an agent is asked for once, a call at a chosen time, and a photo never disappears in silence', async () => {
    const { TelegramProvider } = await import('./modules/integrations/telegram/telegram.provider');
    const { InboundWebhookService } = await import('./modules/integrations/telegram/inbound-webhook.service');
    const { REPLIES, SHARE_PHONE_KEYBOARD } = await import('./modules/integrations/telegram/telegram-update.handler');
    const { AGENT_REQUEST, CALL_KEYBOARD, MENU, MENU_KEYBOARD } = await import('./modules/integrations/telegram/contact-buttons');
    const provider = app.get(TelegramProvider);
    const before = provider.api;
    const replies: Array<{ chat: string; text: string; keyboard: any }> = [];
    const ticked: any[] = [];
    (provider as any).api = { sendMessage: async (chat: string, text: string, _h: boolean, keyboard: any) => replies.push({ chat, text, keyboard }), answerCallbackQuery: async () => true, editButtons: async (_c: string, _m: number, k: any) => ticked.push(k) };
    const inbound = app.get(InboundWebhookService);
    const updates: string[] = [];
    // the whole way in, as the webhook does it: stored first, then processed
    const arrive = async (...list: Array<Record<string, unknown>>) => {
      for (const u of list) {
        const id = 7_000_000_000 + Math.floor(Math.random() * 1e9);
        updates.push(String(id));
        await inbound.receive(id, { update_id: id, ...u });
      }
      await inbound.processDue(1000);
    };
    const stranger = 6_000_000_000 + Math.floor(Math.random() * 1e8);
    const staff = stranger + 1;
    const from = (id: number) => ({ from: { id, is_bot: false, first_name: 'T' }, chat: { id, type: 'private' }, message_id: 5, date: Math.floor(Date.now() / 1000) - 1 });
    const write = (id: number, over: Record<string, unknown>) => ({ message: { ...from(id), ...over } });
    const tap = (id: number, data: string) => ({ callback_query: { id: 'q', data, from: from(id).from, message: { ...from(id), reply_markup: CALL_KEYBOARD } } });
    try {
      const c = await newCustomer('Menu');
      const chat = Number((await link(c.id)).chatId);
      const known = (await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).phone;
      const stored = async (id: number) => (await prisma.incomingMessage.findMany({ where: { chatId: BigInt(id) }, orderBy: { receivedAt: 'asc' } })).map((m) => m.text);
      const last = () => replies.at(-1)!;

      await arrive(write(chat, { text: MENU.agent }), write(chat, { text: MENU.agent }));
      expect(replies.map((r) => [r.text.startsWith(REPLIES.agentAsked), r.keyboard])).toEqual([[true, MENU_KEYBOARD], [true, MENU_KEYBOARD]]);
      expect(await stored(chat)).toEqual([AGENT_REQUEST]);
      expect((await prisma.message.findMany({ where: { senderCustomerId: c.id } })).map((m) => m.body)).toEqual([AGENT_REQUEST]); // the agents' inbox

      await arrive(write(chat, { text: MENU.call }));
      expect(last()).toMatchObject({ text: REPLIES.callWhen(known.slice(-4)), keyboard: CALL_KEYBOARD });
      expect(await stored(chat)).toHaveLength(1); // nothing is asked for until a time is chosen
      await arrive(tap(chat, 'call:morning'), tap(chat, 'call:morning'), tap(chat, 'call:evening'));
      expect((await stored(chat)).slice(1)).toEqual([`Please call me back in the morning on ${known}.`, `Please call me back in the evening on ${known}.`]);
      expect(ticked.at(-1)[0].map((b: any) => b.text)).toEqual(['Morning', 'Afternoon', '✅ Evening']);
      expect(last().text).toBe(REPLIES.callBooked('evening'));

      // files: an album is stored photo by photo and answered once; staff open each from its message
      const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      const HTML = Buffer.from('<script>alert(1)</script>');
      (provider as any).api.downloadFile = async (fileId: string) => {
        if (fileId === 'gone') throw new ProviderError('PERMANENT', 'x', { code: '400' });
        return fileId === 'page' ? HTML : JPG;
      };
      const n = replies.length;
      const photo = (file_id: string, caption?: string) => write(chat, { photo: [{ file_id: 'thumb' }, { file_id, file_size: 7 }], caption, media_group_id: 'g' });
      await arrive(photo('p1', 'my passport'), photo('p2'), write(chat, { sticker: { file_id: 's' } }));
      expect(replies.slice(n).map((r) => r.text)).toEqual([REPLIES.fileReceived]);
      await arrive(write(chat, { document: { file_id: 'page', file_name: 'ticket.pdf', mime_type: 'application/pdf' } }), write(chat, { document: { file_id: 'gone', file_name: 'old.pdf' } }), write(chat, { video: { file_id: 'v', file_size: 30_000_000 } }));
      expect(last().text).toBe(REPLIES.fileTooBig);
      expect((await stored(chat)).slice(3)).toEqual(['[Photo] my passport', '[Photo]', '[File: ticket.pdf]', '[File: old.pdf]', '[Video, too large to receive]']);

      // live, the photos of an album arrive as requests at the same moment: still one chat, one answer
      const d = await newCustomer('Album');
      const dChat = Number((await link(d.id)).chatId);
      const m = replies.length;
      const { TelegramUpdateHandler } = await import('./modules/integrations/telegram/telegram-update.handler');
      const { ConversationEventsService } = await import('./modules/conversations/conversation-events.service');
      const live: any[] = [];
      const publish = jest.spyOn(app.get(ConversationEventsService), 'publish').mockImplementation((e: any) => void live.push(e.data.message));
      await Promise.all([1, 2, 3, 4].map((i) => app.get(TelegramUpdateHandler).handle(write(dChat, { photo: [{ file_id: `d${i}` }], media_group_id: 'd' }))));
      publish.mockRestore();
      expect(live.map((x) => Object.keys(x.file).sort())).toEqual(Array(4).fill(['fileName', 'id', 'kind', 'sizeBytes'])); // an open inbox shows them at once
      expect(replies.slice(m).map((r) => r.text)).toEqual([REPLIES.fileReceived]);
      expect(await prisma.conversation.count({ where: { customerId: d.id } })).toBe(1);
      expect((await prisma.message.findMany({ where: { senderCustomerId: d.id }, orderBy: { createdAt: 'asc' }, include: { file: true } })).map((x) => x.file?.fileId)).toEqual(['d1', 'd2', 'd3', 'd4']);

      const conv = await prisma.conversation.findFirstOrThrow({ where: { customerId: c.id } });
      const opened = await call('GET', `/conversations/${conv.id}`, 'manager');
      const files = opened.body.messages.filter((m: any) => m.file).map((m: any) => m.file);
      expect(files.map((f: any) => [f.kind, f.fileName])).toEqual([['photo', 'photo.jpg'], ['photo', 'photo.jpg'], ['document', 'ticket.pdf'], ['document', 'old.pdf']]);
      expect(Object.keys(files[0]).sort()).toEqual(['fileName', 'id', 'kind', 'sizeBytes']); // never Telegram's own id
      const get = (id: string, who?: Who) => fetch(`${base}/api/v1/telegram-files/${id}`, { headers: who ? { Authorization: `Bearer ${tokens[who]}` } : {} });
      const shown = await get(files[0].id, 'manager');
      expect([shown.status, shown.headers.get('content-type'), shown.headers.get('x-content-type-options'), Buffer.from(await shown.arrayBuffer()).equals(JPG)]).toEqual([200, 'image/jpeg', 'nosniff', true]);
      const disguised = await get(files[2].id, 'manager'); // a web page named .pdf is only ever a download
      expect([disguised.headers.get('content-type'), disguised.headers.get('content-disposition')]).toEqual(['application/octet-stream', expect.stringMatching(/^attachment/)]);
      expect((await get(files[3].id, 'manager')).status).toBe(404);
      expect((await get(files[0].id)).status).toBe(401);
      // as private as the chat: once it belongs to somebody else, an agent cannot open its files
      expect((await get(files[0].id, 'agent')).status).toBe(200);
      await prisma.conversation.update({ where: { id: conv.id }, data: { assignedTo: ids.manager } });
      expect((await get(files[0].id, 'agent')).status).toBe(404);
      const history = (await call('GET', `/customers/${c.id}/timeline`, 'agent')).body.items.filter((x: any) => x.type === 'TELEGRAM_INCOMING');
      expect(history.length).toBeGreaterThan(0);
      expect(history.every((x: any) => !x.data.file)).toBe(true);

      // not a customer yet: staff see the request with the contact; a call needs a number first
      await arrive(write(stranger, { text: MENU.agent }), write(stranger, { text: MENU.call }));
      expect(replies.slice(-2).map((r) => r.keyboard)).toEqual([SHARE_PHONE_KEYBOARD, SHARE_PHONE_KEYBOARD]);
      expect(last().text).toBe(REPLIES.callNeedsPhone);
      await arrive(tap(stranger, 'call:morning'));
      expect(await stored(stranger)).toEqual([AGENT_REQUEST]);
      await arrive(write(stranger, { photo: [{ file_id: 'p3' }] }));
      const listed = async () => (await call('GET', '/telegram-chats/contacts?pageSize=100', 'agent')).body.data.find((x: any) => x.messages[0]?.text === '[Photo]' && x.messages[1]?.text === AGENT_REQUEST);
      const contact = await listed();
      expect(contact.messages[0]).toMatchObject({ text: '[Photo]', file: { kind: 'photo' } });
      expect((await get(contact.messages[0].file.id, 'agent')).status).toBe(200);
      expect((await get(contact.messages[0].file.id, 'finance')).status).toBe(404); // finance does not see new contacts

      // CR-003: with the number they are a customer, linked, and everything they wrote is in the agents' inbox
      const number = phone().slice(1);
      await arrive(write(stranger, { contact: { phone_number: number, user_id: stranger } }));
      expect(last()).toMatchObject({ text: REPLIES.contactLinked, keyboard: MENU_KEYBOARD });
      expect(await listed()).toBeUndefined();
      const joined = await prisma.customer.findUniqueOrThrow({ where: { phone: `+${number}` } });
      const shown2 = await prisma.message.findMany({ where: { senderCustomerId: joined.id }, orderBy: { createdAt: 'asc' }, include: { file: true } });
      expect(shown2.map((x) => [x.body, x.file?.fileId])).toEqual([[AGENT_REQUEST, undefined], ['[Photo]', 'p3']]);
      await arrive(tap(stranger, 'call:afternoon'));
      expect((await stored(stranger)).at(-1)).toBe(`Please call me back in the afternoon on +${number}.`);

      // a staff member's own chat is not a customer
      await prisma.staffTelegramLink.create({ data: { userId: ids.agent, chatId: BigInt(staff), telegramUserId: BigInt(staff) } as any });
      const quiet = replies.length;
      await arrive(write(staff, { text: MENU.agent }), write(staff, { photo: [{ file_id: 'x' }] }), write(staff, { text: '/help' }));
      expect(replies.slice(quiet).map((r) => r.keyboard)).toEqual([undefined, undefined]);
      expect(await stored(staff)).toEqual([]);
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: { in: updates }, status: { not: 'PROCESSED' } } })).toBe(0);
    } finally {
      (provider as any).api = before;
      await prisma.staffTelegramLink.deleteMany({ where: { chatId: BigInt(staff) } });
      await prisma.incomingMessage.deleteMany({ where: { chatId: BigInt(stranger) } });
      await prisma.telegramContact.deleteMany({ where: { chatId: BigInt(stranger) } });
      await prisma.inboundWebhookEvent.deleteMany({ where: { externalId: { in: updates } } });
    }
  });

  describe('the bot: answers under reminders, my trips, a new flight request', () => {
    const replies: Array<{ chat: string; text: string; keyboard: any }> = [];
    const notes: Array<string | undefined> = [];
    const ticked: any[] = [];
    const sent: any[] = [];
    const strangers: number[] = [];
    let R: any;
    let MENU: any;
    let MENU_KEYBOARD: any;
    let restore: () => void;
    let messageId = 100;
    const say = async (chat: number, text: string | undefined, over: Record<string, unknown> = {}) => {
      const { TelegramUpdateHandler } = await import('./modules/integrations/telegram/telegram-update.handler');
      await app.get(TelegramUpdateHandler).handle({ message: { message_id: ++messageId, date: Math.floor(Date.now() / 1000), from: { id: chat, is_bot: false, first_name: 'T' }, chat: { id: chat, type: 'private' }, text, ...over } });
    };
    const tap = async (chat: number, data: string, date = Math.floor(Date.now() / 1000) - 1, text?: string) => {
      const { TelegramUpdateHandler } = await import('./modules/integrations/telegram/telegram-update.handler');
      await app.get(TelegramUpdateHandler).handle({ callback_query: { id: 'q', data, from: { id: chat, is_bot: false, first_name: 'T' }, message: { message_id: ++messageId, date, text, chat: { id: chat, type: 'private' }, reply_markup: { inline_keyboard: [[{ text: 'x', callback_data: data }]] } } } });
    };
    const tapText = (chat: number, data: string, text: string) => tap(chat, data, undefined, text);
    const last = () => replies.at(-1)!;
    const inbox = async (customerId: string) => (await prisma.message.findMany({ where: { senderCustomerId: customerId }, orderBy: { createdAt: 'asc' } })).map((m) => m.body);
    const history = async (chat: number) => (await prisma.incomingMessage.findMany({ where: { chatId: BigInt(chat) }, orderBy: { receivedAt: 'asc' } })).map((m) => m.text);
    const person = async (name: string) => {
      const c = await newCustomer(name);
      return { id: c.id, chat: Number((await link(c.id)).chatId) };
    };

    beforeAll(async () => {
      const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
      const { TelegramProvider } = await import('./modules/integrations/telegram/telegram.provider');
      ({ REPLIES: R } = await import('./modules/integrations/telegram/telegram-update.handler'));
      ({ MENU, MENU_KEYBOARD } = await import('./modules/integrations/telegram/contact-buttons'));
      const registry = app.get(ProviderRegistry);
      const provider = app.get(TelegramProvider);
      const before = { api: provider.api, registered: registry.get('TELEGRAM') };
      registry.register({ channel: 'TELEGRAM', name: 'fake', isEnabled: () => true, health: async () => ({ ok: true }), send: async (m: any) => ({ providerMessageId: String(sent.push(m)) }) });
      (provider as any).api = { sendMessage: async (chat: string, text: string, _h: boolean, keyboard: any) => replies.push({ chat, text, keyboard }), answerCallbackQuery: async (_i: string, t?: string) => notes.push(t), editButtons: async (_c: string, _m: number, k: any) => ticked.push(k) };
      restore = () => {
        registry.register(before.registered ?? provider);
        (provider as any).api = before.api;
      };
    });
    afterAll(async () => {
      restore?.();
      await prisma.incomingMessage.deleteMany({ where: { chatId: { in: strangers.map(BigInt) } } });
      await prisma.telegramContact.deleteMany({ where: { chatId: { in: strangers.map(BigInt) } } });
    });

    /** Queues and sends, and returns what reached this chat. */
    const deliver = async (chat: number) => {
      const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
      await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
      const delivery: any = app.get(CustomerDeliveryService);
      const throttle = delivery.throttle;
      delivery.throttle = { acquire: async () => 0 };
      try {
        await delivery.processDue(500, new Date(Date.now() + 1000));
      } finally {
        delivery.throttle = throttle;
      }
      return sent.filter((m) => m.address === String(chat));
    };

    it('payment reminder: "I have paid" and "I need help paying" reach staff, and no payment or booking changes', async () => {
      const { customerMessagesFor } = await import('./modules/events/customer-messages.rules');
      const a = await person('Pays');
      const other = await person('Pays not');
      const s = await newSale(a.id);
      const overdue = (type: string, sequence: number) => customerMessagesFor({ id: '', type, dedupeKey: `x${sequence}`, aggregateType: 'sales', aggregateId: s.id, actorId: null, payload: { saleId: s.id, saleReference: s.reference, customerId: a.id, outstanding: '1000.00', currency: 'ETB', dueDate: '2026-01-01', sequence } } as any)[0];
      for (const draft of [overdue('payment.reminder_upcoming', 1), overdue('payment.overdue', 1)]) await app.get(CustomerMessagesService).enqueue(prisma, draft);
      const messages = await deliver(a.chat);
      expect(messages.map((m) => m.buttons.map((b: any) => b.text))).toEqual(Array(2).fill(['I have paid', 'I need help paying']));
      const [paid, help] = messages[0].buttons.map((b: any) => b.data);

      const state = async () => JSON.stringify([await prisma.sale.findUnique({ where: { id: s.id } }), await prisma.payment.count({ where: { saleId: s.id } })]);
      const untouched = await state();
      const sentAt = Math.floor(Date.now() / 1000) - 1;
      await Promise.all([tap(a.chat, paid, sentAt), tap(a.chat, paid, sentAt)]);
      expect(await inbox(a.id)).toEqual([`[${s.reference}] Payment: I have paid. Please check and confirm it.`]);
      expect(last().text).toBe(R.paid);
      expect([...notes].sort()).toEqual([R.answerRepeated, undefined]);
      expect(ticked.at(-1)[0][0].text).toBe('✅ x');
      await tap(a.chat, help, sentAt);
      expect(last().text).toBe(R.payhelp);
      await tap(a.chat, help, Math.floor(Date.now() / 1000) + 5); // under the next reminder: told again
      expect((await inbox(a.id)).slice(1)).toEqual(Array(2).fill(`[${s.reference}] Payment: I need help paying.`));
      expect(await state()).toBe(untouched);

      await tap(other.chat, paid); // somebody else's booking
      expect(last().text).toBe(R.optionUnknown);
      expect(await inbox(other.id)).toEqual([]);
      const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount: 1000, method: 'CASH' });
      await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' });
      await tap(a.chat, paid, sentAt + 100);
      expect(last().text).toBe(R.paymentSettled);
      await prisma.sale.update({ where: { id: s.id }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date() } });
      await tap(a.chat, paid, sentAt + 100);
      expect(last().text).toBe(R.tripClosed);
      expect(await inbox(a.id)).toHaveLength(3);
    });

    it('departure reminder: a change reaches staff, "I am ready" only when it takes one back, and never for a flight that moved', async () => {
      const a = await person('Departs');
      const departAt = new Date(Date.now() + 10 * 3_600_000);
      const s = await newSale(a.id, { ticketStatus: 'TICKET_ISSUED' }, departAt);
      await prisma.$transaction((tx) => syncDepartureReminders(tx, s.id, null));
      const row = await prisma.notification.findFirstOrThrow({ where: { relatedId: s.id, type: 'PRE_DEPARTURE_REMINDER', status: 'QUEUED' } });
      expect(row.buttons).toBeNull(); // exactly like the ones queued before the buttons existed
      const [message] = await deliver(a.chat);
      expect(message.buttons.map((b: any) => b.text)).toEqual(["I'm ready", 'I need a change']);
      const [ready, change] = message.buttons.map((b: any) => b.data);

      await tap(a.chat, ready);
      expect(last().text).toBe(R.ready);
      expect(await inbox(a.id)).toEqual([]);
      expect(await history(a.chat)).toEqual([`[${s.reference}] Trip: I am ready.`]);
      await tap(a.chat, change);
      expect(last().text).toBe(R.change);
      await tap(a.chat, ready);
      expect(await inbox(a.id)).toEqual([`[${s.reference}] Trip: I need a change.`, `[${s.reference}] Trip: I am ready.`]);

      await prisma.saleSegment.updateMany({ where: { saleId: s.id }, data: { departAt: new Date(departAt.getTime() + 3_600_000) } });
      await tap(a.chat, ready);
      expect(last().text).toBe(R.tripMoved);
      const past = new Date(Date.now() - 60_000);
      await prisma.saleSegment.updateMany({ where: { saleId: s.id }, data: { departAt: past } });
      const { departureButtons } = await import('./modules/integrations/telegram/booking-buttons');
      await tap(a.chat, departureButtons(s.id, past.getTime())[1].data);
      expect(last().text).toBe(R.tripStarted);
      expect(await inbox(a.id)).toHaveLength(2);
    });

    it('resolved case: "Still need help" reaches staff, the case stays as it is, and other support messages have no buttons', async () => {
      const a = await person('Case');
      const other = await person('Case not');
      const made = await call('POST', '/support-cases', 'manager', { customerId: a.id, subject: `${TAG} bag`, description: 'x', assignedTo: ids.support });
      const path = `/support-cases/${made.body.id}/status`;
      await call('PATCH', path, 'support', { status: 'IN_PROGRESS' });
      await call('PATCH', path, 'support', { status: 'WAITING_FOR_CUSTOMER', reason: 'Which bag?' });
      expect((await call('PATCH', path, 'support', { status: 'RESOLVED', resolution: 'Found' })).status).toBe(200);
      const messages = await deliver(a.chat);
      expect(messages.length).toBeGreaterThanOrEqual(3);
      const withButtons = messages.filter((m) => m.buttons);
      expect(withButtons.map((m) => [m.body.includes('has been resolved'), m.buttons.map((b: any) => b.text)])).toEqual([[true, ['👍 Solved', '👎 Still need help']]]);
      const [solved, unsolved] = withButtons[0].buttons.map((b: any) => b.data);

      await tap(a.chat, solved);
      expect(last().text).toBe(R.solved);
      expect(await inbox(a.id)).toEqual([]);
      await tap(a.chat, unsolved);
      expect(last().text).toBe(R.unsolved);
      expect(await inbox(a.id)).toEqual([`[${made.body.caseNumber}] I still need help with this.`]);
      expect((await prisma.supportCase.findUniqueOrThrow({ where: { id: made.body.id } })).status).toBe('RESOLVED');
      await tap(other.chat, unsolved);
      expect(last().text).toBe(R.optionUnknown);
      await call('PATCH', path, 'support', { status: 'IN_PROGRESS' });
      await tap(a.chat, unsolved);
      expect(last().text).toBe(R.caseOpen);
      expect(await inbox(a.id)).toHaveLength(1);
    });

    it('my trips: the own bookings that are not over, the next first; nothing for a chat that is not linked or switched off', async () => {
      const a = await person('Trips');
      await say(a.chat, MENU.trips);
      expect(last()).toMatchObject({ text: R.noTrips, keyboard: MENU_KEYBOARD });
      const later = await newSale(a.id, {}, new Date(Date.now() + 20 * 864e5));
      const soon = await newSale(a.id, { ticketStatus: 'TICKET_ISSUED', pnr: 'ABC123' }, new Date(Date.now() + 5 * 864e5));
      const over = await newSale(a.id, { ticketStatus: 'TICKET_ISSUED' }, new Date(Date.now() - 5 * 864e5));
      const cancelled = await newSale(a.id, { ticketStatus: 'CANCELLED', cancelledAt: new Date() });
      const foreign = await newSale((await newCustomer('Not mine')).id);
      // on the way: the outward flight is over, the way home is not
      const away = await newSale(a.id, { ticketStatus: 'TICKET_ISSUED' }, new Date(Date.now() - 3 * 864e5));
      const home = new Date(Date.now() + 864e5);
      await prisma.saleSegment.create({ data: { saleId: away.id, sequence: 2, airline: 'E', flightNo: 'ET601', origin: 'DXB', destination: 'ADD', departAt: home, arriveAt: new Date(home.getTime() + 36e5), travelClass: 'Economy' } });
      await say(a.chat, MENU.trips);
      const { text } = last();
      expect([away, soon, later].map((s) => text.indexOf(s.reference))).toEqual([...[away, soon, later].map((s) => text.indexOf(s.reference))].sort((x, y) => x - y));
      for (const s of [away, soon, later]) expect(text).toContain(s.reference);
      for (const s of [over, cancelled, foreign]) expect(text).not.toContain(s.reference);
      expect(text).toContain('PNR ABC123');
      expect(text).toContain('DXB → ADD, ET601');
      expect(text).not.toMatch(/http/); // the portal is closed
      expect(await inbox(a.id)).toEqual([]);

      await prisma.telegramChat.updateMany({ where: { chatId: BigInt(a.chat) }, data: { isActive: false } });
      await say(a.chat, MENU.trips);
      expect(last().text).toBe(R.tripsNeedLink);
      const stranger = 6_100_000_000 + Math.floor(Math.random() * 1e8);
      strangers.push(stranger);
      await say(stranger, MENU.trips);
      expect(last().text).toBe(R.tripsNeedLink);
    });

    it('TG-02: somebody who shares no number: staff see them, and the link an agent creates arrives in their chat', async () => {
      const chat = 6_400_000_000 + Math.floor(Math.random() * 1e8);
      strangers.push(chat);
      const number = phone();
      await say(chat, '/start');
      const { id: contactId } = await prisma.telegramContact.findUniqueOrThrow({ where: { chatId: BigInt(chat) } });
      const listed = async () => (await call('GET', '/telegram-chats/contacts?pageSize=100', 'agent')).body.data.some((x: any) => x.id === contactId);
      expect(await listed()).toBe(true);

      const c = (await call('POST', '/customers', 'agent', { fullName: `${TAG} Started`, phone: number })).body;
      const res = await call('POST', `/customers/${c.id}/telegram-link-code`, 'agent', { contactId });
      expect([res.status, res.body.telegram]).toEqual([201, { status: 'sent', name: 'T' }]);
      const message = sent.find((m) => m.address === String(chat));
      expect(message.body).toContain(res.body.deepLink);
      expect((await call('POST', `/customers/${c.id}/telegram-link-code`, 'agent', { contactId: 'x' })).status).toBe(400);

      await say(chat, `/start ${/start=(\w+)/.exec(message.body)![1]}`);
      expect(last().text).toBe(R.customerLinked);
      expect((await prisma.telegramChat.findUniqueOrThrow({ where: { chatId: BigInt(chat) } })).customerId).toBe(c.id);
      expect(await listed()).toBe(false);
    });

    it('CR-003: Start and one tap on "Share my phone number" link the account, to the known customer or a new one', async () => {
      const [known, fresh] = [6_500_000_000, 6_600_000_000].map((n) => n + Math.floor(Math.random() * 1e8));
      strangers.push(known, fresh);
      const c = await newCustomer('Known');
      const numbers = [(await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).phone, phone()];
      for (const [i, chat] of [known, fresh].entries()) {
        await say(chat, '/start');
        expect(last().keyboard.keyboard[0][0].request_contact).toBe(true);
        await say(chat, undefined, { contact: { phone_number: numbers[i].slice(1), user_id: chat } });
        expect(last()).toMatchObject({ text: R.contactLinked, keyboard: MENU_KEYBOARD });
      }
      const owner = async (chat: number) => (await prisma.telegramChat.findUniqueOrThrow({ where: { chatId: BigInt(chat) } })).customerId;
      expect(await owner(known)).toBe(c.id);
      expect(await owner(fresh)).toBe((await prisma.customer.findUniqueOrThrow({ where: { phone: numbers[1] } })).id);
      await say(known, '/start');
      expect(last().text).toBe(R.stillLinked);
    });

    describe('payment details (CR-004)', () => {
      const BANKS = [
        { bankName: 'Commercial Bank of Ethiopia', accountName: 'Yasin Travel <Main>', accountNumber: '1000123456789', currency: 'ETB' },
        { bankName: 'Dollar Bank', accountName: 'Yasin Travel', accountNumber: 'USD-777-888', currency: 'USD' },
      ];
      const setBanks = (bankAccounts: unknown, who: Who = 'admin') => call('PATCH', '/settings', who, { bankAccounts });
      beforeAll(async () => {
        expect((await setBanks(BANKS)).status).toBe(200);
      });
      afterAll(() => setBanks([]));

      it('only an administrator keeps the accounts; wrong ones are refused and changes are audited', async () => {
        expect((await call('GET', '/settings', 'admin')).body.bankAccounts).toEqual(BANKS);
        expect((await setBanks([], 'manager')).status).toBe(403);
        for (const wrong of [{ accountNumber: 'abc' }, { bankName: ' ' }, { currency: 'EUR' }, { extra: 1 }]) expect([wrong, (await setBanks([{ ...BANKS[0], ...wrong }])).status]).toEqual([wrong, 400]);
        const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'SETTINGS_UPDATED', userId: ids.admin }, orderBy: { createdAt: 'desc' } });
        expect(JSON.parse(log.after!).bankAccounts).toEqual(BANKS);
      });

      it('goes only to the customer, for what is still owed, by the agent of the sale; a double click sends once', async () => {
        const a = await person('Owes');
        const s = await newSale(a.id);
        const path = `/sales/${s.id}/payment-details`;
        expect((await call('POST', path, 'agent2')).status).toBe(404);
        for (const who of ['finance', 'support'] as Who[]) expect((await call('POST', path, who)).status).toBe(403);
        const first = await call('POST', `/sales/${s.id}/payments`, 'agent', { amount: 400, method: 'CASH' });
        expect(first.status).toBe(201);
        const { text } = (await call('GET', path, 'agent')).body;
        expect(text).toContain('Amount to pay: 600.00 ETB');
        const both = await Promise.all([call('POST', path, 'agent'), call('POST', path, 'agent')]);
        expect(both.map((r) => r.body.alreadySent).sort()).toEqual([false, true]);
        const [message, ...more] = await deliver(a.chat);
        expect(more).toEqual([]);
        expect(message).toMatchObject({ body: text, format: 'text' });
        expect(text).toContain('1000123456789');
        expect(text).not.toContain('USD-777-888'); // another currency
        expect((await call('POST', path, 'agent')).body.alreadySent).toBe(true);

        expect((await call('POST', `/sales/${s.id}/payments`, 'agent', { amount: 600, method: 'CASH' })).status).toBe(201);
        expect((await call('POST', path, 'agent')).body.error.code).toBe('PAYMENT_AWAITING');
      });

      it('PAYD-07: reminders on Telegram and by e-mail say where to pay, before the signature, with or without a template', async () => {
        const { customerMessagesFor } = await import('./modules/events/customer-messages.rules');
        const { customerEmailsFor } = await import('./modules/events/customer-emails.rules');
        const a = await person('Reminded to pay');
        const s = await newSale(a.id);
        const event: any = (n: number) => ({ id: '', type: 'payment.overdue', dedupeKey: `bank${s.id}${n}`, aggregateType: 'sales', aggregateId: s.id, actorId: null, payload: { saleId: s.id, saleReference: s.reference, customerId: a.id, outstanding: '1000.00', currency: 'ETB', dueDate: '2026-12-01', sequence: n } });
        const messages = app.get(CustomerMessagesService);
        const row = (channel: 'TELEGRAM' | 'EMAIL') => prisma.notification.findFirstOrThrow({ where: { relatedId: s.id, channel }, orderBy: { createdAt: 'desc' } });
        await messages.enqueue(prisma as any, { ...customerMessagesFor(event(1))[0], templateData: undefined });
        const plain = await row('TELEGRAM');
        expect(plain.body).toContain(`Account name: Yasin Travel <Main>\nAccount number: 1000123456789\n\nWrite ${s.reference} as the payment reason.\n\n`);
        expect(plain.body.trimEnd().split('\n').at(-1)).toBe((await call('GET', '/settings', 'admin')).body.agencyName);
        expect(plain.body).not.toContain('USD-777-888');
        const own = await prisma.messageTemplate.create({ data: { type: 'PAYMENT_REMINDER', name: `${TAG} pay`, body: '<b>Pay {amount}</b>', parseMode: 'HTML', updatedAt: new Date(Date.now() + 60_000) } });
        try {
          await messages.enqueue(prisma as any, customerMessagesFor(event(2))[0]);
        } finally {
          await prisma.notification.updateMany({ where: { templateId: own.id }, data: { templateId: null } });
          await prisma.messageTemplate.delete({ where: { id: own.id } });
        }
        const html = await row('TELEGRAM');
        expect(html.body).toMatch(/^<b>Pay .*<\/b>\n\nPay into this account:/);
        expect(html.body).toContain('Yasin Travel &lt;Main&gt;');
        expect((await deliver(a.chat)).map((m) => m.body)).toEqual(expect.arrayContaining([plain.body, html.body]));
        await messages.enqueueEmail(prisma as any, customerEmailsFor(event(3))[0]);
        expect((await row('EMAIL')).body).toContain('account number 1000123456789');
      });

      it('PAYD-08: "How to pay" shows a linked customer each booking still owed, and nobody else an amount', async () => {
        const a = await person('Asks how');
        const ask = async (chat: number) => {
          const n = replies.length;
          await say(chat, MENU.pay);
          return replies.slice(n).map((r) => r.text);
        };
        expect(await ask(a.chat)).toEqual([R.nothingToPay]);
        const later = await newSale(a.id, { paymentDueDate: new Date(plus(9)) });
        const sooner = await newSale(a.id, { paymentDueDate: new Date(plus(2)) });
        await newSale(a.id, { ticketStatus: 'CANCELLED', cancelledAt: new Date() });
        await newSale((await newCustomer('Someone else')).id);
        const texts = await ask(a.chat);
        expect(texts.map((t) => /booking (\S+)/.exec(t)![1])).toEqual([sooner.reference, later.reference]);
        expect(texts[0]).toBe((await call('GET', `/sales/${sooner.id}/payment-details`, 'agent')).body.text); // the same words the agent sends
        await tap(a.chat, last().keyboard.inline_keyboard[0][0].callback_data);
        expect((await inbox(a.id)).at(-1)).toBe(`[${later.reference}] Payment: I have paid. Please check and confirm it.`);

        await call('POST', `/sales/${sooner.id}/payments`, 'agent', { amount: 1000, method: 'CASH' });
        await prisma.sale.update({ where: { id: later.id }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date() } });
        expect(await ask(a.chat)).toEqual([R.paymentAwaiting]);
        await newSale(a.id, { currency: 'EUR' });
        expect(await ask(a.chat)).toEqual([R.payAskAgent]);

        const stranger = 6_800_000_000 + Math.floor(Math.random() * 1e8);
        strangers.push(stranger);
        expect(await ask(stranger)).toEqual([R.payNeedsLink]);
      });

      it('no chat: the text is copied; no account in the currency, or a closed sale: nothing to send', async () => {
        const c = await newCustomer('No chat');
        const s = await newSale(c.id);
        const path = (id: string) => `/sales/${id}/payment-details`;
        const shown = (await call('GET', path(s.id), 'agent')).body;
        expect(shown.canSendViaTelegram).toBe(false);
        expect(shown.text).toContain('please send us the bank receipt');
        expect((await call('POST', path(s.id), 'agent')).body.error.code).toBe('NO_TELEGRAM_CHAT');
        await prisma.sale.update({ where: { id: s.id }, data: { currency: 'EUR' } });
        expect((await call('GET', path(s.id), 'agent')).body.error.code).toBe('NO_BANK_ACCOUNT');
        await prisma.sale.update({ where: { id: s.id }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date() } });
        expect((await call('GET', path(s.id), 'agent')).body.error.code).toBe('SALE_CLOSED');
      });

      it('the whole way as a customer: Start, request, options, sale, payment details, receipt, tickets', async () => {
        const ok = (r: { status: number; body: any }) => {
          expect([r.status < 300, r.status < 300 ? null : r.body]).toEqual([true, null]);
          return r.body;
        };
        const chat = 6_700_000_000 + Math.floor(Math.random() * 1e8);
        strangers.push(chat);
        const number = phone();
        await say(chat, '/start');
        await say(chat, undefined, { contact: { phone_number: number.slice(1), user_id: chat } });
        expect(last().text).toBe(R.contactLinked);
        const me = await prisma.customer.findUniqueOrThrow({ where: { phone: number } });
        await prisma.customer.update({ where: { id: me.id }, data: { fullName: `${TAG} Traveller` } }); // the agent corrects the Telegram name
        for (const t of [MENU.request, 'ADD', 'DXB', 'one way', 'next month', '1']) await say(chat, t);
        expect((await inbox(me.id)).at(-1)).toContain('New flight request');

        // the agent answers with two options and the customer chooses one
        const inq = ok(await call('POST', '/inquiries', 'agent', { customerId: me.id, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 1, channel: 'telegram' }));
        ok(await call('PATCH', `/inquiries/${inq.id}/status`, 'agent', { status: 'IN_PROGRESS' }));
        const option = (airline: string, fareAdult: number) => ({ airline, flightNumbers: 'ET 600', departAt: `${plus(30)}T08:00:00.000Z`, arriveAt: `${plus(30)}T12:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult, currency: 'ETB' });
        ok(await call('POST', `/inquiries/${inq.id}/options`, 'agent', option('Emirates', 30000)));
        const mine = ok(await call('POST', `/inquiries/${inq.id}/options`, 'agent', option('Ethiopian Airlines', 25000)));
        ok(await call('POST', `/inquiries/${inq.id}/send-options`, 'agent'));
        const offer = (await deliver(chat)).at(-1);
        await tap(chat, offer.buttons.find((b: any) => b.text.includes('Ethiopian')).data);
        expect((await inbox(me.id)).at(-1)).toContain('I choose option');

        // converted: the customer learns what to pay, where, and by when
        const { sale } = ok(await call('POST', `/inquiries/${inq.id}/convert`, 'agent', { optionId: mine.id, serviceFee: 500, paymentDueDate: plus(3) }));
        ok(await call('POST', `/sales/${sale.id}/payment-details`, 'agent'));
        const bill = (await deliver(chat)).at(-1);
        for (const part of [`${TAG} Traveller`, sale.reference, '25,500.00 ETB', 'Please pay by', 'Commercial Bank of Ethiopia', 'Yasin Travel <Main>', '1000123456789']) expect(bill.body).toContain(part);
        expect(bill.buttons.map((b: any) => b.text)).toEqual(['I have paid', 'I need help paying']);

        // the customer pays, sends the receipt and says so: staff are told, finance decides
        await say(chat, undefined, { photo: [{ file_id: 'receipt' }] });
        await tap(chat, bill.buttons[0].data);
        expect(last().text).toBe(R.paid);
        expect((await inbox(me.id)).slice(-2)).toEqual(['[Photo]', `[${sale.reference}] Payment: I have paid. Please check and confirm it.`]);
        expect(await prisma.payment.count({ where: { saleId: sale.id } })).toBe(0);
        const { payment } = ok(await call('POST', `/sales/${sale.id}/payments`, 'agent', { amount: 25500, method: 'BANK_TRANSFER', channel: 'Commercial Bank of Ethiopia', transactionReference: `FT${randomUUID().slice(0, 8)}` }));
        ok(await call('PATCH', `/payments/${payment.id}/status`, 'finance', { status: 'CONFIRMED' }));
        expect((await deliver(chat)).at(-1).body).toContain('Payment received: 25500.00 ETB');
        expect((await call('POST', `/sales/${sale.id}/payment-details`, 'agent')).body.error.code).toBe('NOTHING_TO_PAY');
        await tap(chat, bill.buttons[0].data); // the old button
        expect(last().text).toBe(R.paymentSettled);

        // tickets
        let now = ok(await call('GET', `/sales/${sale.id}`, 'agent'));
        expect(now.ticketStatus).toBe('PAID');
        ok(await call('PATCH', `/sales/${sale.id}`, 'agent', { version: now.version, pnr: 'ABC123' }));
        now = ok(await call('GET', `/sales/${sale.id}`, 'agent'));
        ok(await call('POST', `/sales/${sale.id}/issue-tickets`, 'agent', { version: now.version, tickets: now.passengers.map((x: any) => ({ passengerId: x.id, ticketNumber: `071${chat}` })) }));
        expect((await deliver(chat)).at(-1).body).toContain('ABC123');
        await say(chat, MENU.trips);
        expect(last().text).toContain('Tickets issued');
      });
    });

    describe('new flight request', () => {
      const open = (chat: number) => prisma.telegramRequest.findUnique({ where: { chatId: BigInt(chat) } });
      const answers = async (chat: number) => (await open(chat))?.answers;
      type Button = { text: string; callback_data: string };
      const all = (keyboard = last().keyboard) => keyboard.inline_keyboard.flat() as Button[];
      const button = (text: string | RegExp, from?: Button[]) => (from ?? all()).find((b) => (typeof text === 'string' ? b.text === text : text.test(b.text)))!.callback_data;
      const inMonths = (n: number) => `${plus(n * 31).slice(0, 8)}15`; // the 15th, n months or so ahead
      const shown = (day: string) => day.split('-').reverse().join('/');
      const dayButton = async (chat: number, day: string) => {
        const wanted = day.replace(/-/g, '');
        let now = all();
        for (let i = 0; i < 14 && !now.some((b) => b.callback_data.endsWith(wanted)); i++) {
          await tap(chat, button('▸', now));
          now = ticked.at(-1).flat();
        }
        return now.find((b) => b.callback_data.endsWith(wanted))!.callback_data;
      };

      beforeAll(async () => {
        await prisma.airport.createMany({
          data: [['ADD', 'Addis Ababa', 'Ethiopia'], ['DXB', 'Dubai', 'United Arab Emirates'], ['DUB', 'Dublin', 'Ireland'], ['LLI', 'Lalibela', 'Ethiopia'], ['NBO', 'Nairobi', 'Kenya']].map(([iataCode, city, country]) => ({ iataCode, city, country, name: `${city} Airport` })),
          skipDuplicates: true,
        });
      });

      it('is answered with buttons only, and reaches the agents as one message', async () => {
        const a = await person('Taps');
        const inquiries = await prisma.inquiry.count();
        const [go, back] = [inMonths(2), inMonths(3)];
        await say(a.chat, MENU.request);
        expect(replies.at(-2)).toMatchObject({ text: R.requestStart, keyboard: MENU_KEYBOARD });
        expect(last().text).toContain('fly from');
        await say(a.chat, 'ADD');
        expect(last().text).toContain('fly to');
        await say(a.chat, 'dub'); // several match: the choice is made with a button
        expect(all().map((b) => b.text)).toEqual(expect.arrayContaining(['Dubai (DXB)', 'Dublin (DUB)']));
        const dubai = button('Dubai (DXB)');
        await tap(a.chat, dubai);
        await tap(a.chat, dubai); // the same button again
        expect(notes.at(-1)).toBe(R.questionAnswered);
        expect(await answers(a.chat)).toEqual(['From: Addis Ababa (ADD)', 'To: Dubai (DXB)']);
        await tap(a.chat, button('Return'));
        await tap(a.chat, await dayButton(a.chat, go));
        expect(last().text).toContain('fly back');
        expect(all().some((b) => b.callback_data.endsWith(`${go.slice(0, 8).replace(/-/g, '')}14`))).toBe(false); // not before the departure
        await tap(a.chat, await dayButton(a.chat, back));
        const two = button('2');
        const n = replies.length;
        await Promise.all([tap(a.chat, two), tap(a.chat, two)]);
        const whole = `From: Addis Ababa (ADD)\nTo: Dubai (DXB)\nTrip: Return\nDeparture: ${shown(go)}\nReturn: ${shown(back)}\nPassengers: 2`;
        expect(replies.slice(n)).toEqual([expect.objectContaining({ text: R.requestSent(whole, true), keyboard: MENU_KEYBOARD })]);
        expect(notes.at(-1)).toBe(R.requestEnded);
        expect(await inbox(a.id)).toEqual([`New flight request\n${whole}`]);
        expect(await open(a.chat)).toBeNull();
        expect(await prisma.inquiry.count()).toBe(inquiries); // staff make the inquiry
        await say(a.chat, 'And a window seat please'); // an ordinary message again
        expect((await inbox(a.id)).at(-1)).toBe('And a window seat please');
      });

      it('offers every active destination, the most requested first, without the departure city', async () => {
        const a = await person('Pages');
        const most = (await prisma.inquiry.groupBy({ by: ['destination'], _count: { _all: true }, orderBy: { _count: { destination: 'desc' } }, take: 1 }))[0]?._count._all ?? 0;
        await prisma.inquiry.createMany({
          data: Array.from({ length: most + 1 }, () => ({ reference: `P${randomUUID().slice(0, 12)}`, customerId: a.id, tripType: 'ONE_WAY' as const, origin: 'ADD', destination: 'LLI', travelDate: new Date(), channel: 'phone' })),
        });
        await prisma.airport.update({ where: { iataCode: 'NBO' }, data: { isActive: false } });
        try {
          await say(a.chat, MENU.request);
          await say(a.chat, 'addis ababa');
          let now = all();
          expect(now[0].text).toBe('Lalibela (LLI)');
          const codes: string[] = [];
          for (;;) {
            codes.push(...now.flatMap((b) => /:to:([A-Z]{3})$/.exec(b.callback_data)?.[1] ?? []));
            const more = now.find((b) => b.text === 'More ▸');
            if (!more) break;
            const before = replies.length;
            await tap(a.chat, more.callback_data);
            expect(replies).toHaveLength(before); // the same message changes
            now = ticked.at(-1).flat();
          }
          const active = await prisma.airport.findMany({ where: { isActive: true, iataCode: { not: 'ADD' } }, select: { iataCode: true } });
          expect([...codes].sort()).toEqual(active.map((x) => x.iataCode).sort());

          // switched off after its button was sent
          const { id } = (await open(a.chat))!;
          await tap(a.chat, `req:${id}:to:NBO`);
          expect(replies.at(-2)!.text).toBe(R.placeGone);
          expect(await answers(a.chat)).toEqual(['From: Addis Ababa (ADD)']);
        } finally {
          await prisma.airport.update({ where: { iataCode: 'NBO' }, data: { isActive: true } });
          await prisma.inquiry.deleteMany({ where: { customerId: a.id } });
        }
      });

      it('can be written too; what makes no sense is asked again', async () => {
        const a = await person('Writes');
        await say(a.chat, MENU.request);
        const typed = { message_id: ++messageId };
        await say(a.chat, 'My  village\nnear Zzyzx', typed); // not on the list
        await say(a.chat, 'My  village\nnear Zzyzx', typed); // the same update handled again
        expect(await answers(a.chat)).toEqual(['From: My village near Zzyzx']);
        await say(a.chat, undefined, { photo: [{ file_id: 'p' }] }); // a photo goes to staff and the request goes on
        expect(await inbox(a.id)).toEqual(['[Photo]']);
        await say(a.chat, 'Dub');
        await tapText(a.chat, button(/^Keep/), last().text); // a place that only looks like one on the list
        await say(a.chat, 'maybe');
        expect((await answers(a.chat))!.length).toBe(2);
        await say(a.chat, 'round trip');
        await say(a.chat, '01/01/2020');
        expect(replies.at(-2)!.text).toBe(R.dayTooEarly);
        await say(a.chat, shown(inMonths(3)));
        await say(a.chat, shown(inMonths(2)));
        expect(replies.at(-2)!.text).toBe(R.dayTooEarly);
        await say(a.chat, 'a week later');
        await say(a.chat, '2 adults and 1 child');
        expect((await inbox(a.id)).at(-1)).toBe(`New flight request\nFrom: My village near Zzyzx\nTo: Dub\nTrip: Return\nDeparture: ${shown(inMonths(3))}\nReturn: a week later\nPassengers: 2 adults and 1 child`);
      });

      it('refuses the departure city as destination and a day that has passed', async () => {
        const a = await person('Refused');
        await say(a.chat, MENU.request);
        await say(a.chat, 'ADD');
        await say(a.chat, 'Addis Ababa');
        expect(replies.at(-2)!.text).toBe(R.samePlace);
        await say(a.chat, 'DXB');
        await tap(a.chat, button('One way'));
        const { id } = (await open(a.chat))!;
        await tap(a.chat, `req:${id}:depart:${plus(-1).replace(/-/g, '')}`); // a calendar left open overnight
        expect(replies.at(-2)!.text).toBe(R.dayTooEarly);
        expect((await answers(a.chat))!.length).toBe(3);
      });

      it('can be cancelled, left or forgotten, and never swallows other messages', async () => {
        const a = await person('Flies');
        await say(a.chat, MENU.request);
        const cancelOld = button('Cancel this request');
        await say(a.chat, MENU.request); // starts over
        await say(a.chat, 'ADD');
        await tap(a.chat, cancelOld);
        expect(notes.at(-1)).toBe(R.requestEnded);
        expect(await answers(a.chat)).toEqual(['From: Addis Ababa (ADD)']);
        await tap(a.chat, button('Cancel this request'));
        expect(last().text).toBe(R.requestCancelled);
        expect([await open(a.chat), await inbox(a.id)]).toEqual([null, []]);

        const part = 'New flight request (not finished)\nFrom: Addis Ababa (ADD)';
        await say(a.chat, MENU.request);
        await say(a.chat, 'ADD');
        await say(a.chat, MENU.agent);
        expect(await inbox(a.id)).toEqual([part, 'I would like to talk to an agent.']);

        await say(a.chat, MENU.request);
        await say(a.chat, 'ADD');
        await prisma.$executeRaw`UPDATE telegram_requests SET updated_at = now() - interval '2 hours' WHERE chat_id = ${BigInt(a.chat)}`;
        await say(a.chat, 'Hello?');
        expect((await inbox(a.id)).slice(2)).toEqual([part, 'Hello?']);
        expect(await open(a.chat)).toBeNull();
      });

      it('one begun before the buttons existed reaches the agents with its own labels', async () => {
        const a = await person('Before');
        await prisma.telegramRequest.create({ data: { id: randomUUID(), chatId: BigInt(a.chat), answers: ['ADD to DXB'], lastMessageId: 1n } });
        await say(a.chat, '12 March');
        expect(await inbox(a.id)).toEqual(['New flight request (not finished)\nRoute: ADD to DXB', '12 March']);
        expect(await open(a.chat)).toBeNull();
      });

      it("somebody without a profile can ask too; a staff member's own chat cannot", async () => {
        const stranger = 6_200_000_000 + Math.floor(Math.random() * 1e8);
        strangers.push(stranger);
        for (const t of [MENU.request, 'ADD', 'DXB', 'one way', 'June', '1 adult']) await say(stranger, t);
        const whole = 'From: Addis Ababa (ADD)\nTo: Dubai (DXB)\nTrip: One way\nDeparture: June\nPassengers: 1 adult';
        expect(await history(stranger)).toEqual([`New flight request\n${whole}`]);
        expect(last().text).toBe(R.requestSent(whole, false));
        const staff = stranger + 1;
        await prisma.staffTelegramLink.create({ data: { userId: ids.support, chatId: BigInt(staff), telegramUserId: BigInt(staff) } as any });
        await say(staff, MENU.request);
        expect(last().text).toBe(R.notLinked);
        expect(await prisma.telegramRequest.count({ where: { chatId: BigInt(staff) } })).toBe(0);
        await prisma.staffTelegramLink.deleteMany({ where: { chatId: BigInt(staff) } });
      });
    });

    it('a flight request somebody walks away from reaches staff by itself, once', async () => {
      const { InboundWebhookService } = await import('./modules/integrations/telegram/inbound-webhook.service');
      const sweep = () => app.get(InboundWebhookService).sendForgottenRequests();
      const age = (chat: number) => prisma.$executeRaw`UPDATE telegram_requests SET updated_at = now() - interval '61 minutes' WHERE chat_id = ${BigInt(chat)}`;
      const open = (chat: number) => prisma.telegramRequest.count({ where: { chatId: BigInt(chat) } });
      const left = await person('Left');
      const empty = await person('Empty');
      const busy = await person('Busy');
      const stranger = 6_300_000_000 + Math.floor(Math.random() * 1e8);
      strangers.push(stranger);
      for (const chat of [left.chat, empty.chat, busy.chat, stranger]) await say(chat, MENU.request);
      for (const chat of [left.chat, busy.chat, stranger]) await say(chat, 'Zzyzx');
      for (const chat of [left.chat, empty.chat, stranger]) await age(chat);
      const n = replies.length;
      await Promise.all([sweep(), sweep()]);
      await sweep();
      const text = 'New flight request (not finished)\nFrom: Zzyzx';
      expect([await inbox(left.id), await inbox(empty.id), await inbox(busy.id), await history(stranger)]).toEqual([[text], [], [], [text]]);
      expect(await Promise.all([left.chat, empty.chat, busy.chat, stranger].map(open))).toEqual([0, 0, 1, 0]);
      expect((await prisma.telegramContact.findUniqueOrThrow({ where: { chatId: BigInt(stranger) } })).firstName).toBe('T');
      expect(replies).toHaveLength(n); // nobody is written to out of the blue

      await age(busy.chat); // back the next day with a new request: the old one is not lost
      await say(busy.chat, MENU.request);
      expect(await inbox(busy.id)).toEqual([text]);
      expect(await open(busy.chat)).toBe(1);
    });
  });

  // ───────────── USR-04 / SEC-03: chats ─────────────

  describe('chats: agents work with their own and unassigned ones', () => {
    let seq = 0;
    const chat = async (assignedTo: string | null) => {
      const c = await newCustomer(`Chat ${++seq}`);
      const conv = await prisma.conversation.create({
        data: { reference: `C${randomUUID().slice(0, 12)}`, customerId: c.id, assignedTo, agentUnreadCount: 1, lastMessagePreview: 'secret', messages: { create: { senderType: 'CUSTOMER', senderCustomerId: c.id, channel: 'TELEGRAM', body: 'secret' } } },
      });
      return { id: conv.id, customerId: c.id };
    };
    const unread = async (id: string) => (await prisma.conversation.findUniqueOrThrow({ where: { id } })).agentUnreadCount;

    it("another agent's chat does not exist for an agent: list, details, live stream and every action", async () => {
      const { id, customerId } = await chat(ids.agent);
      const list = async (who: Who, q = '') => (await call('GET', `/conversations?customerId=${customerId}${q}`, who)).body.total;
      expect([await list('agent'), await list('manager'), await list('admin'), await list('agent2'), await list('support')]).toEqual([1, 1, 1, 0, 0]);
      expect(await list('agent2', `&assignedTo=${ids.agent}`)).toBe(0); // a filter cannot widen it
      expect(await list('agent2', '&search=secret')).toBe(0);
      const sc = await prisma.supportCase.create({ data: { reference: `S${randomUUID().slice(0, 12)}`, customerId, categoryId: (await prisma.supportCategory.findFirstOrThrow()).id, subject: 's', description: 'd', channel: 'other' } });
      for (const who of ['agent2', 'support'] as const) {
        const answers = [
          await call('GET', `/conversations/${id}`, who),
          await call('GET', `/conversations/${id}/stream`, who),
          await call('POST', `/conversations/${id}/messages`, who, { body: 'hi' }),
          await call('PATCH', `/conversations/${id}/assign`, who, { assignedTo: ids[who] }),
          await call('PATCH', `/conversations/${id}/status`, who, { status: 'CLOSED' }),
          await call('POST', `/conversations/${id}/link-support`, who, { supportCaseId: sc.id }),
        ];
        expect(answers.map((a) => a.status)).toEqual([404, 404, 404, 404, 404, 404]);
      }
      expect(await prisma.message.count({ where: { conversationId: id } })).toBe(1);
      expect(await unread(id)).toBe(1);
      expect((await call('GET', `/conversations/${id}`, 'agent')).status).toBe(200);
      expect((await call('POST', `/conversations/${id}/messages`, 'agent', { body: 'hello' })).status).toBeLessThan(300);
    });

    it('an unassigned chat: any agent sees it and takes it; then it is theirs alone, until they release it', async () => {
      const { id } = await chat(null);
      expect((await call('GET', `/conversations/${id}`, 'agent2')).status).toBe(200);
      expect((await call('PATCH', `/conversations/${id}/assign`, 'agent', { assignedTo: ids.agent2 })).status).toBe(403); // only a manager gives work to others
      expect((await call('PATCH', `/conversations/${id}/assign`, 'agent', { assignedTo: ids.agent })).status).toBe(200);
      expect((await call('GET', `/conversations/${id}`, 'agent2')).status).toBe(404);
      expect((await call('PATCH', `/conversations/${id}/assign`, 'agent', { assignedTo: null })).status).toBe(200);
      expect((await call('GET', `/conversations/${id}`, 'agent2')).status).toBe(200);
    });

    it('a manager assigns anyone who can answer; not a finance officer', async () => {
      const { id } = await chat(ids.agent);
      expect((await call('PATCH', `/conversations/${id}/assign`, 'manager', { assignedTo: ids.support })).status).toBe(200);
      expect((await call('GET', `/conversations/${id}`, 'agent')).status).toBe(404);
      expect((await call('PATCH', `/conversations/${id}/assign`, 'manager', { assignedTo: ids.finance })).status).toBe(400);
    });

    it('TG-03: only the people who answer clear the unread badge; finance and an overseeing manager just read', async () => {
      const { id } = await chat(ids.agent);
      for (const who of ['finance', 'manager'] as const) expect((await call('GET', `/conversations/${id}`, who)).status).toBe(200);
      expect(await unread(id)).toBe(1);
      expect((await call('POST', `/conversations/${id}/messages`, 'finance', { body: 'x' })).status).toBe(403);
      await call('GET', `/conversations/${id}`, 'agent');
      expect(await unread(id)).toBe(0);
    });

    it('the inbox numbers count only what the person can open', async () => {
      const stats = async (who: Who) => (await call('GET', '/conversations/stats', who)).body;
      const [mine, theirs, boss] = [await stats('agent'), await stats('agent2'), await stats('manager')];
      await chat(ids.agent);
      expect(await stats('agent')).toMatchObject({ openCount: mine.openCount + 1, unreadTotal: mine.unreadTotal + 1 });
      expect(await stats('agent2')).toEqual(theirs);
      expect((await stats('manager')).openCount).toBe(boss.openCount + 1);
    });

    it('a Telegram message on an assigned chat notifies its owner only; on an unassigned one, those who can pick it up', async () => {
      const { ConversationsService } = await import('./modules/conversations/conversations.service');
      const told = async (customerId: string) => {
        await app.get(ConversationsService).handleInboundTelegram(customerId, 'secret text');
        await new Promise((r) => setTimeout(r, 1500)); // published after the reply path, not awaited by it
        const rows = await prisma.userNotification.findMany({ where: { customerId, userId: { in: Object.values(ids) } }, select: { userId: true } });
        return [...new Set(rows.map((r) => r.userId))].sort();
      };
      expect(await told((await chat(ids.agent)).customerId)).toEqual([ids.agent]);
      expect(await told((await chat(null)).customerId)).toEqual([ids.admin, ids.manager, ids.support].sort());
    });

    it('a chat is linked only to a support case of the same customer', async () => {
      const { id } = await chat(ids.agent);
      const stranger = await newCustomer('Other');
      const sc = await prisma.supportCase.create({ data: { reference: `S${randomUUID().slice(0, 12)}`, customerId: stranger.id, categoryId: (await prisma.supportCategory.findFirstOrThrow()).id, subject: 'private', description: 'd', channel: 'other' } });
      expect((await call('POST', `/conversations/${id}/link-support`, 'agent', { supportCaseId: sc.id })).status).toBe(400);
    });
  });

  // ───────────── table 3.8a "Send Telegram to one customer" ─────────────

  describe('POST /notifications/send: a first message to one customer', () => {
    const send = (who: Who | null, customerId: string, message = 'Your passport copy is missing', clientTempId?: string) => call('POST', '/notifications/send', who, { customerId, message, ...(clientTempId ? { clientTempId } : {}) });
    const linked = async (name: string) => {
      const c = await newCustomer(name);
      await link(c.id);
      return c.id;
    };
    const chats = (customerId: string) => prisma.conversation.findMany({ where: { customerId }, include: { messages: true } });

    it('opens a chat owned by the sender and queues the message; the answer comes back to them', async () => {
      const id = await linked('First');
      const r = await send('agent', id);
      expect(r.status).toBe(201);
      const [conv, ...more] = await chats(id);
      expect(more).toEqual([]);
      expect(r.body).toMatchObject({ conversationId: conv.id, message: { body: 'Your passport copy is missing', telegramDeliveryStatus: 'QUEUED' } });
      expect(conv).toMatchObject({ assignedTo: ids.agent, status: 'PENDING', agentUnreadCount: 0 });
      expect(await prisma.notification.findMany({ where: { customerId: id } })).toEqual([expect.objectContaining({ status: 'QUEUED', body: 'Your passport copy is missing', createdBy: ids.agent })]);

      const { ConversationsService } = await import('./modules/conversations/conversations.service');
      const answer = await app.get(ConversationsService).handleInboundTelegram(id, 'Here it is');
      expect(answer).toMatchObject({ isNew: false, conversation: { id: conv.id } });
      expect((await call('GET', `/conversations/${conv.id}`, 'support')).status).toBe(404); // the chat rule applies
    });

    it('SEC-05: is in the audit log, without the text', async () => {
      const id = await linked('Audited');
      const { conversationId } = (await send('support', id, 'private words')).body;
      const rows = await prisma.auditLog.findMany({ where: { entityId: conversationId } });
      expect(rows.map((x) => [x.action, x.userId])).toEqual([['TELEGRAM_SENT', ids.support]]);
      expect(JSON.stringify(rows)).not.toContain('private words');
    });

    it('continues an open chat instead of starting another; a double click sends once', async () => {
      const id = await linked('Again');
      await send('agent', id, 'one', 'k1');
      await send('agent', id, 'one', 'k1');
      await send('agent', id, 'two', 'k2');
      const all = await chats(id);
      expect(all).toHaveLength(1);
      expect(all[0].messages.map((m) => m.body).sort()).toEqual(['one', 'two']);
      const twice = await linked('Race');
      await Promise.all([send('agent', twice, 'a', 'x1'), send('agent', twice, 'b', 'x2')]);
      expect(await chats(twice)).toHaveLength(1);
    });

    it("an agent does not write into a colleague's chat; a manager may", async () => {
      const id = await linked('Owned');
      await send('agent', id);
      const r = await send('agent2', id, 'me too');
      expect([r.status, r.body.error.code]).toEqual([409, 'CONVERSATION_OWNED']);
      expect((await send('manager', id, 'from the manager')).status).toBe(201);
    });

    it('is refused clearly: no Telegram, bot blocked, deactivated customer, empty text, unknown customer', async () => {
      const none = await newCustomer('Nolink');
      expect((await send('agent', none.id)).body.error.code).toBe('NO_TELEGRAM_CHAT');
      const blocked = await newCustomer('Blocked');
      await link(blocked.id, { status: 'blocked', isActive: false });
      expect((await send('agent', blocked.id)).body.error.code).toBe('NO_TELEGRAM_CHAT');
      const off = await linked('Off');
      await prisma.customer.update({ where: { id: off }, data: { isActive: false } });
      expect((await send('agent', off)).body.error.code).toBe('CUSTOMER_INACTIVE');
      expect((await send('agent', await linked('Empty'), '   ')).status).toBe(400);
      expect((await send('agent', randomUUID())).status).toBe(404);
      expect(await prisma.conversation.count({ where: { customerId: { in: [none.id, blocked.id, off] } } })).toBe(0);
    });

    it('finance may not send', async () => expect((await send('finance', await linked('Fin'))).status).toBe(403));
  });

  // ───────────── CR-001 phase 1: inquiries from the website ─────────────

  describe('CR-001: an inquiry from the website, without an account', () => {
    const trip = (over: Record<string, unknown> = {}) => ({ fullName: 'Web Visitor', phone: phone(), tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: plus(30), adults: 2, notes: 'Morning flight', ...over });
    const send = (body: object) => call('POST', '/public/inquiries', null, body);
    const track = (token: string) => call('POST', '/public/inquiries/track', null, { token });
    const byRef = (reference: string) => prisma.inquiry.findUniqueOrThrow({ where: { reference }, include: { customer: true } });
    beforeEach(async () => (await import('./common/rate-limit/rate-limit.guard')).resetRateLimits());

    it('WEB-01/02: is recorded as New and unassigned, told to managers, and followed through a private link', async () => {
      const body = trip();
      const r = await send(body);
      expect(r.status).toBe(201);
      expect(Object.keys(r.body).sort()).toEqual(['expiresAt', 'reference', 'token']);
      const inq = await byRef(r.body.reference);
      expect(inq).toMatchObject({ status: 'NEW', assignedTo: null, channel: 'website', createdBy: null, adults: 2, customer: { fullName: 'Web Visitor', phone: body.phone } });
      const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
      await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
      expect(await prisma.userNotification.count({ where: { userId: ids.manager, relatedId: inq.id } })).toBe(1);

      const t = await track(r.body.token);
      expect(t.status).toBe(200);
      expect(t.body).toMatchObject({ reference: inq.reference, stage: 'WORKING', tripType: 'ONE_WAY', route: 'ADD - DXB', travelDate: plus(30), adults: 2, options: [] });
      // the code is nowhere in the database, and staff never see it
      const link = await prisma.inquiryPublicLink.findUniqueOrThrow({ where: { inquiryId: inq.id } });
      expect(JSON.stringify(link)).not.toContain(r.body.token);
      expect(JSON.stringify((await call('GET', `/inquiries/${inq.id}`, 'manager')).body)).not.toContain(link.tokenHash);
    });

    it('WEB-04: a known phone adds the inquiry to that customer, changes nothing on the profile, and tells the visitor nothing', async () => {
      const known = await prisma.customer.create({ data: { fullName: `${TAG} Real Name`, phone: phone(), email: 'private@example.com' } });
      const r = await send(trip({ phone: known.phone, fullName: 'Somebody Else' }));
      expect(r.status).toBe(201);
      expect(Object.keys(r.body).sort()).toEqual(['expiresAt', 'reference', 'token']);
      const inq = await byRef(r.body.reference);
      expect(inq.customerId).toBe(known.id);
      expect(inq.customer.fullName).toBe(known.fullName);
      expect(inq.notes).toContain('Somebody Else'); // staff are told to check
      expect(JSON.stringify((await track(r.body.token)).body)).not.toMatch(/Real Name|private@example|Somebody/);
    });

    it('WEB-04: a deactivated customer gets a neutral refusal', async () => {
      const off = await prisma.customer.create({ data: { fullName: `${TAG} Off`, phone: phone(), isActive: false } });
      const r = await send(trip({ phone: off.phone }));
      expect([r.status, r.body.error.code]).toEqual([409, 'CANNOT_RECORD_ONLINE']);
      expect(r.body.error.message).not.toMatch(/deactivat|registered|exist/i);
    });

    it('WEB-03: shows prices only once they were sent, and never the staff note about a changed price', async () => {
      const r = await send(trip());
      const inq = await byRef(r.body.reference);
      await call('PATCH', `/inquiries/${inq.id}/assign`, 'manager', { assignedTo: ids.agent });
      const option = (airline: string, over = {}) => call('POST', `/inquiries/${inq.id}/options`, 'agent', { airline, flightNumbers: 'ET 600', departAt: `${plus(30)}T08:00:00.000Z`, arriveAt: `${plus(30)}T12:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult: 100, currency: 'ETB', ...over });
      await option('Ethiopian Airlines', { overrideTotalPrice: 150, overrideReason: 'secret deal' });
      await option('Emirates');
      expect((await track(r.body.token)).body).toMatchObject({ stage: 'WORKING', options: [] });
      await call('PATCH', `/inquiries/${inq.id}/status`, 'agent', { status: 'RESPONSE_SENT' });
      const t = (await track(r.body.token)).body;
      expect(t.stage).toBe('OPTIONS_READY');
      expect(t.options.map((o: any) => [o.airline, o.totalPrice])).toEqual([['Ethiopian Airlines', '150.00'], ['Emirates', '200.00']]);
      expect(JSON.stringify(t)).not.toContain('secret deal');
      await option('Unsent Air'); // a new round has started: nothing half-ready is shown
      expect((await track(r.body.token)).body).toMatchObject({ stage: 'WORKING', options: [] });
    });

    it('WEB-03: after a Telegram send, only the options that were sent', async () => {
      const r = await send(trip());
      const inq = await byRef(r.body.reference);
      await link(inq.customerId);
      await call('PATCH', `/inquiries/${inq.id}/assign`, 'manager', { assignedTo: ids.agent });
      const made: any[] = [];
      for (const airline of ['Sent Air', 'Kept Air']) made.push((await call('POST', `/inquiries/${inq.id}/options`, 'agent', { airline, flightNumbers: 'ET 600', departAt: `${plus(30)}T08:00:00.000Z`, arriveAt: `${plus(30)}T12:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult: 100, currency: 'ETB' })).body);
      expect((await call('POST', `/inquiries/${inq.id}/send-options`, 'agent', { optionIds: [made[0].id] })).status).toBe(200);
      const registry: any = { enabled: (ch: string) => (ch === 'TELEGRAM' ? { name: 'fake', channel: ch, send: async () => ({ providerMessageId: '1' }) } : undefined) };
      await prisma.notification.updateMany({ where: { status: 'QUEUED', NOT: { relatedId: inq.id } }, data: { status: 'CANCELLED' } });
      await new CustomerDeliveryService(prisma as any, registry).processDue(5, new Date(Date.now() + 3_600_000));
      expect((await track(r.body.token)).body.options.map((o: any) => o.airline)).toEqual(['Sent Air']);
    });

    it('WEB-02: a wrong or expired link shows nothing', async () => {
      const r = await send(trip());
      for (const bad of ['x', 'a'.repeat(43), `${r.body.token.slice(0, -1)}_`]) expect((await track(bad)).status).toBe(404);
      const inq = await byRef(r.body.reference);
      await prisma.inquiryPublicLink.update({ where: { inquiryId: inq.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await track(r.body.token)).status).toBe(404);
    });

    it('WEB-01: the trip rules are those of staff, and nobody can set staff fields', async () => {
      for (const over of [{ phone: 'abc' }, { fullName: ' ' }, { travelDate: '2020-01-01' }, { destination: 'ADD' }, { tripType: 'RETURN' }, { adults: 0 }, { assignedTo: ids.agent }, { customerId: randomUUID() }, { status: 'CLOSED' }]) {
        expect([over, (await send(trip(over))).status]).toEqual([over, 400]);
      }
      const legs = [{ origin: 'ADD', destination: 'DXB', date: plus(30) }, { origin: 'DXB', destination: 'IST', date: plus(35) }];
      const r = await send(trip({ tripType: 'MULTI_CITY', legs }));
      expect((await track(r.body.token)).body.route).toBe('ADD - DXB - IST');
    });

    it('WEB-05: at most 3 a day for one phone number; a filled hidden field (a robot) records nothing', async () => {
      const p = phone();
      for (let i = 0; i < 3; i++) expect((await send(trip({ phone: p }))).status).toBe(201);
      expect((await send(trip({ phone: p }))).status).toBe(429);
      const robot = phone();
      expect((await send(trip({ phone: robot, website: 'http://spam.test' }))).status).toBe(201);
      expect(await prisma.customer.count({ where: { phone: robot } })).toBe(0);
    });

    it('WEB-05: an administrator can switch the form off; links already given still work', async () => {
      const r = await send(trip());
      expect((await call('GET', '/public/agency', null)).body).toMatchObject({ inquiriesOpen: true });
      expect((await call('PATCH', '/settings', 'admin', { websiteInquiriesEnabled: false })).status).toBe(200);
      try {
        expect((await call('GET', '/public/agency', null)).body.inquiriesOpen).toBe(false);
        expect((await send(trip())).status).toBe(403);
        expect((await track(r.body.token)).status).toBe(200);
      } finally {
        await call('PATCH', '/settings', 'admin', { websiteInquiriesEnabled: true });
      }
    });

    it('the airport list needs no login and gives names only', async () => {
      await prisma.airport.upsert({ where: { iataCode: 'ADD' }, update: {}, create: { iataCode: 'ADD', name: 'Bole International Airport', city: 'Addis Ababa', country: 'Ethiopia' } });
      const r = await call('GET', '/public/airports?q=Addis', null);
      expect(r.status).toBe(200);
      expect(Object.keys(r.body[0]).sort()).toEqual(['city', 'country', 'iataCode', 'name']);
      expect((await call('GET', '/public/airports?q=a', null)).status).toBe(400);
    });
  });

  // ───────────── SUP-02, SUP-05 ─────────────

  it('SUP-05: escalation needs a manager and a reason, notifies them and filters the list', async () => {
    const c = await newCustomer('Escalate');
    const made = await call('POST', '/support-cases', 'manager', { customerId: c.id, subject: `${TAG} escalation`, description: 'x', assignedTo: ids.support });
    const go = (escalatedTo: string, reason = 'Customer is at the airport') => call('POST', `/support-cases/${made.body.id}/escalate`, 'support', { escalatedTo, reason });
    expect((await go(ids.finance)).status).toBe(400);
    expect((await go(ids.manager, '')).status).toBe(400);
    const ok = await go(ids.manager);
    expect([200, 201]).toContain(ok.status);
    expect(ok.body).toMatchObject({ escalatedTo: ids.manager, escalationReason: 'Customer is at the airport', escalatee: { id: ids.manager } });
    expect((await call('GET', `/support-cases?escalated=true&q=${TAG}%20escalation`, 'manager')).body.data.map((x: any) => x.id)).toEqual([made.body.id]);
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
    expect(await prisma.userNotification.count({ where: { userId: ids.manager, relatedId: made.body.id } })).toBeGreaterThan(0);
  });

  it('SUP-06 / RPT-09: the times on a case are the times in the support report (TC-SUP-007)', async () => {
    const c = await newCustomer('Times');
    const made = await call('POST', '/support-cases', 'manager', { customerId: c.id, subject: `${TAG} times`, description: 'x', assignedTo: ids.support });
    const path = `/support-cases/${made.body.id}`;
    const opened = new Date('2003-05-05T08:00:00Z'); // a day no other test uses
    const day = '2003-05-05';
    expect((await call('PATCH', `${path}/status`, 'support', { status: 'IN_PROGRESS' })).status).toBe(200);
    expect((await call('PATCH', `${path}/status`, 'support', { status: 'WAITING_FOR_CUSTOMER', reason: 'Which bag?' })).status).toBe(200);
    expect((await call('PATCH', `${path}/status`, 'support', { status: 'RESOLVED' })).status).toBe(400);
    expect((await call('PATCH', `${path}/status`, 'support', { status: 'RESOLVED', resolution: 'Found' })).status).toBe(200);
    // The clock cannot be waited for: move the recorded times to 12 and 60 minutes after opening.
    await prisma.supportCase.update({ where: { id: made.body.id }, data: { createdAt: opened, firstResponseAt: new Date(opened.getTime() + 12 * 60_000), resolvedAt: new Date(opened.getTime() + 60 * 60_000) } });
    expect((await call('GET', path, 'support')).body).toMatchObject({ status: 'RESOLVED', firstResponseMinutes: 12, resolutionTimeMinutes: 60 });
    const report = await call('GET', `/reports/support-performance?from=${day}&to=${day}`, 'manager');
    expect(report.body.totals).toMatchObject({ 'Cases opened': 1, Resolved: 1, 'Average first response (hours)': '0.2', 'Average resolution (hours)': '1.0' });
  });

  it('SUP-04: a public response reaches the customer on Telegram; an internal note never does', async () => {
    const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    const sent: Array<{ to: string; body: string }> = [];
    app.get(ProviderRegistry).register({
      name: 'fake', channel: NotificationChannel.TELEGRAM, isEnabled: () => true, health: async () => ({ ok: true }),
      send: async (m: any) => ({ providerMessageId: String(sent.push({ to: String(m.address), body: m.body })) }),
    } as any);
    const delivery: any = app.get(CustomerDeliveryService);
    delivery.throttle = { acquire: async () => 0 };

    const c = await newCustomer('Answered');
    const chat = await link(c.id);
    const made = await call('POST', '/support-cases', 'manager', { customerId: c.id, subject: `${TAG} answer`, description: 'x', assignedTo: ids.support });
    const note = (body: string, isInternal: boolean) => call('POST', `/support-cases/${made.body.id}/notes`, 'support', { body, isInternal });
    expect((await note('Customer is difficult', true)).status).toBe(201);
    expect((await note('Your new ticket is ready', false)).status).toBe(201);
    await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
    await delivery.processDue(500, new Date(Date.now() + 2000));

    const received = sent.filter((m) => m.to === String(chat.chatId)).map((m) => m.body);
    expect(received.filter((b) => b.includes('Your new ticket is ready'))).toHaveLength(1);
    expect(received.join()).not.toContain('difficult');
    expect(await prisma.notification.count({ where: { customerId: c.id, body: { contains: 'difficult' } } })).toBe(0);
  });

  it('SUP-02: the administrator adds, renames and switches off a category; others may not', async () => {
    const name = `Cat ${TAG}`;
    expect((await call('POST', '/support-cases/categories', 'support', { name })).status).toBe(403);
    const made = await call('POST', '/support-cases/categories', 'admin', { name });
    expect(made.status).toBe(201);
    expect((await call('POST', '/support-cases/categories', 'admin', { name: name.toUpperCase() })).status).toBe(409);
    expect((await call('PATCH', `/support-cases/categories/${made.body.id}`, 'admin', { name: `${name} 2`, isActive: false })).status).toBe(200);
    const offered = (await call('GET', '/support-cases/categories', 'support')).body.data.map((x: any) => x.id);
    expect(offered).not.toContain(made.body.id);
  });

  // ───────────── CUS-07 ─────────────

  it('CUS-07: a merge moves every record, keeps one Telegram link, and only managers may do it', async () => {
    const keep = await newCustomer('Keep');
    const dup = await newCustomer('Duplicate');
    const chat = await link(dup.id);
    const sale = await newSale(dup.id);
    const cs = await call('POST', '/support-cases', 'manager', { customerId: dup.id, subject: 'x case', description: 'x' });
    const body = { targetId: keep.id, sourceId: dup.id };
    expect((await call('POST', '/customers/merge', 'agent', body)).status).toBe(403);
    expect((await call('POST', '/customers/merge', 'manager', { targetId: keep.id, sourceId: keep.id })).status).toBe(400);
    expect([200, 201]).toContain((await call('POST', '/customers/merge', 'manager', body)).status);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).customerId).toBe(keep.id);
    expect((await prisma.supportCase.findUniqueOrThrow({ where: { id: cs.body.id } })).customerId).toBe(keep.id);
    expect((await prisma.telegramChat.findUniqueOrThrow({ where: { id: chat.id } })).customerId).toBe(keep.id);
    expect((await prisma.customer.findUnique({ where: { id: dup.id } }))?.isActive ?? false).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: 'CUSTOMER_MERGED', userId: ids.manager, entityId: { in: [keep.id, dup.id] } } })).toBeGreaterThan(0);
  });

  // ───────────── SEC-05 ─────────────

  it('TPL-01 / TPL-02 / TPL-03: one template per type stays active; unknown placeholders are refused; the preview is the sent text', async () => {
    const others = (await prisma.messageTemplate.findMany({ where: { type: 'SUPPORT_RESPONSE', isActive: true }, select: { id: true } })).map((t) => t.id);
    await prisma.messageTemplate.updateMany({ where: { id: { in: others } }, data: { isActive: false } });
    const own: string[] = [];
    try {
      const add = (body: string) => call('POST', '/templates', 'admin', { type: 'SUPPORT_RESPONSE', name: `${TAG} template`, body });
      expect((await add('Hello {no_such_field}')).status).toBe(400);
      const first = await add('<b>Hello</b> {customer_name}');
      expect(first.status).toBe(201);
      own.push(first.body.id);
      expect((await call('PATCH', `/templates/${own[0]}`, 'admin', { isActive: false })).status).toBe(400);
      expect((await call('DELETE', `/templates/${own[0]}`, 'admin')).status).toBe(400);
      const preview = await call('POST', `/templates/${own[0]}/preview`, 'admin', { sampleData: { customer_name: 'Abebe & Co' } });
      expect(preview.body.rendered).toBe('<b>Hello</b> Abebe &amp; Co');
      own.push((await add('Second {customer_name}')).body.id);
      expect((await call('PATCH', `/templates/${own[0]}`, 'admin', { isActive: false })).status).toBe(200);
    } finally {
      await prisma.messageTemplate.deleteMany({ where: { id: { in: own } } });
      await prisma.messageTemplate.updateMany({ where: { id: { in: others } }, data: { isActive: true } });
    }
  });

  it('TPL: bad template values are refused with a clear message, and the preview follows the same rules as saving', async () => {
    const made = await call('POST', '/templates', 'admin', { type: 'PAYMENT_RECEIPT', name: `${TAG} receipt`, body: 'Paid {amount}' });
    expect(made.status).toBe(201);
    try {
      const patch = async (body: object) => (await call('PATCH', `/templates/${made.body.id}`, 'admin', body)).status;
      for (const bad of [{ name: 'x'.repeat(300) }, { name: ' ' }, { body: '  ' }, { body: 'a'.repeat(3501) }, { body: null }, { isActive: null }, { parseMode: null }]) expect([bad, await patch(bad)]).toEqual([bad, 400]);
      expect((await call('POST', '/templates', 'admin', { type: 'STAFF_EMAIL', name: 'x', body: 'y' })).status).toBe(400);
      const preview = (body: object) => call('POST', '/templates/preview', 'admin', body);
      expect((await preview({ type: 'THANK_YOU', customBody: '<b>{nope}</b>' })).status).toBe(400);
      expect((await preview({ type: 'THANK_YOU', customBody: '<b>never closed' })).status).toBe(400);
      const agency = (await call('GET', '/settings', 'admin')).body;
      expect((await preview({ type: 'THANK_YOU', customBody: '{agency_name}|{agency_phone}', parseMode: 'TEXT' })).body.rendered).toBe(`${agency.agencyName}|${agency.agencyPhone}`);
    } finally {
      await prisma.messageTemplate.delete({ where: { id: made.body.id } });
    }
  });

  it('USR-05: wrong settings are refused; every staff role can read the currencies for its forms', async () => {
    const before = (await call('GET', '/settings', 'admin')).body;
    for (const bad of [{ agencyName: '  ' }, { agencyPhone: 'abc' }, { timezone: 'Mars/Base' }, { defaultCurrency: 'EUR', currencies: ['ETB', 'USD'] }, { currencies: ['USD'], defaultCurrency: 'ETB' }, { agencyLogoUrl: 'http://x' }]) {
      expect([bad, (await call('PATCH', '/settings', 'admin', bad)).status]).toEqual([bad, 400]);
    }
    expect((await call('GET', '/settings', 'admin')).body).toEqual(before);
    for (const who of ['manager', 'agent', 'support', 'finance'] as Who[]) {
      expect((await call('GET', '/settings/currencies', who)).body).toEqual({ defaultCurrency: before.defaultCurrency, currencies: before.currencies });
    }
  });

  it('USR-05: the settings take effect: agency name, default currency, reminder hours and every message switch', async () => {
    const before = (await call('GET', '/settings', 'admin')).body;
    const set = async (patch: object) => expect((await call('PATCH', '/settings', 'admin', patch)).status).toBe(200);
    const { settings, rules } = { settings: app.get(SettingsService), rules: app.get(CustomerMessagesService) };
    const c = await newCustomer('Settings');
    try {
      await set({ agencyName: 'Zebra Tours', defaultCurrency: 'USD', currencies: ['ETB', 'USD'], reminderIntervalsHours: [72, 24, 24, 3] });
      // default currency
      const depart = new Date(Date.now() + 30 * 864e5);
      const sale = await call('POST', '/sales', 'agent', {
        customerId: c.id, pnr: 'ABC123', subtotal: 100,
        segments: [{ airline: 'Ethiopian', flightNo: 'ET600', origin: 'ADD', destination: 'DXB', departAt: depart.toISOString(), arriveAt: new Date(depart.getTime() + 4 * 36e5).toISOString(), travelClass: 'Economy' }],
      });
      expect([sale.status, sale.body.currency]).toEqual([201, 'USD']);
      // reminder hours
      await prisma.sale.update({ where: { id: sale.body.id }, data: { ticketStatus: 'TICKET_ISSUED' } });
      const reminders = async () => {
        await prisma.$transaction(async (tx) => syncDepartureReminders(tx, sale.body.id, await settings.get()));
        const rows = await prisma.notification.findMany({ where: { relatedId: sale.body.id, type: 'PRE_DEPARTURE_REMINDER', status: 'QUEUED' }, orderBy: { scheduledFor: 'asc' } });
        return rows.map((r) => (depart.getTime() - r.scheduledFor!.getTime()) / 36e5);
      };
      expect(await reminders()).toEqual([72, 24, 3]);
      await set({ departureRemindersEnabled: false });
      expect(await reminders()).toEqual([]);
      // switches and name, per message type
      const switches = { THANK_YOU: 'thankYouEnabled', PAYMENT_RECEIPT: 'paymentReceiptsEnabled', PAYMENT_REMINDER: 'paymentRemindersEnabled', BOOKING_UPDATE: 'bookingUpdatesEnabled', SUPPORT_CONFIRMATION: 'supportConfirmationsEnabled', INQUIRY_FOLLOW_UP: 'inquiryFollowUpsEnabled', PRE_DEPARTURE_REMINDER: 'departureRemindersEnabled' } as const;
      let n = 0;
      const send = async (type: keyof typeof switches) => {
        const idempotencyKey = `${TAG}-set-${++n}`;
        await rules.enqueue(prisma, { customerId: c.id, type, body: `Plain text\n\n${AGENCY_NAME}`, idempotencyKey, relatedType: 'customers', relatedId: c.id, createdBy: null });
        return prisma.notification.findFirstOrThrow({ where: { idempotencyKey } });
      };
      for (const [type, key] of Object.entries(switches) as Array<[keyof typeof switches, string]>) {
        await set({ [key]: false });
        expect([type, (await send(type)).error]).toEqual([type, 'DISABLED_IN_SETTINGS']);
        await set({ [key]: true });
        const on = await send(type);
        expect([type, on.error, on.body]).toEqual([type, 'NO_LINKED_CHAT', 'Plain text\n\nZebra Tours']);
      }
      await rules.enqueueEmail(prisma, { customerId: c.id, type: 'WELCOME', template: 'welcome', data: {}, idempotencyKey: `${TAG}-set-mail`, relatedType: 'customers', relatedId: c.id, createdBy: null } as any);
      const mail = await prisma.notification.findFirstOrThrow({ where: { idempotencyKey: `${TAG}-set-mail` } });
      expect(mail.subject).toBe('Welcome to Zebra Tours');
      expect(mail.body).not.toContain(AGENCY_NAME);
    } finally {
      const { telegram: _t, ...rest } = before;
      await set(rest);
    }
  });

  it('USR-05: a message switched off while it waits is not sent', async () => {
    const c = await newCustomer('Switched');
    const row = await prisma.notification.create({ data: { type: 'THANK_YOU', customerId: c.id, chatId: 987654321n, body: 'x', status: 'QUEUED', idempotencyKey: `${TAG}-waiting` } });
    const send = jest.fn();
    const registry: any = { enabled: (ch: string) => (ch === 'TELEGRAM' ? { name: 'fake', channel: ch, send } : undefined) };
    const worker = new CustomerDeliveryService(prisma as any, registry, { get: async () => ({ ...SETTING_DEFAULTS, thankYouEnabled: false }) } as any);
    await (worker as any).deliverOne({ ...row, attempts: 1 }, registry.enabled('TELEGRAM'), new Date(), 'TELEGRAM');
    expect(send).not.toHaveBeenCalled();
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: 'SKIPPED', failureKind: 'DISABLED_IN_SETTINGS' });
  });

  it('USR-05: only the administrator opens the settings; a change is audited with both values', async () => {
    for (const who of ['manager', 'agent', 'support', 'finance'] as Who[]) expect([who, (await call('GET', '/settings', who)).status]).toEqual([who, 403]);
    const before = (await call('GET', '/settings', 'admin')).body;
    expect((await call('PATCH', '/settings', 'admin', { inquiryOverdueHours: before.inquiryOverdueHours + 1 })).status).toBe(200);
    expect((await call('GET', '/settings', 'admin')).body.inquiryOverdueHours).toBe(before.inquiryOverdueHours + 1);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { userId: ids.admin, action: 'SETTINGS_UPDATED' }, orderBy: { createdAt: 'desc' } });
    expect(entry.before).not.toBeNull();
    expect(entry.after).not.toBeNull();
    expect((await call('PATCH', '/settings', 'admin', { inquiryOverdueHours: before.inquiryOverdueHours })).status).toBe(200);
  });

  it('INQ-08: an unanswered inquiry is overdue after the limit, and no longer when the limit is raised (TC-INQ-017)', async () => {
    const c = await newCustomer('Overdue');
    const limit = (await call('GET', '/settings', 'admin')).body.inquiryOverdueHours;
    const setLimit = async (hours: number) => expect((await call('PATCH', '/settings', 'admin', { inquiryOverdueHours: hours })).status).toBe(200);
    const look = async () => {
      const dash = (await call('GET', '/dashboard', 'manager')).body;
      const row = (await call('GET', `/inquiries?customerId=${c.id}`, 'manager')).body.data[0];
      const listed = (await call('GET', `/inquiries?customerId=${c.id}&overdue=true`, 'manager')).body.data.length;
      return { limit: dash.inquiryOverdueHours, count: dash.cards.overdueInquiries as number, flagged: row.isOverdue, listed };
    };
    const made = await call('POST', '/inquiries', 'manager', { customerId: c.id, tripType: 'ONE_WAY', origin: 'ADD', destination: 'NBO', travelDate: new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10), adults: 1, channel: 'phone' });
    expect(made.status).toBe(201);
    await prisma.inquiry.update({ where: { id: made.body.id }, data: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    try {
      await setLimit(2);
      const at2 = await look();
      expect(at2).toMatchObject({ limit: 2, flagged: true, listed: 1 });
      await setLimit(4);
      const at4 = await look();
      expect(at4).toMatchObject({ limit: 4, flagged: false, listed: 0 });
      expect(at4.count).toBeLessThan(at2.count);
    } finally {
      await setLimit(limit);
    }
  });

  it('TG-08 / TG-09: the message history filters by customer, status, type and day; a failed message goes back to the queue', async () => {
    const c = await newCustomer('History');
    const chat = await link(c.id);
    const row = (over: Record<string, unknown>) =>
      prisma.notification.create({ data: { type: 'THANK_YOU', customerId: c.id, chatId: chat.chatId, body: 'x', status: 'SENT', ...over } as any });
    const sent = await row({});
    const failed = await row({ type: 'PRE_DEPARTURE_REMINDER', status: 'FAILED', attempts: 3, error: 'timeout' });
    const old = await row({ createdAt: new Date('2001-02-03T09:00:00Z') });
    const list = async (q: string) => (await call('GET', `/messages?customerId=${c.id}&${q}`, 'manager')).body.data.map((m: any) => m.id).sort();
    expect(await list('')).toEqual([sent.id, failed.id, old.id].sort());
    expect(await list('status=FAILED')).toEqual([failed.id]);
    expect(await list('type=PRE_DEPARTURE_REMINDER')).toEqual([failed.id]);
    expect(await list('from=2001-02-03&to=2001-02-03')).toEqual([old.id]);
    expect((await call('POST', `/integrations/deliveries/customer/${failed.id}/retry`, 'agent')).status).toBe(403);
    expect((await call('POST', `/integrations/deliveries/customer/${failed.id}/retry`, 'manager')).status).toBeLessThan(300);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: failed.id } })).status).toBe('QUEUED');
  });

  it('SAL-09 / SUP-03 / SUP-05: the jobs complete travel, close resolved cases and escalate overdue ones, and leave the rest alone', async () => {
    const { LifecycleService } = await import('./modules/scheduler/lifecycle.service');
    const { SupportSlaService } = await import('./modules/scheduler/support-sla.service');
    const c = await newCustomer('Jobs');
    const daysAgo = (n: number) => new Date(Date.now() - n * 864e5);
    const issued = { ticketStatus: 'TICKET_ISSUED', issuedAt: daysAgo(20), pnr: 'ABC123' };
    const landed = await newSale(c.id, issued, daysAgo(3));
    const future = await newSale(c.id, issued);
    const newCase = async (createdAt: Date, resolvedAt?: Date) => {
      const made = await call('POST', '/support-cases', 'manager', { customerId: c.id, subject: `${TAG} job`, description: 'x' });
      expect(made.status).toBe(201);
      const status = resolvedAt ? 'RESOLVED' : 'OPEN';
      await prisma.$executeRaw`UPDATE support_cases SET created_at = ${createdAt}, resolved_at = ${resolvedAt ?? null}, updated_at = ${resolvedAt ?? createdAt}, status = ${status}::"CaseStatus" WHERE id = ${made.body.id}::uuid`;
      return made.body.id as string;
    };
    const resolvedLongAgo = await newCase(daysAgo(30), daysAgo(8));
    const resolvedNow = await newCase(daysAgo(30), daysAgo(1));
    const overdue = await newCase(new Date('2001-01-01T00:00:00Z'));
    const fresh = await newCase(new Date());
    await app.get(LifecycleService, { strict: false }).run();
    await app.get(SupportSlaService, { strict: false }).autoEscalate();
    const sale = async (id: string) => (await prisma.sale.findUniqueOrThrow({ where: { id } })).ticketStatus;
    expect([await sale(landed.id), await sale(future.id)]).toEqual(['TRAVEL_COMPLETED', 'TICKET_ISSUED']);
    expect(await prisma.auditLog.count({ where: { entityId: landed.id, action: 'STATUS_CHANGE' } })).toBe(1);
    const cs = (id: string) => prisma.supportCase.findUniqueOrThrow({ where: { id } });
    expect([(await cs(resolvedLongAgo)).status, (await cs(resolvedNow)).status]).toEqual(['CLOSED', 'RESOLVED']);
    expect((await cs(overdue)).escalatedTo).not.toBeNull();
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000));
    expect(await prisma.userNotification.count({ where: { userId: (await cs(overdue)).escalatedTo!, relatedId: overdue } })).toBeGreaterThan(0);
    expect((await cs(fresh)).escalatedTo).toBeNull();
  });

  it('SEC-05: editing a user and unlinking Telegram leave one entry each, with before and after', async () => {
    const entries = (entityId: string, actions: string[]) => prisma.auditLog.findMany({ where: { entityId, action: { in: actions } } });
    expect((await call('PATCH', `/users/${ids.agent2}`, 'admin', { name: `${TAG} renamed` })).status).toBe(200);
    const c = await newCustomer('Unlink');
    await link(c.id);
    expect((await call('DELETE', `/customers/${c.id}/telegram-link`, 'manager')).status).toBe(200);
    for (const found of [await entries(ids.agent2, ['UPDATE', 'USER_UPDATED']), await entries(c.id, ['DELETE', 'TELEGRAM_UNLINKED'])]) {
      expect(found).toHaveLength(1);
      expect(found[0].before).toBeTruthy();
      expect(found[0].after).toBeTruthy();
    }
  });

  it('SEC-05: the database refuses to change or delete audit entries', async () => {
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { userId: ids.manager } });
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.allow_audit_maintenance', 'off', true)`;
        await tx.auditLog.update({ where: { id: entry.id }, data: { action: 'FORGED' } });
      }),
    ).rejects.toThrow();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.allow_audit_maintenance', 'off', true)`;
        await tx.auditLog.delete({ where: { id: entry.id } });
      }),
    ).rejects.toThrow();
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: entry.id } })).action).toBe(entry.action);
  });

  // ───────────── TC-E2E-001, TC-NFR-001 ─────────────

  it('TG-06: issuing the tickets in the app leads to one reminder in the customer chat, 24 hours before departure (at once when closer)', async () => {
    const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
    const { CustomerDeliveryService } = await import('./modules/notifications/delivery/customer-delivery.service');
    const sent: Array<{ to: string; body: string }> = [];
    app.get(ProviderRegistry).register({
      name: 'fake', channel: NotificationChannel.TELEGRAM, isEnabled: () => true, health: async () => ({ ok: true }),
      send: async (m: any) => ({ providerMessageId: String(sent.push({ to: String(m.address), body: m.body })) }),
    } as any);
    const delivery: any = app.get(CustomerDeliveryService);
    delivery.throttle = { acquire: async () => 0 };

    const issued = async (departAt: Date) => {
      const c = await newCustomer('Reminded');
      const chat = await link(c.id);
      const s = await newSale(c.id, { pnr: 'ABC123' }, departAt);
      const p = await call('POST', `/sales/${s.id}/payments`, 'finance', { amount: 1000, method: 'CASH' });
      await call('PATCH', `/payments/${p.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' });
      const now = (await call('GET', `/sales/${s.id}`, 'agent')).body;
      const tickets = now.passengers.map((x: any) => ({ passengerId: x.id, ticketNumber: String(chat.chatId).slice(-13).padStart(13, '7') }));
      expect((await call('POST', `/sales/${s.id}/issue-tickets`, 'agent', { version: now.version, tickets })).status).toBeLessThan(300);
      const reminders = async () => (await call('GET', `/sales/${s.id}/reminders`, 'agent')).body.data as any[];
      const received = async () => {
        const row = await prisma.notification.findFirstOrThrow({ where: { relatedId: s.id, type: 'PRE_DEPARTURE_REMINDER' } });
        return sent.filter((m) => m.to === String(chat.chatId) && m.body === row.body).length;
      };
      return { reminders, received };
    };

    const departAt = new Date(Date.now() + 10 * 864e5);
    const far = await issued(departAt);
    expect((await far.reminders()).map((r) => [r.status, new Date(r.scheduledFor).getTime()])).toEqual([['QUEUED', departAt.getTime() - 864e5]]);
    await delivery.processDue(500, new Date(departAt.getTime() - 864e5 - 60_000));
    expect(await far.received()).toBe(0);
    await delivery.processDue(500, new Date(departAt.getTime() - 864e5 + 60_000));
    await delivery.processDue(500, new Date(departAt.getTime() - 864e5 + 120_000));
    expect(await far.received()).toBe(1);
    expect((await far.reminders()).map((r) => r.status)).toEqual(['SENT']);

    const near = await issued(new Date(Date.now() + 10 * 3_600_000));
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    await app.get(DomainEventsDispatcher).processDue(1000, new Date(Date.now() + 1000)); // leave no payment or ticket event for another suite
    await delivery.processDue(500, new Date(Date.now() + 1000));
    expect(await near.received()).toBe(1);
  });

  it("SEC-01: 'abcdefg' is refused wherever a staff password is set; a good one is stored with bcrypt, cost 12 (TC-NFR-001, TC-NFR-002)", async () => {
    const email = `${TAG}-weak@test.local`;
    const create = (temporaryPassword: string) => call('POST', '/users', 'admin', { name: `${TAG} weak`, email, role: 'SALES_AGENT', temporaryPassword });
    expect((await create('abcdefg')).status).toBe(400);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    expect((await create(PASSWORD)).status).toBe(201);
    const stored = () => prisma.user.findUniqueOrThrow({ where: { email } });
    const { id, passwordHash } = await stored();
    expect(passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect((await call('POST', `/users/${id}/reset-password`, 'admin', { temporaryPassword: 'abcdefg' })).status).toBe(400);
    expect((await call('POST', '/auth/change-password', 'agent', { currentPassword: PASSWORD, newPassword: 'abcdefg' })).status).toBe(400);
    expect((await stored()).passwordHash).toBe(passwordHash);
    await prisma.user.update({ where: { id }, data: { isActive: false } });
  });

  it('SEC-01: five wrong passwords lock the account for 15 minutes; then the right password works again', async () => {
    const email = `${TAG}-locked@test.local`;
    const user = await prisma.user.create({ data: { name: `${TAG} locked`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), role: 'SALES_AGENT', isActive: true, mustChangePassword: false } });
    const login = async (password: string) => (await call('POST', '/auth/login', null, { email, password })).status;
    for (let i = 0; i < 5; i++) expect(await login('Wrong#Pass999')).toBe(401);
    expect(await login(PASSWORD)).toBe(403);
    const { lockedUntil } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const minutes = (lockedUntil!.getTime() - Date.now()) / 60_000;
    expect(minutes > 14 && minutes <= 15).toBe(true);
    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(lockedUntil!.getTime() - 15 * 60_000) } }); // 15 minutes pass
    expect(await login(PASSWORD)).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
  });

  it('SEC-01: one address gets the whole sign-in allowance (30 in 5 minutes): an attempt is counted once', async () => {
    const { resetRateLimits } = await import('./common/rate-limit/rate-limit.guard');
    resetRateLimits();
    const tried: number[] = [];
    for (let i = 0; i < 31; i++) tried.push((await call('POST', '/auth/login', null, { email: `${TAG}-nobody@test.local`, password: 'Wrong#Pass999' })).status);
    resetRateLimits();
    expect(tried.indexOf(429)).toBe(30);
  });
});
