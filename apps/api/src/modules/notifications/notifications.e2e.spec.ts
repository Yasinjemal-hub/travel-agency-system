import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { NotificationChannel, PrismaClient, UserNotificationStatus, UserNotificationType, UserRole } from '@prisma/client';
import { NotificationsModule } from './notifications.module';
import { NOTIFICATION_ADAPTERS, NotificationChannelAdapter, NotificationsService } from './notifications.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { MAX_ATTEMPTS } from './notification-rules';

/**
 * Notification Management end to end against a REAL PostgreSQL (opt-in, disposable DB: name contains "bench"/"tmp").
 * Delivery uses fake channel adapters: nothing is ever sent to Telegram or an e-mail server.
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

const TAG = `ntf2e${Date.now().toString(36)}`;

d('Notification Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let svc: NotificationsService;
  let base: string;
  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let customerId: string;

  // Fake Telegram adapter (no EMAIL adapter exists on purpose: those rows must simply wait).
  const sends: Record<string, number> = {};
  const behaviour = { mode: 'ok' as 'ok' | 'fail', delayMs: 0 };
  const telegram: NotificationChannelAdapter = {
    channel: NotificationChannel.TELEGRAM,
    async send(n) {
      sends[n.id] = (sends[n.id] ?? 0) + 1;
      if (behaviour.delayMs) await new Promise((r) => setTimeout(r, behaviour.delayMs));
      if (behaviour.mode === 'fail') throw new Error('Telegram API 502 for abebe@example.com +251911234567');
    },
  };

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const code = (r: { body: any }) => r.body?.error?.code ?? r.body?.code;

  let seq = 0;
  const publish = (over: Record<string, unknown> = {}) =>
    svc.publish({ type: UserNotificationType.NEW_SALE, title: 'New sale', message: 'A sale was created', eventKey: `${TAG}:${++seq}`, userIds: [users.agentA.id], ...over } as any);
  const rowsFor = (eventKey: string) => prisma.userNotification.findMany({ where: { eventKey }, orderBy: { createdAt: 'asc' } });
  const inbox = async (who: U, qs = '') => (await call('GET', `/notifications${qs}`, who)).body;
  const external = async (over: Record<string, unknown> = {}) => {
    const key = `${TAG}:ext:${++seq}`;
    await publish({ eventKey: key, channels: [NotificationChannel.TELEGRAM], ...over });
    return (await rowsFor(key))[0];
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });
    for (const [key, role] of [['admin', UserRole.ADMIN], ['manager', UserRole.MANAGER], ['agentA', UserRole.SALES_AGENT], ['agentB', UserRole.SALES_AGENT], ['finance', UserRole.FINANCE_OFFICER]] as const) {
      const u = await prisma.user.create({ data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive: true, mustChangePassword: false } });
      users[key] = { id: u.id, role };
    }
    const inactive = await prisma.user.create({ data: { name: `${TAG} gone`, email: `${TAG}-gone@test.local`, passwordHash: 'x', role: UserRole.SALES_AGENT, isActive: false, mustChangePassword: false } });
    users.inactive = { id: inactive.id, role: UserRole.SALES_AGENT };
    customerId = (await prisma.customer.create({ data: { fullName: `${TAG} Secret Name`, phone: `+2519${String(Date.now()).slice(-8)}`, email: `${TAG}-cust@example.com` } })).id;

    const mod = await Test.createTestingModule({ imports: [PrismaModule, NotificationsModule], providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(NOTIFICATION_ADAPTERS)
      .useValue([telegram])
      .overrideGuard(JwtAuthGuard)
      .useClass(HeaderJwtGuard)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    svc = app.get(NotificationsService);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(users).map((u) => u.id);
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { eventKey: { startsWith: TAG } }] } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── creation ─────────────────────────

  describe('creation', () => {
    it('creates an in-app notification that is already SENT, unread and unarchived', async () => {
      const key = `${TAG}:basic`;
      const r = await publish({ eventKey: key, customerId, relatedType: 'sale', relatedId: 'abc' });
      expect(r).toEqual({ created: 1, duplicates: 0, recipients: 1 });
      const [n] = await rowsFor(key);
      expect(n).toMatchObject({ userId: users.agentA.id, customerId, channel: 'IN_APP', status: 'SENT', readAt: null, archivedAt: null, relatedType: 'sale', attempts: 0 });
      expect(n.sentAt).not.toBeNull();
    });

    it.each(Object.values(UserNotificationType))('supports the %s event', async (type) => {
      const key = `${TAG}:type:${type}`;
      expect((await publish({ type, eventKey: key })).created).toBe(1);
      expect((await rowsFor(key))[0].type).toBe(type);
    });

    it('fans out by role, skips inactive users and the excluded actor', async () => {
      const key = `${TAG}:fanout`;
      const r = await publish({ eventKey: key, userIds: [users.inactive.id, users.agentB.id], roles: [UserRole.MANAGER, UserRole.FINANCE_OFFICER], excludeUserIds: [users.finance.id] });
      const got = (await rowsFor(key)).map((n) => n.userId);
      // The database may hold other active managers / finance officers: they are legitimate recipients too.
      expect(got).toEqual(expect.arrayContaining([users.agentB.id, users.manager.id]));
      expect(got).not.toContain(users.finance.id); // excluded actor
      expect(got).not.toContain(users.inactive.id); // inactive users are never notified
      const extras = await prisma.user.findMany({ where: { id: { in: got.filter((id) => ![users.agentB.id, users.manager.id].includes(id)) } } });
      expect(extras.every((u) => u.isActive && (u.role === UserRole.MANAGER || u.role === UserRole.FINANCE_OFFICER))).toBe(true);
      expect(r.created).toBe(got.length);
      expect(new Set(got).size).toBe(got.length);
    });

    it('is idempotent: reprocessing the same event creates nothing new', async () => {
      const key = `${TAG}:dup`;
      expect((await publish({ eventKey: key })).created).toBe(1);
      const again = await publish({ eventKey: key });
      expect(again).toMatchObject({ created: 0, duplicates: 1 });
      expect(await rowsFor(key)).toHaveLength(1);
    });

    it('the same event may use a different channel or reach a different user, but never twice on one', async () => {
      const key = `${TAG}:multi`;
      await publish({ eventKey: key, userIds: [users.agentA.id, users.agentB.id], channels: ['IN_APP', 'TELEGRAM'] });
      expect(await rowsFor(key)).toHaveLength(4);
      const again = await publish({ eventKey: key, userIds: [users.agentA.id, users.agentB.id], channels: ['IN_APP', 'TELEGRAM'] });
      expect(again.created).toBe(0);
    });

    it('concurrent processing of one event leaves exactly one row per recipient', async () => {
      const key = `${TAG}:race`;
      const rs = await Promise.all(Array.from({ length: 8 }, () => publish({ eventKey: key })));
      expect(rs.reduce((s, r) => s + r.created, 0)).toBe(1);
      expect(await rowsFor(key)).toHaveLength(1);
    });

    it('keeps personal data out: e-mails and phone numbers are scrubbed, only a customer id is stored', async () => {
      const key = `${TAG}:pii`;
      await publish({ eventKey: key, customerId, title: 'Payment from abebe@example.com', message: 'Customer +251 911 234 567 paid' });
      const [n] = await rowsFor(key);
      expect(n.title).toBe('Payment from [email]');
      expect(n.message).toBe('Customer [phone] paid');
      const shown = await call('GET', `/notifications/${n.id}`, users.agentA);
      const blob = JSON.stringify(shown.body);
      expect(blob).not.toContain('Secret Name');
      expect(blob).not.toContain('example.com');
      const cust = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(blob).not.toContain(cust.phone.replace('+', ''));
      expect(shown.body.customerId).toBe(customerId);
    });

    it('creating external notifications never touches the delivery adapter', async () => {
      const n = await external();
      expect(n).toMatchObject({ channel: 'TELEGRAM', status: 'PENDING', sentAt: null, attempts: 0 });
      expect(sends[n.id]).toBeUndefined();
    });

    it('rejects an empty event key or content, and unknown customers', async () => {
      await expect(publish({ eventKey: '  ' })).rejects.toMatchObject({ response: { code: 'INVALID_EVENT_KEY' } });
      await expect(publish({ title: ' ' })).rejects.toMatchObject({ response: { code: 'INVALID_NOTIFICATION' } });
      await expect(publish({ customerId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow();
    });

    it('creates nothing when there is nobody to notify', async () => {
      expect(await publish({ userIds: [], roles: undefined })).toEqual({ created: 0, duplicates: 0, recipients: 0 });
      expect((await publish({ userIds: [users.inactive.id] })).created).toBe(0);
    });

    it('the database refuses an in-app row that is not SENT', async () => {
      await expect(
        prisma.userNotification.create({ data: { userId: users.agentA.id, type: 'NEW_SALE', title: 't', message: 'm', channel: 'IN_APP', status: 'PENDING', eventKey: `${TAG}:bad` } }),
      ).rejects.toThrow();
    });
  });

  // ───────────────────────── user access ─────────────────────────

  describe('who can see what', () => {
    let a1: string, b1: string;
    beforeAll(async () => {
      const ka = `${TAG}:acc-a`;
      const kb = `${TAG}:acc-b`;
      await publish({ eventKey: ka, userIds: [users.agentA.id], title: 'for A' });
      await publish({ eventKey: kb, userIds: [users.agentB.id], title: 'for B' });
      a1 = (await rowsFor(ka))[0].id;
      b1 = (await rowsFor(kb))[0].id;
    });

    it('unauthenticated requests are refused', async () => {
      expect((await call('GET', '/notifications', null)).status).toBe(403);
      expect((await call('GET', `/notifications/${a1}`, null)).status).toBe(403);
      expect((await call('PATCH', '/notifications/read-all', null)).status).toBe(403);
    });

    it("a user's list contains only their own notifications", async () => {
      const r = await inbox(users.agentA);
      expect(r.data.length).toBeGreaterThan(0);
      expect(r.data.every((n: any) => n.userId === users.agentA.id)).toBe(true);
      expect(r.data.map((n: any) => n.id)).toContain(a1);
      expect(r.data.map((n: any) => n.id)).not.toContain(b1);
    });

    it("another user's notification is a 404, indistinguishable from a missing one", async () => {
      expect((await call('GET', `/notifications/${b1}`, users.agentA)).status).toBe(404);
      expect((await call('GET', '/notifications/00000000-0000-4000-8000-000000000000', users.agentA)).status).toBe(404);
      expect((await call('GET', '/notifications/nope', users.agentA)).status).toBe(400);
    });

    it("non-administrators cannot list someone else's inbox, even by passing userId", async () => {
      for (const who of [users.agentA, users.manager, users.finance]) {
        const r = await call('GET', `/notifications?userId=${users.agentB.id}`, who);
        expect(r.status).toBe(403);
      }
      expect((await call('GET', `/notifications?userId=${users.agentA.id}`, users.agentA)).status).toBe(200); // own id is fine
    });

    it("administrators can read anyone's notifications, with delivery details", async () => {
      const list = await call('GET', `/notifications?userId=${users.agentB.id}`, users.admin);
      expect(list.status).toBe(200);
      expect(list.body.data.map((n: any) => n.id)).toContain(b1);
      const one = await call('GET', `/notifications/${b1}`, users.admin);
      expect(one.status).toBe(200);
      expect(one.body).toHaveProperty('attempts');
      expect((await call('GET', `/notifications/${b1}`, users.agentB)).body).not.toHaveProperty('attempts'); // owners don't see internals
    });

    it("administrators cannot change another user's read state", async () => {
      expect((await call('PATCH', `/notifications/${b1}/read`, users.admin)).status).toBe(404);
      expect((await call('DELETE', `/notifications/${b1}`, users.admin)).status).toBe(404);
      const row = await prisma.userNotification.findUniqueOrThrow({ where: { id: b1 } });
      expect(row.readAt).toBeNull();
      expect(row.archivedAt).toBeNull();
    });

    it("nobody can mark, archive or read-all another user's notifications", async () => {
      expect((await call('PATCH', `/notifications/${b1}/read`, users.agentA)).status).toBe(404);
      expect((await call('DELETE', `/notifications/${b1}`, users.agentA)).status).toBe(404);
      await call('PATCH', '/notifications/read-all', users.agentA);
      const row = await prisma.userNotification.findUniqueOrThrow({ where: { id: b1 } });
      expect(row.readAt).toBeNull();
    });
  });

  // ───────────────────────── read status & filtering ─────────────────────────

  describe('read status, archive, filters and paging', () => {
    const fresh = async () => {
      const u = await prisma.user.create({ data: { name: `${TAG} fresh`, email: `${TAG}-fresh${++seq}@test.local`, passwordHash: 'x', role: UserRole.SALES_AGENT, isActive: true, mustChangePassword: false } });
      users[`fresh${seq}`] = { id: u.id, role: UserRole.SALES_AGENT };
      return users[`fresh${seq}`];
    };
    const give = async (u: U, n: number, type: UserNotificationType = 'NEW_SALE') => {
      for (let i = 0; i < n; i++) await publish({ userIds: [u.id], type, title: `n${i}` });
    };

    it('marks one notification read (idempotent: readAt is not rewritten) and updates the unread count', async () => {
      const u = await fresh();
      await give(u, 3);
      const first = (await inbox(u)).data[0];
      expect((await inbox(u)).unreadCount).toBe(3);
      const r1 = await call('PATCH', `/notifications/${first.id}/read`, u);
      expect(r1.status).toBe(200);
      expect(r1.body.readAt).not.toBeNull();
      await new Promise((r) => setTimeout(r, 30));
      const r2 = await call('PATCH', `/notifications/${first.id}/read`, u);
      expect(r2.body.readAt).toBe(r1.body.readAt);
      expect((await inbox(u)).unreadCount).toBe(2);
    });

    it('marks everything read and reports how many changed; a second call changes nothing', async () => {
      const u = await fresh();
      await give(u, 4);
      expect((await call('PATCH', '/notifications/read-all', u)).body).toEqual({ updated: 4 });
      expect((await call('PATCH', '/notifications/read-all', u)).body).toEqual({ updated: 0 });
      expect((await inbox(u)).unreadCount).toBe(0);
    });

    it('read-all only touches the caller', async () => {
      const u = await fresh();
      const other = await fresh();
      await give(u, 2);
      await give(other, 2);
      await call('PATCH', '/notifications/read-all', u);
      expect((await inbox(other)).unreadCount).toBe(2);
    });

    it('archiving hides a notification from the inbox but keeps it retrievable', async () => {
      const u = await fresh();
      await give(u, 2);
      const [a, b] = (await inbox(u)).data;
      const del = await call('DELETE', `/notifications/${a.id}`, u);
      expect(del.status).toBe(200);
      expect(del.body.archivedAt).not.toBeNull();
      expect((await inbox(u)).data.map((n: any) => n.id)).toEqual([b.id]);
      expect((await inbox(u)).unreadCount).toBe(1);
      expect((await inbox(u, '?includeArchived=true')).data).toHaveLength(2);
      expect((await call('GET', `/notifications/${a.id}`, u)).status).toBe(200);
    });

    it('filters by type, unread/read and channel; defaults to the in-app channel', async () => {
      const u = await fresh();
      await give(u, 2, 'NEW_SALE');
      await give(u, 1, 'REFUND_ISSUED');
      await publish({ userIds: [u.id], channels: ['TELEGRAM'] });
      expect((await inbox(u)).total).toBe(3); // the Telegram delivery record is not part of the inbox
      expect((await inbox(u, '?type=REFUND_ISSUED')).total).toBe(1);
      expect((await inbox(u, '?channel=TELEGRAM')).total).toBe(1);
      expect((await inbox(u, '?channel=TELEGRAM&status=PENDING')).total).toBe(1);
      expect((await inbox(u, '?channel=TELEGRAM&status=SENT')).total).toBe(0);
      const refund = (await inbox(u, '?type=REFUND_ISSUED')).data[0];
      await call('PATCH', `/notifications/${refund.id}/read`, u);
      expect((await inbox(u, '?unread=true')).total).toBe(2);
      expect((await inbox(u, '?unread=false')).total).toBe(1);
      expect((await inbox(u, '?unread=false&type=NEW_SALE')).total).toBe(0);
    });

    it('paginates newest first with a stable order and reports totals', async () => {
      const u = await fresh();
      await give(u, 5);
      const p1 = await inbox(u, '?page=1&pageSize=2');
      const p2 = await inbox(u, '?page=2&pageSize=2');
      const p3 = await inbox(u, '?page=3&pageSize=2');
      expect(p1).toMatchObject({ total: 5, page: 1, pageSize: 2 });
      expect([p1, p2, p3].map((p) => p.data.length)).toEqual([2, 2, 1]);
      const ids = [...p1.data, ...p2.data, ...p3.data].map((n: any) => n.id);
      expect(new Set(ids).size).toBe(5);
      const times = [...p1.data, ...p2.data, ...p3.data].map((n: any) => new Date(n.createdAt).getTime());
      expect(times).toEqual([...times].sort((x, y) => y - x));
      expect((await inbox(u, '?page=9&pageSize=2')).data).toEqual([]);
    });

    it('rejects bad query values with 400 (including "false" being read as a real false)', async () => {
      const u = await fresh();
      for (const qs of ['?type=NOPE', '?channel=SMS', '?page=0', '?pageSize=101', '?userId=x', '?unread=maybe', '?bogus=1']) {
        expect((await call('GET', `/notifications${qs}`, u)).status).toBe(400);
      }
      await give(u, 1);
      expect((await inbox(u, '?unread=false')).total).toBe(0); // not coerced to true
    });
  });

  // ───────────────────────── delivery status & retry ─────────────────────────

  describe('external delivery, failures and retry', () => {
    // Since Phase 4.3 an external copy is only sent while its user has that channel switched on for the type (otherwise
    // it is CANCELLED as OPT_OUT, covered in phase4.e2e). These recipients have opted in, as a real user would.
    beforeAll(async () => {
      await prisma.notificationPreference.createMany({
        data: [users.agentA, users.agentB].map((u) => ({ userId: u.id, type: UserNotificationType.NEW_SALE, channel: NotificationChannel.TELEGRAM, enabled: true })),
        skipDuplicates: true,
      });
    });

    beforeEach(() => {
      behaviour.mode = 'ok';
      behaviour.delayMs = 0;
    });
    const row = (id: string) => prisma.userNotification.findUniqueOrThrow({ where: { id } });
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

    it('delivers a pending notification: SENT, one attempt, sentAt recorded', async () => {
      const n = await external();
      const r = await svc.processDue(500);
      expect(r.sent).toBeGreaterThanOrEqual(1);
      expect(await row(n.id)).toMatchObject({ status: 'SENT', attempts: 1, lastError: null, nextAttemptAt: null });
      expect((await row(n.id)).sentAt).not.toBeNull();
      expect(sends[n.id]).toBe(1);
      await svc.processDue(500);
      expect(sends[n.id]).toBe(1); // never sent twice
    });

    it('records a failed attempt (scrubbed error, attempt count) and schedules a backed-off retry', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      await svc.processDue(500);
      const f = await row(n.id);
      expect(f.status).toBe('FAILED');
      expect(f.attempts).toBe(1);
      expect(f.lastError).toContain('Telegram API 502');
      expect(f.lastError).not.toContain('abebe@example.com');
      expect(f.lastError).not.toContain('251911234567');
      expect(f.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 60_000);
      // not due yet -> not retried
      await svc.processDue(500);
      expect(sends[n.id]).toBe(1);
    });

    it('retries automatically once the backoff has passed and succeeds when the channel recovers', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      await svc.processDue(500);
      behaviour.mode = 'ok';
      await svc.processDue(500, later(3));
      expect(await row(n.id)).toMatchObject({ status: 'SENT', attempts: 2, lastError: null, nextAttemptAt: null });
    });

    it('stops after the retry budget: the notification stays FAILED with no next attempt', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await svc.processDue(500, later(10 + i * 60));
      const f = await row(n.id);
      expect(f).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS, nextAttemptAt: null });
      expect(sends[n.id]).toBe(MAX_ATTEMPTS);
    });

    it('an administrator can retry a permanently failed notification, which resets it and delivers', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      for (let i = 0; i < MAX_ATTEMPTS; i++) await svc.processDue(500, later(10 + i * 60));
      expect((await row(n.id)).status).toBe('FAILED');
      behaviour.mode = 'ok';
      const r = await call('POST', `/notifications/${n.id}/retry`, users.admin);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ status: 'SENT', attempts: 1, lastError: null });
    });

    it('a manual retry that fails again is recorded as a fresh failed attempt', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      await svc.processDue(500);
      const r = await call('POST', `/notifications/${n.id}/retry`, users.admin);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ status: 'FAILED', attempts: 1 });
      expect(r.body.lastError).toContain('Telegram API 502');
    });

    it('only administrators may retry; only failed external notifications are retryable', async () => {
      behaviour.mode = 'fail';
      const n = await external();
      await svc.processDue(500);
      for (const who of [users.agentA, users.manager, users.finance]) expect((await call('POST', `/notifications/${n.id}/retry`, who)).status).toBe(403);
      expect((await call('POST', `/notifications/${n.id}/retry`, null)).status).toBe(403);
      expect((await row(n.id)).status).toBe('FAILED');

      const inApp = (await rowsFor((await publish().then(() => `${TAG}:${seq}`))))[0];
      const r1 = await call('POST', `/notifications/${inApp.id}/retry`, users.admin);
      expect(r1.status).toBe(409);
      expect(code(r1)).toBe('NOT_RETRYABLE');
      behaviour.mode = 'ok';
      const sent = await external();
      await svc.processDue(500);
      expect(code(await call('POST', `/notifications/${sent.id}/retry`, users.admin))).toBe('NOT_RETRYABLE');
      expect((await call('POST', '/notifications/00000000-0000-4000-8000-000000000000/retry', users.admin)).status).toBe(404);
    });

    it('concurrent workers never send the same notification twice', async () => {
      behaviour.delayMs = 150;
      const ns = await Promise.all(Array.from({ length: 4 }, () => external()));
      await Promise.all([svc.processDue(500), svc.processDue(500), svc.processDue(500)]);
      for (const n of ns) {
        expect(sends[n.id]).toBe(1);
        expect(await row(n.id)).toMatchObject({ status: 'SENT', attempts: 1 });
      }
    });

    it('a channel without an adapter is left untouched (e-mail rows simply wait)', async () => {
      const key = `${TAG}:email:${++seq}`;
      await publish({ eventKey: key, channels: ['EMAIL'] });
      await svc.processDue(500, later(10_000));
      expect((await rowsFor(key))[0]).toMatchObject({ channel: 'EMAIL', status: 'PENDING', attempts: 0 });
    });

    it('recovers a notification abandoned in PROCESSING by a crashed worker', async () => {
      const n = await external();
      await prisma.userNotification.update({ where: { id: n.id }, data: { status: UserNotificationStatus.PROCESSING, attempts: 1 } });
      await prisma.$executeRaw`UPDATE user_notifications SET updated_at = now() - interval '30 minutes' WHERE id = ${n.id}::uuid`;
      await svc.processDue(500);
      expect(await row(n.id)).toMatchObject({ status: 'SENT', attempts: 2 });
    });

    it('failed deliveries are visible to the admin with details, and the owner sees only the status', async () => {
      behaviour.mode = 'fail';
      const n = await external({ userIds: [users.agentB.id] });
      await svc.processDue(500);
      const owner = await call('GET', `/notifications/${n.id}`, users.agentB);
      expect(owner.body.status).toBe('FAILED');
      expect(owner.body).not.toHaveProperty('lastError');
      const admin = await call('GET', `/notifications/${n.id}`, users.admin);
      expect(admin.body.lastError).toContain('Telegram API 502');
      const failedList = await call('GET', `/notifications?userId=${users.agentB.id}&channel=TELEGRAM&status=FAILED`, users.admin);
      expect(failedList.body.data.map((x: any) => x.id)).toContain(n.id);
    });
  });
});
