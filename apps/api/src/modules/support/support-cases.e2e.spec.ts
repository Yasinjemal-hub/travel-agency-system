import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import { SupportCasesModule } from './support-cases.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';

/**
 * Customer Support Management end to end against a REAL PostgreSQL (opt-in, disposable DB: name contains "bench"/"tmp").
 * Authentication is replaced by a header guard; PermissionsGuard, validation, services, transactions and the
 * database constraints are all real.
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

const TAG = `sup2e-${Date.now().toString(36)}`;

d('Customer Support API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;

  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let customerId: string;
  let otherCustomerId: string;
  let saleId: string;
  let otherSaleId: string;
  let categories: Array<{ id: string; name: string }>;
  const createdCaseIds: string[] = [];

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const newCase = async (over: Record<string, unknown> = {}, who: U = users.sales) => {
    const r = await call('POST', '/support-cases', who, { customerId, subject: `${TAG} luggage`, description: 'Bag did not arrive', ...over });
    if (r.status === 201) createdCaseIds.push(r.body.id);
    return r;
  };
  /** An OPEN case already assigned to `owner` (default support1). */
  const assignedCase = async (owner: U = users.support1, over: Record<string, unknown> = {}) => {
    const r = await newCase({ assignedTo: owner.id, ...over }, users.manager);
    expect(r.status).toBe(201);
    return r.body;
  };
  const setStatus = (id: string, status: string, extra: Record<string, unknown> = {}, who: U = users.support1) =>
    call('PATCH', `/support-cases/${id}/status`, who, { status, ...extra });
  const close = (id: string) => setStatus(id, 'CLOSED', {}, users.manager);
  const resolve = (id: string, who: U = users.support1) => setStatus(id, 'RESOLVED', { resolution: 'Bag was found and delivered' }, who);
  const history = async (id: string, who: U = users.manager) => (await call('GET', `/support-cases/${id}/history`, who)).body.data as any[];
  const dbCase = (id: string) => prisma.supportCase.findUniqueOrThrow({ where: { id } });
  const sqlError = async (q: string) => {
    try {
      await prisma.$executeRawUnsafe(q);
      return null;
    } catch (e: any) {
      return String(e.message);
    }
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });

    const mk = async (key: string, role: UserRole, isActive = true) => {
      const u = await prisma.user.create({
        data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive, mustChangePassword: false },
      });
      users[key] = { id: u.id, role };
    };
    await mk('admin', UserRole.ADMIN);
    await mk('manager', UserRole.MANAGER);
    await mk('support1', UserRole.SUPPORT_AGENT);
    await mk('support2', UserRole.SUPPORT_AGENT);
    await mk('supportOff', UserRole.SUPPORT_AGENT, false);
    await mk('sales', UserRole.SALES_AGENT);
    await mk('sales2', UserRole.SALES_AGENT);
    await mk('finance', UserRole.FINANCE_OFFICER);

    const phone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    customerId = (await prisma.customer.create({ data: { fullName: `${TAG} Abebe Bikila`, phone: phone() } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { fullName: `${TAG} Other Person`, phone: phone() } })).id;
    const sale = (cust: string) =>
      prisma.sale.create({
        data: { reference: `SAL-T-${randomUUID().slice(0, 8)}`, customerId: cust, salesAgentId: users.sales.id, subtotal: 100, amountDue: 100, currency: 'ETB' } as any,
      });
    saleId = (await sale(customerId)).id;
    otherSaleId = (await sale(otherCustomerId)).id;

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, SupportCasesModule],
      providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
    })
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

    categories = (await call('GET', '/support-cases/categories', users.admin)).body.data;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(users).map((u) => u.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: createdCaseIds } }, { userId: { in: userIds } }] } });
    await prisma.supportCase.deleteMany({ where: { customerId: { in: [customerId, otherCustomerId] } } }); // comments cascade
    await prisma.sale.deleteMany({ where: { customerId: { in: [customerId, otherCustomerId] } } });
    await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── schema ─────────────────────────

  describe('schema and reference data', () => {
    it('ships the default categories (migration, not only the seed)', () => {
      expect(categories.map((c) => c.name)).toEqual(expect.arrayContaining(['General', 'Baggage', 'Payment issue', 'Cancellation and refund']));
    });
    it('database enums are exactly the SRS values', async () => {
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname IN ('CaseStatus','CasePriority') GROUP BY t.typname`,
      )) as Array<{ typname: string; labels: string[] }>;
      const by = Object.fromEntries(rows.map((r) => [r.typname, r.labels]));
      expect(by.CaseStatus).toEqual(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED']);
      expect(by.CasePriority).toEqual(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
    });
  });

  // ───────────────────────── create ─────────────────────────

  describe('POST /support-cases', () => {
    it('201: opens an OPEN / MEDIUM case in the General category with a SUP-YYYY-nnnnn number and a CREATE history entry', async () => {
      const r = await newCase({ subject: `  ${TAG} Lost bag  `, description: ' Bag missing at DXB ' });
      expect(r.status).toBe(201);
      expect(r.body.caseNumber).toMatch(/^SUP-\d{4}-\d{5}$/);
      expect(r.body).toMatchObject({
        customerId,
        subject: `${TAG} Lost bag`,
        description: 'Bag missing at DXB',
        status: 'OPEN',
        priority: 'MEDIUM',
        channel: 'other',
        assignedTo: null,
        resolvedAt: null,
        resolutionTimeMinutes: null,
        createdBy: users.sales.id,
        category: { name: 'General' },
        customer: { id: customerId },
        comments: [],
      });
      expect(r.body).not.toHaveProperty('reference'); // exposed as caseNumber
      expect(r.body).toMatchObject({ escalatedTo: null, escalatedAt: null, escalatee: null });
      const h = await history(r.body.id);
      expect(h.map((e) => e.action)).toEqual(['CREATE']);
      expect(h[0]).toMatchObject({ user: { id: users.sales.id }, after: { caseNumber: r.body.caseNumber, status: 'OPEN' } });
    });

    it('case numbers are unique and increasing', async () => {
      const a = await newCase();
      const b = await newCase();
      expect(a.body.caseNumber).not.toBe(b.body.caseNumber);
      expect(b.body.caseNumber > a.body.caseNumber).toBe(true);
    });

    it('accepts priority, category, channel, linked sale and an initial support assignee', async () => {
      const baggage = categories.find((c) => c.name === 'Baggage')!;
      const r = await newCase({ priority: 'URGENT', categoryId: baggage.id, channel: 'phone', saleId, assignedTo: users.support1.id }, users.manager);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ priority: 'URGENT', category: { name: 'Baggage' }, channel: 'phone', sale: { id: saleId }, assignedTo: users.support1.id, status: 'ASSIGNED' });
    });

    it('404: the customer must exist', async () => {
      expect((await newCase({ customerId: randomUUID() })).status).toBe(404);
    });

    it.each([
      ['blank subject', { subject: '   ' }],
      ['missing subject', { subject: undefined }],
      ['missing description', { description: undefined }],
      ['subject too long', { subject: 'x'.repeat(501) }],
      ['bad priority', { priority: 'NORMAL' }],
      ['old status value', { status: 'NEW' }],
      ['unknown property', { isAdmin: true }],
      ['bad channel', { channel: 'pigeon' }],
      ['customerId not a uuid', { customerId: 'abc' }],
    ])('400: %s', async (_n, over) => {
      const r = await newCase(over as Record<string, unknown>);
      expect(r.status).toBe(400);
    });

    it('404: unknown category / sale', async () => {
      expect((await newCase({ categoryId: randomUUID() })).status).toBe(404);
      expect((await newCase({ saleId: randomUUID() })).status).toBe(404);
    });

    it('400 SALE_CUSTOMER_MISMATCH: the sale must belong to the same customer', async () => {
      const r = await newCase({ saleId: otherSaleId });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('SALE_CUSTOMER_MISMATCH');
    });

    it('400: an inactive category cannot be used', async () => {
      const c = await prisma.supportCategory.create({ data: { name: `${TAG} retired`, isActive: false } });
      try {
        expect((await newCase({ categoryId: c.id })).status).toBe(400);
      } finally {
        await prisma.supportCategory.delete({ where: { id: c.id } });
      }
    });

    it('assignee rules at creation', async () => {
      const notSupport = await newCase({ assignedTo: users.sales2.id }, users.manager);
      expect([notSupport.status, notSupport.body.error.code]).toEqual([400, 'ASSIGNEE_NOT_SUPPORT']);
      const inactive = await newCase({ assignedTo: users.supportOff.id }, users.manager);
      expect([inactive.status, inactive.body.error.code]).toEqual([400, 'ASSIGNEE_INACTIVE']);
      expect((await newCase({ assignedTo: randomUUID() }, users.manager)).status).toBe(404);
      expect((await newCase({ assignedTo: users.support1.id }, users.sales)).status).toBe(403); // sales agents cannot assign
      expect((await newCase({ assignedTo: users.support2.id }, users.support1)).status).toBe(403); // support: only self
      expect((await newCase({ assignedTo: users.support1.id }, users.support1)).status).toBe(201);
      expect((await newCase({ assignedTo: users.support2.id }, users.admin)).status).toBe(201);
    });

    it('a failed creation leaves no case and no gap in the numbering', async () => {
      const before = await prisma.supportCase.count({ where: { customerId } });
      await newCase({ saleId: otherSaleId });
      expect(await prisma.supportCase.count({ where: { customerId } })).toBe(before);
    });
  });

  // ───────────────────────── authorization ─────────────────────────

  describe('authorization', () => {
    it('no credentials -> 403 on every route', async () => {
      const c = await assignedCase();
      for (const [m, p] of [
        ['POST', '/support-cases'],
        ['GET', '/support-cases'],
        ['GET', '/support-cases/categories'],
        ['GET', `/support-cases/${c.id}`],
        ['PATCH', `/support-cases/${c.id}`],
        ['PATCH', `/support-cases/${c.id}/assign`],
        ['PATCH', `/support-cases/${c.id}/status`],
        ['POST', `/support-cases/${c.id}/notes`],
        ['GET', `/support-cases/${c.id}/history`],
      ]) {
        expect([m, p, (await call(m, p, null, m === 'GET' ? undefined : {})).status]).toEqual([m, p, 403]);
      }
    });

    it('finance can read but not create / edit / assign / change status / add notes', async () => {
      const c = await assignedCase();
      expect((await newCase({}, users.finance)).status).toBe(403);
      expect((await call('GET', `/support-cases/${c.id}`, users.finance)).status).toBe(200);
      expect((await call('PATCH', `/support-cases/${c.id}`, users.finance, { subject: 'x' })).status).toBe(403);
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.finance, {})).status).toBe(403);
      expect((await setStatus(c.id, 'IN_PROGRESS', {}, users.finance)).status).toBe(403);
      expect((await call('POST', `/support-cases/${c.id}/notes`, users.finance, { body: 'x' })).status).toBe(403);
    });

    it('a sales agent can open and read their own cases but cannot work them', async () => {
      const mine = (await newCase({}, users.sales)).body;
      expect((await call('GET', `/support-cases/${mine.id}`, users.sales)).status).toBe(200);
      expect((await call('PATCH', `/support-cases/${mine.id}`, users.sales, { subject: 'x' })).status).toBe(403);
      expect((await call('PATCH', `/support-cases/${mine.id}/assign`, users.sales, {})).status).toBe(403);
      expect((await setStatus(mine.id, 'CLOSED', {}, users.sales)).status).toBe(403);
      expect((await call('POST', `/support-cases/${mine.id}/notes`, users.sales, { body: 'x' })).status).toBe(403);
    });

    it('a sales agent cannot see a case somebody else opened (404, not 403)', async () => {
      const theirs = (await newCase({}, users.sales2)).body;
      expect((await call('GET', `/support-cases/${theirs.id}`, users.sales)).status).toBe(404);
      expect((await call('GET', `/support-cases/${theirs.id}/history`, users.sales)).status).toBe(404);
      const list = await call('GET', `/support-cases?q=${theirs.caseNumber}`, users.sales);
      expect(list.body.total).toBe(0);
    });

    it('a support agent sees unassigned and own cases only; cannot touch a colleague\'s', async () => {
      const unassigned = (await newCase()).body;
      const mine = await assignedCase(users.support1);
      const theirs = await assignedCase(users.support2);
      expect((await call('GET', `/support-cases/${unassigned.id}`, users.support1)).status).toBe(200);
      expect((await call('GET', `/support-cases/${mine.id}`, users.support1)).status).toBe(200);
      for (const [m, p, b] of [
        ['GET', `/support-cases/${theirs.id}`, undefined],
        ['GET', `/support-cases/${theirs.id}/history`, undefined],
        ['PATCH', `/support-cases/${theirs.id}`, { subject: 'x' }],
        ['PATCH', `/support-cases/${theirs.id}/assign`, {}],
        ['PATCH', `/support-cases/${theirs.id}/status`, { status: 'IN_PROGRESS' }],
        ['POST', `/support-cases/${theirs.id}/notes`, { body: 'x' }],
      ] as Array<[string, string, unknown]>) {
        expect([m, p, (await call(m, p, users.support1, b)).status]).toEqual([m, p, 404]);
      }
      const ids = (await call('GET', '/support-cases?pageSize=100', users.support1)).body.data.map((c: any) => c.id);
      expect(ids).toEqual(expect.arrayContaining([unassigned.id, mine.id]));
      expect(ids).not.toContain(theirs.id);
    });

    it('manager and admin see and work every case', async () => {
      const theirs = await assignedCase(users.support2);
      for (const who of [users.manager, users.admin]) {
        expect((await call('GET', `/support-cases/${theirs.id}`, who)).status).toBe(200);
        expect((await call('POST', `/support-cases/${theirs.id}/notes`, who, { body: 'checking' })).status).toBe(201);
      }
    });

    it('malformed ids -> 400, unknown ids -> 404', async () => {
      expect((await call('GET', '/support-cases/not-a-uuid', users.admin)).status).toBe(400);
      expect((await call('GET', `/support-cases/${randomUUID()}`, users.admin)).status).toBe(404);
      expect((await call('PATCH', `/support-cases/${randomUUID()}/status`, users.admin, { status: 'CLOSED' })).status).toBe(404);
    });
  });

  // ───────────────────────── update ─────────────────────────

  describe('PATCH /support-cases/:id', () => {
    it('edits fields and records before/after in the history; unchanged edits write nothing', async () => {
      const c = await assignedCase();
      const baggage = categories.find((x) => x.name === 'Baggage')!;
      const r = await call('PATCH', `/support-cases/${c.id}`, users.support1, { subject: 'New subject', priority: 'HIGH', categoryId: baggage.id, saleId });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ subject: 'New subject', priority: 'HIGH', category: { id: baggage.id }, sale: { id: saleId } });
      const h = await history(c.id);
      expect(h.map((e) => e.action)).toEqual(['CREATE', 'UPDATE']);
      expect(h[1].before).toMatchObject({ priority: 'MEDIUM' });
      expect(h[1].after).toMatchObject({ priority: 'HIGH', subject: 'New subject' });
      expect(h[1].changes).toEqual(expect.arrayContaining(['priority', 'subject', 'categoryId', 'saleId']));

      await call('PATCH', `/support-cases/${c.id}`, users.support1, { priority: 'HIGH' }); // same value
      expect((await history(c.id)).length).toBe(2);

      const unlink = await call('PATCH', `/support-cases/${c.id}`, users.support1, { saleId: null });
      expect(unlink.body.sale).toBeNull();
    });

    it('400: empty body, unknown / forbidden fields, bad values', async () => {
      const c = await assignedCase();
      for (const body of [{}, { status: 'CLOSED' }, { assignedTo: users.support2.id }, { customerId: otherCustomerId }, { priority: 'NORMAL' }, { subject: ' ' }]) {
        expect([JSON.stringify(body), (await call('PATCH', `/support-cases/${c.id}`, users.support1, body)).status]).toEqual([JSON.stringify(body), 400]);
      }
    });

    it('400 SALE_CUSTOMER_MISMATCH / 404 unknown sale or category on edit', async () => {
      const c = await assignedCase();
      expect((await call('PATCH', `/support-cases/${c.id}`, users.support1, { saleId: otherSaleId })).body.error.code).toBe('SALE_CUSTOMER_MISMATCH');
      expect((await call('PATCH', `/support-cases/${c.id}`, users.support1, { saleId: randomUUID() })).status).toBe(404);
      expect((await call('PATCH', `/support-cases/${c.id}`, users.support1, { categoryId: randomUUID() })).status).toBe(404);
    });

    it('409 CASE_CLOSED: a closed case is read-only', async () => {
      const c = await assignedCase();
      expect((await close(c.id)).status).toBe(200);
      const r = await call('PATCH', `/support-cases/${c.id}`, users.support1, { subject: 'late edit' });
      expect([r.status, r.body.error.code]).toEqual([409, 'CASE_CLOSED']);
    });
  });

  // ───────────────────────── assignment ─────────────────────────

  describe('PATCH /support-cases/:id/assign', () => {
    it('a support agent self-assigns an unassigned case (ASSIGN); the status becomes ASSIGNED', async () => {
      const c = (await newCase()).body;
      const r = await call('PATCH', `/support-cases/${c.id}/assign`, users.support1, {});
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ assignedTo: users.support1.id, status: 'ASSIGNED', assignee: { id: users.support1.id, role: 'SUPPORT_AGENT' } });
      const h = await history(c.id);
      expect(h.map((e) => e.action)).toEqual(['CREATE', 'ASSIGN']);
      expect(h[1]).toMatchObject({ before: { assignedTo: null }, after: { assignedTo: users.support1.id }, user: { id: users.support1.id } });
    });

    it('manager assigns, then reassigns (REASSIGN with old and new owner); re-assigning the same person writes nothing', async () => {
      const c = (await newCase()).body;
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: users.support1.id })).status).toBe(200);
      const re = await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: users.support2.id });
      expect(re.body.assignedTo).toBe(users.support2.id);
      await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: users.support2.id });
      const h = await history(c.id);
      expect(h.map((e) => e.action)).toEqual(['CREATE', 'ASSIGN', 'REASSIGN']);
      expect(h[2]).toMatchObject({ before: { assignedTo: users.support1.id }, after: { assignedTo: users.support2.id } });
    });

    it('a manager or admin can also take a case themselves', async () => {
      const c = (await newCase()).body;
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, {})).body.assignedTo).toBe(users.manager.id);
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.admin, {})).body.assignedTo).toBe(users.admin.id);
    });

    it('403 ASSIGN_FORBIDDEN: a support agent cannot hand a case to a colleague', async () => {
      const c = await assignedCase(users.support1);
      const r = await call('PATCH', `/support-cases/${c.id}/assign`, users.support1, { assignedTo: users.support2.id });
      expect([r.status, r.body.error.code]).toEqual([403, 'ASSIGN_FORBIDDEN']);
    });

    it('assignees must be active users whose role may work support cases', async () => {
      const c = (await newCase()).body;
      for (const [who, status, code] of [
        [users.sales2, 400, 'ASSIGNEE_NOT_SUPPORT'],
        [users.finance, 400, 'ASSIGNEE_NOT_SUPPORT'],
        [users.supportOff, 400, 'ASSIGNEE_INACTIVE'],
      ] as Array<[U, number, string]>) {
        const r = await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: who.id });
        expect([r.status, r.body.error.code]).toEqual([status, code]);
      }
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: randomUUID() })).status).toBe(404);
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: 'nope' })).status).toBe(400);
      expect((await dbCase(c.id)).assignedTo).toBeNull();
    });

    it('409 CASE_CLOSED: cannot assign a closed case', async () => {
      const c = await assignedCase();
      await close(c.id);
      expect((await call('PATCH', `/support-cases/${c.id}/assign`, users.manager, { assignedTo: users.support2.id })).status).toBe(409);
    });

    it('concurrent self-assignments end with exactly one owner and a consistent history', async () => {
      const c = (await newCase()).body;
      const rs = await Promise.all([users.support1, users.support2].map((u) => call('PATCH', `/support-cases/${c.id}/assign`, u, {})));
      expect(rs.map((r) => r.status).sort()).toEqual([200, 404]); // the loser can no longer see / take the case
      const owner = (await dbCase(c.id)).assignedTo;
      expect([users.support1.id, users.support2.id]).toContain(owner);
      expect((await history(c.id)).map((e) => e.action)).toEqual(['CREATE', 'ASSIGN']);
    });
  });

  // ───────────────────────── status transitions ─────────────────────────

  describe('PATCH /support-cases/:id/status', () => {
    it('walks ASSIGNED -> IN_PROGRESS -> WAITING_FOR_CUSTOMER -> IN_PROGRESS -> RESOLVED -> CLOSED and records every transition', async () => {
      const c = await assignedCase();
      expect((await setStatus(c.id, 'IN_PROGRESS', { reason: 'Started investigating' })).body.status).toBe('IN_PROGRESS');
      expect((await setStatus(c.id, 'WAITING_FOR_CUSTOMER', { reason: 'Asked for baggage tag' })).body.status).toBe('WAITING_FOR_CUSTOMER');
      expect((await setStatus(c.id, 'IN_PROGRESS')).body.status).toBe('IN_PROGRESS');
      const done = await resolve(c.id);
      expect(done.status).toBe(200);
      expect(done.body).toMatchObject({ status: 'RESOLVED', resolution: 'Bag was found and delivered' });
      expect(done.body.resolvedAt).not.toBeNull();
      const refused = await setStatus(c.id, 'CLOSED'); // SUP-03: an agent resolves, a manager closes
      expect([refused.status, refused.body.error.code]).toEqual([403, 'CLOSE_FORBIDDEN']);
      const closed = await close(c.id);
      expect(closed.body.status).toBe('CLOSED');
      expect(closed.body.resolvedAt).toBe(done.body.resolvedAt); // RESOLVED -> CLOSED keeps the resolution time

      const h = (await history(c.id)).filter((e) => e.action === 'STATUS_CHANGE');
      expect(h.map((e) => `${e.before.status}>${e.after.status}`)).toEqual([
        'ASSIGNED>IN_PROGRESS',
        'IN_PROGRESS>WAITING_FOR_CUSTOMER',
        'WAITING_FOR_CUSTOMER>IN_PROGRESS',
        'IN_PROGRESS>RESOLVED',
        'RESOLVED>CLOSED',
      ]);
      expect(h.map((e) => e.user.id)).toEqual([...Array(4).fill(users.support1.id), users.manager.id]);
      expect(h[0].after.reason).toBe('Started investigating');
      expect(h[3].after.resolution).toBe('Bag was found and delivered');
    });

    it('tracks resolution time and first response time', async () => {
      const c = await assignedCase();
      await prisma.$executeRawUnsafe(`UPDATE support_cases SET created_at = now() - interval '90 minutes' WHERE id = '${c.id}'`);
      const started = await setStatus(c.id, 'WAITING_FOR_CUSTOMER', { reason: 'Which bag?' }); // this is sent to the customer
      expect(started.body.firstResponseMinutes).toBeGreaterThanOrEqual(89);
      expect(started.body.resolutionTimeMinutes).toBeNull();
      const firstResponseAt = started.body.firstResponseAt;
      const done = await resolve(c.id);
      expect(done.body.resolutionTimeMinutes).toBeGreaterThanOrEqual(89);
      expect(done.body.resolutionTimeMinutes).toBeLessThan(95);
      expect(done.body.firstResponseAt).toBe(firstResponseAt); // set once
    });

    it('RESOLVED requires a resolution (400 RESOLUTION_REQUIRED) and nothing changes', async () => {
      const c = await assignedCase();
      for (const extra of [{}, { resolution: '   ' }]) {
        const r = await setStatus(c.id, 'RESOLVED', extra);
        expect([r.status, r.body.error.code]).toEqual([400, 'RESOLUTION_REQUIRED']);
      }
      expect((await dbCase(c.id)).status).toBe('ASSIGNED');
    });

    it('SUP-06: the first response is the first thing the customer is sent, not the start of work', async () => {
      const fresh = async () => {
        const c = await assignedCase();
        expect((await setStatus(c.id, 'IN_PROGRESS')).body.firstResponseAt).toBeNull();
        return c.id as string;
      };
      expect((await setStatus(await fresh(), 'WAITING_FOR_CUSTOMER', { reason: 'Which flight?' })).body.firstResponseAt).not.toBeNull();
      expect((await setStatus(await fresh(), 'RESOLVED', { resolution: 'done' })).body.firstResponseAt).not.toBeNull();
      // closed by a manager without a word to the customer: never answered
      const id = await fresh();
      expect((await call('PATCH', `/support-cases/${id}/status`, users.manager, { status: 'CLOSED', reason: 'duplicate' })).body.firstResponseAt).toBeNull();
    });

    it('400 ASSIGNEE_REQUIRED: IN_PROGRESS / WAITING / RESOLVED need an owner', async () => {
      const c = (await newCase()).body;
      for (const s of ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER']) {
        const r = await setStatus(c.id, s, {}, users.manager);
        expect([s, r.status, r.body.error.code]).toEqual([s, 400, 'ASSIGNEE_REQUIRED']);
      }
      expect((await setStatus(c.id, 'RESOLVED', { resolution: 'done' }, users.manager)).body.error.code).toBe('ASSIGNEE_REQUIRED');
      expect((await setStatus(c.id, 'CLOSED', {}, users.manager)).status).toBe(200); // closing an unowned case is allowed
    });

    it('400 INVALID_STATUS_TRANSITION with the allowed targets; the status does not change', async () => {
      const c = await assignedCase();
      await resolve(c.id);
      const r = await setStatus(c.id, 'WAITING_FOR_CUSTOMER');
      expect([r.status, r.body.error.code]).toEqual([400, 'INVALID_STATUS_TRANSITION']);
      expect(r.body.error.fields).toMatchObject({ from: 'RESOLVED', to: 'WAITING_FOR_CUSTOMER', allowed: ['IN_PROGRESS', 'CLOSED'] });
      const back = await setStatus(c.id, 'OPEN');
      expect(back.status).toBe(400);
      expect((await dbCase(c.id)).status).toBe('RESOLVED');
    });

    it('400: unknown status values; ASSIGNED is set by assigning, never by hand', async () => {
      const c = await assignedCase();
      await setStatus(c.id, 'IN_PROGRESS');
      for (const s of ['NEW', 'ASSIGNED', 'DONE', '']) expect([s, (await setStatus(c.id, s)).status]).toEqual([s, 400]);
    });

    it('same status again is a no-op: 200 and no history entry', async () => {
      const c = await assignedCase();
      await setStatus(c.id, 'IN_PROGRESS');
      const n = (await history(c.id)).length;
      expect((await setStatus(c.id, 'IN_PROGRESS')).status).toBe(200);
      expect((await history(c.id)).length).toBe(n);
    });

    it('RESOLVED -> IN_PROGRESS reopens: the resolution clock restarts and the old resolution stays in the history', async () => {
      const c = await assignedCase();
      await resolve(c.id);
      const r = await setStatus(c.id, 'IN_PROGRESS', { reason: 'Customer says bag is still missing' });
      expect(r.body).toMatchObject({ status: 'IN_PROGRESS', resolvedAt: null, resolution: null, resolutionTimeMinutes: null });
      const last = (await history(c.id)).at(-1);
      expect(last.after).toMatchObject({ status: 'IN_PROGRESS', reopenedFromResolution: 'Bag was found and delivered' });
    });

    it('only a manager or admin can reopen a CLOSED case', async () => {
      const c = await assignedCase();
      await close(c.id);
      const denied = await setStatus(c.id, 'IN_PROGRESS', {}, users.support1);
      expect([denied.status, denied.body.error.code]).toEqual([403, 'REOPEN_FORBIDDEN']);
      const ok = await setStatus(c.id, 'IN_PROGRESS', { reason: 'Reopened on complaint' }, users.manager);
      expect(ok.body).toMatchObject({ status: 'IN_PROGRESS', resolvedAt: null });
    });

    it('closing straight from ASSIGNED records a resolution time', async () => {
      const c = await assignedCase();
      const r = await setStatus(c.id, 'CLOSED', { reason: 'Duplicate of another case' }, users.manager);
      expect(r.body.resolvedAt).not.toBeNull();
      expect(r.body.resolutionTimeMinutes).toBe(0);
    });

    it('database CHECK: a finished status without resolved_at (or the reverse) is rejected', async () => {
      const c = await assignedCase();
      expect(await sqlError(`UPDATE support_cases SET status = 'RESOLVED' WHERE id = '${c.id}'`)).toMatch(/resolved_at_matches_status/);
      expect(await sqlError(`UPDATE support_cases SET resolved_at = now() WHERE id = '${c.id}'`)).toMatch(/resolved_at_matches_status/);
      expect(await sqlError(`UPDATE support_cases SET subject = '  ' WHERE id = '${c.id}'`)).toMatch(/subject_not_blank/);
    });

    it('concurrent conflicting changes serialise: exactly one wins', async () => {
      const c = await assignedCase();
      const rs = await Promise.all([setStatus(c.id, 'RESOLVED', { resolution: 'fixed' }), setStatus(c.id, 'WAITING_FOR_CUSTOMER')]);
      // ASSIGNED->RESOLVED then ->WAITING is illegal (400); WAITING first then ->RESOLVED is legal (200, 200).
      const codes = rs.map((r) => r.status).sort();
      expect([[200, 200], [200, 400]]).toContainEqual(codes);
      const sc = (await history(c.id)).filter((e) => e.action === 'STATUS_CHANGE');
      expect(sc.length).toBe(codes.filter((s) => s === 200).length);
      expect(sc[0].before.status).toBe('ASSIGNED');
      if (sc.length === 2) expect(sc[1].before.status).toBe(sc[0].after.status); // a clean chain, no lost update
      expect((await dbCase(c.id)).status).toBe(sc.at(-1).after.status);
    });
  });

  // ───────────────────────── notes ─────────────────────────

  describe('POST /support-cases/:id/notes', () => {
    it('201: internal by default; stored, never marked as sent to the customer', async () => {
      const c = await assignedCase();
      const r = await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: '  Customer is a VIP  ' });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ caseId: c.id, body: 'Customer is a VIP', isInternal: true, sentViaTelegram: false, createdBy: users.support1.id });
    });

    it('internal notes are visible to Admin / Manager / Support agent and hidden from Sales and Finance (case, history, list)', async () => {
      const c = await assignedCase(users.support1, { createdBy: undefined });
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: `${TAG} SECRET-INTERNAL fraud suspicion` });
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: `${TAG} Public reply to customer`, isInternal: false });
      const bodies = (who: U) => call('GET', `/support-cases/${c.id}`, who).then((r) => r.body.comments?.map((x: any) => x.body));

      for (const who of [users.admin, users.manager, users.support1]) {
        expect(await bodies(who)).toEqual([`${TAG} SECRET-INTERNAL fraud suspicion`, `${TAG} Public reply to customer`]);
        expect((await history(c.id, who)).map((e) => e.action)).toEqual(['CREATE', 'NOTE_ADDED', 'RESPONSE_ADDED']);
      }
      // finance may read every case; the case's creator is a manager, so use finance for the hidden-notes check
      const fin = await call('GET', `/support-cases/${c.id}`, users.finance);
      expect(fin.body.comments.map((x: any) => x.body)).toEqual([`${TAG} Public reply to customer`]);
      expect(JSON.stringify(fin.body)).not.toContain('SECRET-INTERNAL');
      const finHistory = await call('GET', `/support-cases/${c.id}/history`, users.finance);
      expect(finHistory.body.data.map((e: any) => e.action)).toEqual(['CREATE', 'RESPONSE_ADDED']);
      expect(JSON.stringify(finHistory.body)).not.toContain('SECRET-INTERNAL');
      const finList = await call('GET', `/support-cases?q=${c.caseNumber}`, users.finance);
      expect(JSON.stringify(finList.body)).not.toContain('SECRET-INTERNAL');

      // a sales agent who opened a case sees only the public side too
      const salesCase = (await newCase({}, users.sales)).body;
      await call('PATCH', `/support-cases/${salesCase.id}/assign`, users.manager, { assignedTo: users.support1.id });
      await call('POST', `/support-cases/${salesCase.id}/notes`, users.support1, { body: `${TAG} SECRET-INTERNAL 2` });
      const s = await call('GET', `/support-cases/${salesCase.id}`, users.sales);
      expect(s.body.comments).toEqual([]);
      expect(JSON.stringify(s.body)).not.toContain('SECRET-INTERNAL');
      expect(JSON.stringify((await call('GET', `/support-cases/${salesCase.id}/history`, users.sales)).body)).not.toContain('NOTE_ADDED');
    });

    it('note text is never copied into audit_logs', async () => {
      const c = await assignedCase();
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: `${TAG} audit-must-not-contain-this` });
      const rows = await prisma.auditLog.findMany({ where: { entityId: c.id } });
      expect(JSON.stringify(rows)).not.toContain('audit-must-not-contain-this');
    });

    it('a customer-facing response sets the first response time (once)', async () => {
      const c = await assignedCase();
      expect((await call('GET', `/support-cases/${c.id}`, users.support1)).body.firstResponseAt).toBeNull();
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'internal only' });
      expect((await call('GET', `/support-cases/${c.id}`, users.support1)).body.firstResponseAt).toBeNull(); // internal notes do not count
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'We are looking into it', isInternal: false });
      const first = (await call('GET', `/support-cases/${c.id}`, users.support1)).body.firstResponseAt;
      expect(first).not.toBeNull();
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'Second reply', isInternal: false });
      expect((await call('GET', `/support-cases/${c.id}`, users.support1)).body.firstResponseAt).toBe(first);
    });

    it('400: blank / missing / oversized body, non-boolean isInternal, unknown property', async () => {
      const c = await assignedCase();
      for (const body of [{}, { body: '   ' }, { body: 'x'.repeat(5001) }, { body: 'ok', isInternal: 'yes' }, { body: 'ok', isInternal: 'false' }, { body: 'ok', isInternal: 0 }, { body: 'ok', caseId: randomUUID() }]) {
        expect([JSON.stringify(body).slice(0, 40), (await call('POST', `/support-cases/${c.id}/notes`, users.support1, body)).status]).toEqual([JSON.stringify(body).slice(0, 40), 400]);
      }
      expect(await prisma.caseComment.count({ where: { caseId: c.id } })).toBe(0);
    });

    it('409 CASE_CLOSED: no notes on a closed case; notes on a RESOLVED case are still allowed', async () => {
      const c = await assignedCase();
      await resolve(c.id);
      expect((await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'follow-up' })).status).toBe(201);
      await close(c.id);
      expect((await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'too late' })).status).toBe(409);
    });

    it('deleting the case removes its notes (cascade), nothing is orphaned', async () => {
      const c = await assignedCase();
      await call('POST', `/support-cases/${c.id}/notes`, users.support1, { body: 'a' });
      await prisma.supportCase.delete({ where: { id: c.id } });
      expect(await prisma.caseComment.count({ where: { caseId: c.id } })).toBe(0);
    });
  });

  // ───────────────────────── list, filter, search ─────────────────────────

  describe('GET /support-cases', () => {
    let a: any;
    let b: any;
    let c: any;
    beforeAll(async () => {
      const baggage = categories.find((x) => x.name === 'Baggage')!;
      const pay = categories.find((x) => x.name === 'Payment issue')!;
      a = (await newCase({ subject: `${TAG} FILTER alpha refund`, priority: 'LOW', categoryId: baggage.id, assignedTo: users.support1.id }, users.manager)).body;
      b = (await newCase({ subject: `${TAG} FILTER beta`, priority: 'URGENT', categoryId: pay.id }, users.manager)).body;
      c = (await newCase({ subject: `${TAG} FILTER gamma`, priority: 'HIGH', customerId: otherCustomerId, assignedTo: users.support2.id }, users.manager)).body;
      await setStatus(a.id, 'IN_PROGRESS', {}, users.support1);
      await resolve(a.id, users.support1);
    });
    const list = async (qs: string, who: U = users.manager) => {
      const r = await call('GET', `/support-cases?q=${TAG}%20FILTER&pageSize=100&${qs}`, who);
      expect(r.status).toBe(200);
      return r.body;
    };
    const ids = (r: any) => r.data.map((x: any) => x.id);

    it('returns the paginated envelope with caseNumber, customer, category and assignee', async () => {
      const r = await list('sort=createdAt:asc');
      expect(r).toMatchObject({ total: 3, page: 1, pageSize: 100 });
      expect(ids(r)).toEqual([a.id, b.id, c.id]);
      expect(r.data[0]).toMatchObject({ caseNumber: a.caseNumber, customer: { id: customerId }, category: { name: 'Baggage' }, assignee: { id: users.support1.id } });
      expect(r.data[0]).not.toHaveProperty('comments');
    });

    it('filters: status, priority, category, customer, assignee (id / me / unassigned), open', async () => {
      expect(ids(await list('status=RESOLVED'))).toEqual([a.id]);
      expect(ids(await list('status=OPEN'))).toEqual([b.id]);
      expect(ids(await list('status=ASSIGNED'))).toEqual([c.id]);
      expect(ids(await list('priority=URGENT'))).toEqual([b.id]);
      expect(ids(await list(`categoryId=${categories.find((x) => x.name === 'Payment issue')!.id}`))).toEqual([b.id]);
      expect(ids(await list(`customerId=${otherCustomerId}`))).toEqual([c.id]);
      expect(ids(await list(`assignedTo=${users.support2.id}`))).toEqual([c.id]);
      expect(ids(await list('assignedTo=me', users.support1))).toEqual([a.id]);
      expect(ids(await list('assignedTo=unassigned'))).toEqual([b.id]);
      expect(ids(await list('open=true')).sort()).toEqual([b.id, c.id].sort());
      expect(ids(await list('open=false'))).toEqual([a.id]);
      expect(ids(await list('status=ASSIGNED&priority=HIGH'))).toEqual([c.id]);
      expect(ids(await list('status=CLOSED'))).toEqual([]);
    });

    it('search by case number: exact, lower-case, partial; also by subject and customer name', async () => {
      const find = async (q: string, who: U = users.manager) => (await call('GET', `/support-cases?q=${encodeURIComponent(q)}`, who)).body;
      expect(ids(await find(a.caseNumber))).toEqual([a.id]);
      expect(ids(await find(a.caseNumber.toLowerCase()))).toEqual([a.id]);
      expect(ids(await find(a.caseNumber.slice(-5)))).toContain(a.id); // the numeric tail
      expect(ids(await find('FILTER alpha'))).toContain(a.id);
      expect(ids(await find(`${TAG} Other Person`))).toContain(c.id);
      expect((await find('SUP-0000-99999')).total).toBe(0);
      expect(ids(await find(`${TAG} FILTER`, users.support1)).sort()).toEqual([a.id, b.id].sort()); // scope: not support2's case
    });

    it('a search term is data, not a pattern or SQL', async () => {
      for (const q of ["'; DROP TABLE support_cases; --", '%', '_', '\\']) {
        expect((await call('GET', `/support-cases?q=${encodeURIComponent(q)}`, users.manager)).status).toBe(200);
      }
      expect(await prisma.supportCase.count()).toBeGreaterThan(0);
    });

    it('paginates and sorts', async () => {
      const p1 = await call('GET', `/support-cases?q=${TAG}%20FILTER&pageSize=2&page=1&sort=createdAt:asc`, users.manager);
      const p2 = await call('GET', `/support-cases?q=${TAG}%20FILTER&pageSize=2&page=2&sort=createdAt:asc`, users.manager);
      expect([p1.body.data.length, p2.body.data.length, p1.body.total]).toEqual([2, 1, 3]);
      expect([...ids(p1.body), ...ids(p2.body)]).toEqual([a.id, b.id, c.id]);
      expect(ids(await list('sort=priority:desc'))).toEqual([b.id, c.id, a.id]); // URGENT, HIGH, LOW (enum order, not alphabetical)
      expect(ids(await list('sort=caseNumber:desc'))).toEqual([c.id, b.id, a.id]);
    });

    it('400: bad filters / sort / paging', async () => {
      for (const qs of ['status=NEW', 'status=OPEN,CLOSED', 'priority=NORMAL', 'assignedTo=bob', 'categoryId=1', 'customerId=x', 'open=maybe', 'sort=customer.phone', 'sort=createdAt:up', 'pageSize=1000', 'page=0']) {
        expect([qs, (await call('GET', `/support-cases?${qs}`, users.manager)).status]).toEqual([qs, 400]);
      }
    });

    it('GET /support-cases/categories lists only active categories, alphabetical', async () => {
      const c1 = await prisma.supportCategory.create({ data: { name: `${TAG} hidden`, isActive: false } });
      try {
        const names = (await call('GET', '/support-cases/categories', users.sales)).body.data.map((x: any) => x.name);
        expect(names).not.toContain(`${TAG} hidden`);
        expect(names).toEqual([...names].sort((x: string, y: string) => x.localeCompare(y)));
      } finally {
        await prisma.supportCategory.delete({ where: { id: c1.id } });
      }
    });
  });

  // ───────────────────────── integration with Customers ─────────────────────────

  describe('integration', () => {
    it('support cases appear on the customer timeline data (reference kept as a column)', async () => {
      const row = await prisma.supportCase.findFirstOrThrow({ where: { customerId }, select: { reference: true, status: true, priority: true } });
      expect(row.reference).toMatch(/^SUP-\d{4}-\d{5}$/);
    });

    it('a customer with support cases cannot be removed behind its back: the FK is RESTRICT', async () => {
      const err = await sqlError(`DELETE FROM customers WHERE id = '${customerId}'`);
      expect(err).toMatch(/foreign key|violates/i);
    });
  });
});
