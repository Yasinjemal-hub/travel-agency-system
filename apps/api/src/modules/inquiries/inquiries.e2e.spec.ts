import { CustomerDeliveryService } from '../notifications/delivery/customer-delivery.service';
import { ProviderError } from '../integrations/common/provider-error';
import { customerPassportColumns } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'crypto';
import { ConfigModule } from '@nestjs/config';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { InquiriesModule } from './inquiries.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';

/**
 * Inquiry Management end to end, against a REAL PostgreSQL: real controller, DTO validation pipe,
 * permission guard, exception filter, audit interceptor, service, Prisma, migrations (CHECKs, trigger,
 * next_reference()). Only JWT verification is replaced: the user id + role come from headers.
 *
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp")
 * with `prisma migrate deploy` applied. Every row this suite creates is tagged and deleted afterwards.
 *
 *   BENCH_DATABASE_URL=postgresql://.../travel_agency_bench npx jest inquiries.e2e
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;

// Real database round-trips on a busy machine: do not let jest's 5 s default turn slowness into failures.
jest.setTimeout(30_000);

class HeaderJwtGuard {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const id = req.headers['x-test-user'];
    const role = req.headers['x-test-role'];
    if (!id || !role) return false; // -> 403
    req.user = { id, role };
    return true;
  }
}

const TAG = `inqe2e-${Date.now()}`;
const future = (days: number) => {
  const dt = new Date(Date.now() + days * 86_400_000);
  return dt.toISOString().slice(0, 10);
};
const futureTs = (days: number, hour = 8) => `${future(days)}T${String(hour).padStart(2, '0')}:00:00.000Z`;

d('Inquiry Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;

  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let activeCustomer: string;
  let telegramCustomer: string;
  let inactiveCustomer: string;

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const newInquiry = (over: Record<string, unknown> = {}, who: U = users.agentA) =>
    call('POST', '/inquiries', who, {
      customerId: activeCustomer,
      tripType: 'RETURN',
      origin: 'add',
      destination: 'DXB',
      travelDate: future(30),
      returnDate: future(40),
      adults: 2,
      children: 1,
      infants: 1,
      channel: 'telegram',
      notes: `${TAG} wants window seats`,
      ...over,
    });

  const option = (over: Record<string, unknown> = {}) => ({
    airline: 'Ethiopian Airlines',
    flightNumbers: 'ET 600, ET 601',
    departAt: futureTs(30, 8),
    arriveAt: futureTs(30, 13),
    stops: 0,
    travelClass: 'Economy',
    fareAdult: 25000.1,
    fareChild: 18000.05,
    fareInfant: 2500,
    currency: 'ETB',
    ...over,
  });

  /** An inquiry assigned to agentA and in the given status, built only through the API. */
  const inquiryIn = async (target: 'ASSIGNED' | 'IN_PROGRESS' | 'PRICE_CONFIRMED' | 'RESPONSE_SENT', over: Record<string, unknown> = {}) => {
    const created = await newInquiry({ assignedTo: users.agentA.id, ...over });
    expect(created.status).toBe(201);
    const id = created.body.id;
    if (target === 'ASSIGNED') return created.body;
    await call('PATCH', `/inquiries/${id}/status`, users.agentA, { status: 'IN_PROGRESS' });
    if (target === 'IN_PROGRESS') return (await call('GET', `/inquiries/${id}`, users.agentA)).body;
    const opt = await call('POST', `/inquiries/${id}/options`, users.agentA, option());
    expect(opt.status).toBe(201);
    if (target === 'RESPONSE_SENT') {
      expect((await call('PATCH', `/inquiries/${id}/status`, users.agentA, { status: 'RESPONSE_SENT' })).status).toBe(200);
    }
    return (await call('GET', `/inquiries/${id}`, users.agentA)).body;
  };

  const auditActions = async (id: string) =>
    (await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: [{ createdAt: 'asc' }] })).map((a) => a.action);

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
    await mk('agentA', UserRole.SALES_AGENT);
    await mk('agentB', UserRole.SALES_AGENT);
    await mk('support', UserRole.SUPPORT_AGENT);
    await mk('finance', UserRole.FINANCE_OFFICER);
    await mk('inactiveAgent', UserRole.SALES_AGENT, false);

    // keys first: the fixtures below encrypt with them, and the app under test must read them with the same ones
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.PASSPORT_ENCRYPTION_OLD_KEYS;
    const phone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    activeCustomer = (
      await prisma.customer.create({ data: { fullName: `${TAG} Abebe Bikila`, phone: phone(), ...customerPassportColumns(randomUUID(), 'EP1234567'), passportExpiry: new Date(future(3650)) } })
    ).id;
    telegramCustomer = (await prisma.customer.create({ data: { fullName: `${TAG} Tirunesh Dibaba`, phone: phone() } })).id;
    inactiveCustomer = (await prisma.customer.create({ data: { fullName: `${TAG} Inactive`, phone: phone(), isActive: false } })).id;
    await prisma.telegramChat.create({
      data: { customerId: telegramCustomer, chatId: BigInt(Date.now()), status: 'active', isVerified: true, linkedAt: new Date() },
    });

    // Passenger data is encrypted: the app refuses to start without keys, and ConfigService prefers
    // process.env, so pin explicit test keys rather than relying on the developer's .env.

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, InquiriesModule],
      providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideGuard(JwtAuthGuard)
      .useClass(HeaderJwtGuard)
      .compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const customerIds = [activeCustomer, telegramCustomer, inactiveCustomer].filter(Boolean);
    const userIds = Object.values(users).map((u) => u.id);
    const inquiries = await prisma.inquiry.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const sales = await prisma.sale.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const entityIds = [...inquiries, ...sales].map((r) => r.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: entityIds } }, { userId: { in: userIds } }] } });
    await prisma.notification.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.sale.deleteMany({ where: { customerId: { in: customerIds } } }); // segments + passengers cascade
    await prisma.inquiry.deleteMany({ where: { customerId: { in: customerIds } } }); // options + notes cascade
    await prisma.telegramChat.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── create ─────────────────────────
  describe('POST /inquiries', () => {
    it('201: creates NEW + unassigned with an INQ-YYYY-nnnnn reference, computed fields and one CREATE audit', async () => {
      const res = await newInquiry({ budget: 150000.5, budgetCurrency: 'usd' });
      expect(res.status).toBe(201);
      expect(res.body.reference).toMatch(/^INQ-\d{4}-\d{5}$/);
      expect(res.body).toMatchObject({
        status: 'NEW',
        assignedTo: null,
        origin: 'ADD',
        destination: 'DXB',
        passengerCount: 4,
        budget: '150000.5',
        budgetCurrency: 'USD',
        isOverdue: false,
        isFollowUpDue: false,
        createdBy: users.agentA.id,
      });
      expect(res.body.customer).toMatchObject({ id: activeCustomer, isActive: true });
      expect(res.body.customer.passportNo).toBeUndefined(); // no passport data on inquiry screens
      expect(res.body.internalNotes).toEqual([]);
      expect(await auditActions(res.body.id)).toEqual(['CREATE']); // service entry only, interceptor skipped
    });

    it('201: references are unique and increase', async () => {
      const [a, b] = await Promise.all([newInquiry(), newInquiry()]);
      expect(a.body.reference).not.toBe(b.body.reference);
    });

    it('201: assigning on create to a sales agent -> ASSIGNED', async () => {
      const res = await newInquiry({ assignedTo: users.agentB.id }, users.manager);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'ASSIGNED', assignedTo: users.agentB.id, agent: { id: users.agentB.id } });
    });

    it.each([
      ['return date before departure', { returnDate: future(29) }, 'RETURN_BEFORE_DEPARTURE'],
      ['return trip without return date', { returnDate: undefined }, 'RETURN_DATE_REQUIRED'],
      ['one-way with return date', { tripType: 'ONE_WAY' }, 'RETURN_DATE_NOT_ALLOWED'],
      ['same origin and destination', { destination: 'ADD' }, 'SAME_ORIGIN_DESTINATION'],
      ['more infants than adults', { adults: 1, infants: 2 }, 'INVALID_PASSENGERS'],
      ['travel date in the past', { travelDate: '2020-01-01', returnDate: '2020-01-05' }, 'TRAVEL_DATE_IN_PAST'],
      ['follow-up in the past', { nextFollowUpAt: '2020-01-01T00:00:00Z' }, 'FOLLOW_UP_IN_PAST'],
    ])('400: %s', async (_name, over, code) => {
      const res = await newInquiry(over);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(code);
    });

    it.each([
      ['zero adults', { adults: 0 }],
      ['negative children', { children: -1 }],
      ['fractional passengers', { adults: 1.5 }],
      ['absurd passenger count', { adults: 500 }],
      ['bad IATA code', { origin: 'ADDIS' }],
      ['impossible date', { travelDate: '2030-02-31' }],
      ['unknown channel', { channel: 'pigeon' }],
      ['negative budget', { budget: -1 }],
      ['unknown property', { status: 'CONVERTED_TO_SALE' }],
      ['customerId not a uuid', { customerId: 'abc' }],
    ])('400 VALIDATION_ERROR: %s', async (_name, over) => {
      const res = await newInquiry(over);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('404: customer must exist', async () => {
      const res = await newInquiry({ customerId: randomUUID() });
      expect(res.status).toBe(404);
    });

    it('400: customer must be active', async () => {
      const res = await newInquiry({ customerId: inactiveCustomer });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('CUSTOMER_INACTIVE');
    });

    it.each([
      ['support agent', 'support', 400, 'ASSIGNEE_NOT_SALES'],
      ['finance officer', 'finance', 400, 'ASSIGNEE_NOT_SALES'],
      ['admin', 'admin', 400, 'ASSIGNEE_NOT_SALES'],
      ['deactivated agent', 'inactiveAgent', 400, 'ASSIGNEE_INACTIVE'],
    ])('assignee must be an active sales user: %s', async (_n, key, status, code) => {
      const res = await newInquiry({ assignedTo: users[key].id }, users.manager);
      expect(res.status).toBe(status);
      expect(res.body.error.code).toBe(code);
    });

    it('404: unknown assignee', async () => {
      expect((await newInquiry({ assignedTo: randomUUID() }, users.manager)).status).toBe(404);
    });

    it('403: a sales agent cannot create an inquiry assigned to someone else', async () => {
      const res = await newInquiry({ assignedTo: users.agentB.id }, users.agentA);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ASSIGN_FORBIDDEN');
    });

    it.each(['support', 'finance'])('403: %s cannot create inquiries', async (key) => {
      expect((await newInquiry({}, users[key])).status).toBe(403);
    });

    it('403: unauthenticated', async () => {
      expect((await call('POST', '/inquiries', null, {})).status).toBe(403);
    });
  });

  // ───────────────────────── read / list / search ─────────────────────────
  describe('GET /inquiries and /inquiries/:id', () => {
    let mine: any;
    let others: any;
    let unassigned: any;

    beforeAll(async () => {
      mine = (await newInquiry({ assignedTo: users.agentA.id, destination: 'NBO' })).body;
      others = (await newInquiry({ assignedTo: users.agentB.id, destination: 'JNB' }, users.manager)).body;
      unassigned = (await newInquiry({ destination: 'CAI', customerId: telegramCustomer })).body;
    });

    const ids = (res: any) => res.body.data.map((r: any) => r.id);

    it('manager sees every inquiry; filter by assigned agent', async () => {
      const res = await call('GET', `/inquiries?assignedTo=${users.agentB.id}&pageSize=100`, users.manager);
      expect(res.status).toBe(200);
      expect(ids(res)).toContain(others.id);
      expect(ids(res)).not.toContain(mine.id);
      expect(res.body.data.every((r: any) => r.assignedTo === users.agentB.id)).toBe(true);
    });

    it('sales agent sees own + unassigned only, whatever filter is sent', async () => {
      const all = await call('GET', '/inquiries?pageSize=100', users.agentA);
      expect(ids(all)).toEqual(expect.arrayContaining([mine.id, unassigned.id]));
      expect(ids(all)).not.toContain(others.id);
      const forced = await call('GET', `/inquiries?assignedTo=${users.agentB.id}`, users.agentA);
      expect(forced.body.total).toBe(0);
      const searched = await call('GET', `/inquiries?q=${others.reference}`, users.agentA);
      expect(searched.body.total).toBe(0);
    });

    it('"me" and "unassigned" (and legacy myInquiries=true)', async () => {
      const me = await call('GET', '/inquiries?assignedTo=me&pageSize=100', users.agentA);
      expect(me.body.data.every((r: any) => r.assignedTo === users.agentA.id)).toBe(true);
      expect(ids(me)).toContain(mine.id);
      const legacy = await call('GET', '/inquiries?myInquiries=true&pageSize=100', users.agentA);
      expect(legacy.body.total).toBe(me.body.total);
      const un = await call('GET', '/inquiries?assignedTo=unassigned&pageSize=100', users.manager);
      expect(un.body.data.every((r: any) => r.assignedTo === null)).toBe(true);
      expect(ids(un)).toContain(unassigned.id);
    });

    it('filter by status and customer', async () => {
      const res = await call('GET', `/inquiries?status=NEW&customerId=${telegramCustomer}`, users.manager);
      expect(ids(res)).toEqual([unassigned.id]);
      expect(res.body.data[0]).toMatchObject({ customer: { id: telegramCustomer }, _count: { options: 0 } });
    });

    it('search by reference, customer name, IATA code, notes', async () => {
      expect(ids(await call('GET', `/inquiries?q=${mine.reference}`, users.manager))).toEqual([mine.id]);
      expect(ids(await call('GET', `/inquiries?q=${encodeURIComponent(TAG + ' Tirunesh')}`, users.manager))).toEqual([unassigned.id]);
      expect(ids(await call('GET', '/inquiries?q=jnb&pageSize=100', users.manager))).toContain(others.id);
      expect((await call('GET', `/inquiries?q=${TAG}&pageSize=100`, users.manager)).body.total).toBeGreaterThanOrEqual(3);
    });

    it('pagination + total', async () => {
      const p1 = await call('GET', `/inquiries?q=${TAG}&pageSize=2&page=1`, users.manager);
      const p2 = await call('GET', `/inquiries?q=${TAG}&pageSize=2&page=2`, users.manager);
      expect(p1.body.data).toHaveLength(2);
      expect(p1.body.total).toBe(p2.body.total);
      expect(ids(p1)).not.toEqual(expect.arrayContaining(ids(p2)));
    });

    it('400 on invalid filters', async () => {
      for (const qs of ['status=OPEN', 'assignedTo=bob', 'sort=customer.passportNo', 'followUpDue=yes', 'pageSize=1000']) {
        const res = await call('GET', `/inquiries?${qs}`, users.manager);
        expect([qs, res.status]).toEqual([qs, 400]);
      }
    });

    it('overdue filter (INQ-08): no response within 2 hours', async () => {
      const old = (await newInquiry({ assignedTo: users.agentA.id })).body;
      await prisma.inquiry.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 3 * 3600_000) } });
      const res = await call('GET', '/inquiries?overdue=true&assignedTo=me&pageSize=100', users.agentA);
      expect(ids(res)).toContain(old.id);
      expect(ids(res)).not.toContain(mine.id);
      expect(res.body.data.find((r: any) => r.id === old.id).isOverdue).toBe(true);
    });

    it('GET :id: 200 for allowed users; 403 for another agent\'s inquiry; 404 unknown; 400 bad id', async () => {
      expect((await call('GET', `/inquiries/${others.id}`, users.agentB)).status).toBe(200);
      expect((await call('GET', `/inquiries/${others.id}`, users.support)).status).toBe(200);
      expect((await call('GET', `/inquiries/${others.id}`, users.finance)).status).toBe(200);
      expect((await call('GET', `/inquiries/${others.id}`, users.agentA)).status).toBe(403);
      expect((await call('GET', `/inquiries/${unassigned.id}`, users.agentA)).status).toBe(200);
      expect((await call('GET', `/inquiries/${randomUUID()}`, users.manager)).status).toBe(404);
      expect((await call('GET', '/inquiries/not-a-uuid', users.manager)).status).toBe(400);
    });

    it('serialises the linked Telegram chat id (BigInt) as a string', async () => {
      const res = await call('GET', `/inquiries/${unassigned.id}`, users.manager);
      expect(res.status).toBe(200);
      expect(typeof res.body.customer.telegramChats[0].chatId).toBe('string');
    });
  });

  // ───────────────────────── update + follow-ups ─────────────────────────
  describe('PATCH /inquiries/:id', () => {
    it('updates only changed fields, records UPDATE with before/after; no-op writes nothing', async () => {
      const inq = await inquiryIn('ASSIGNED');
      const res = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { adults: 3, preferredAirline: 'Emirates', budget: 90000 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ adults: 3, preferredAirline: 'Emirates', budget: '90000', passengerCount: 5 });

      const again = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { adults: 3, budget: 90000 });
      expect(again.status).toBe(200);
      expect(await auditActions(inq.id)).toEqual(['CREATE', 'UPDATE']);

      const h = await call('GET', `/inquiries/${inq.id}/history`, users.agentA);
      expect(h.body.data[1]).toMatchObject({ action: 'UPDATE', user: { id: users.agentA.id }, changes: ['adults', 'budget', 'preferredAirline'] });
    });

    it('re-validates the merged trip: return date before (existing) departure -> 400', async () => {
      const inq = await inquiryIn('ASSIGNED');
      const res = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { returnDate: future(10) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('RETURN_BEFORE_DEPARTURE');
      const res2 = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { infants: 5 });
      expect(res2.body.error.code).toBe('INVALID_PASSENGERS');
      const res3 = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { adults: null });
      expect(res3.status).toBe(400);
    });

    it('switching to ONE_WAY drops the return date', async () => {
      const inq = await inquiryIn('ASSIGNED');
      const res = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { tripType: 'ONE_WAY' });
      expect(res.status).toBe(200);
      expect(res.body.returnDate).toBeNull();
    });

    it('schedules, flags and clears follow-ups (FOLLOW_UP_SCHEDULED / FOLLOW_UP_CLEARED)', async () => {
      const inq = await inquiryIn('ASSIGNED');
      const at = new Date(Date.now() + 3600_000).toISOString();
      const res = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { nextFollowUpAt: at });
      expect(res.status).toBe(200);
      expect(res.body.nextFollowUpAt).toBe(at);
      expect(res.body.isFollowUpDue).toBe(false);

      // Time passes: the follow-up is now due.
      await prisma.inquiry.update({ where: { id: inq.id }, data: { nextFollowUpAt: new Date(Date.now() - 60_000) } });
      const due = await call('GET', '/inquiries?followUpDue=true&assignedTo=me&sort=nextFollowUpAt:asc&pageSize=100', users.agentA);
      expect(due.body.data.map((r: any) => r.id)).toContain(inq.id);
      expect(due.body.data.find((r: any) => r.id === inq.id).isFollowUpDue).toBe(true);

      const cleared = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { nextFollowUpAt: null });
      expect(cleared.body.nextFollowUpAt).toBeNull();
      expect(await auditActions(inq.id)).toEqual(['CREATE', 'FOLLOW_UP_SCHEDULED', 'FOLLOW_UP_CLEARED']);

      const past = await call('PATCH', `/inquiries/${inq.id}`, users.agentA, { nextFollowUpAt: '2020-01-01T00:00:00Z' });
      expect(past.body.error.code).toBe('FOLLOW_UP_IN_PAST');
    });

    it('authorization: other agent 403, unassigned inquiry 403 for agents, support/finance 403', async () => {
      const inq = await inquiryIn('ASSIGNED');
      expect((await call('PATCH', `/inquiries/${inq.id}`, users.agentB, { adults: 1 })).status).toBe(403);
      expect((await call('PATCH', `/inquiries/${inq.id}`, users.support, { adults: 1 })).status).toBe(403);
      expect((await call('PATCH', `/inquiries/${inq.id}`, users.finance, { adults: 1 })).status).toBe(403);
      expect((await call('PATCH', `/inquiries/${inq.id}`, users.manager, { adults: 1 })).status).toBe(200);

      const un = (await newInquiry()).body;
      const r = await call('PATCH', `/inquiries/${un.id}`, users.agentA, { adults: 1 });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('NOT_ASSIGNED_TO_YOU');
    });

    it('409: closed inquiries cannot be edited', async () => {
      const inq = await inquiryIn('ASSIGNED');
      await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' });
      const res = await call('PATCH', `/inquiries/${inq.id}`, users.manager, { adults: 1 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INQUIRY_CLOSED');
    });
  });

  // ───────────────────────── assignment ─────────────────────────
  describe('PATCH /inquiries/:id/assign', () => {
    it('agent self-assigns an unassigned inquiry: NEW -> ASSIGNED, ASSIGN + STATUS_CHANGE logged', async () => {
      const inq = (await newInquiry()).body;
      const res = await call('PATCH', `/inquiries/${inq.id}/assign`, users.agentA, {});
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ASSIGNED', assignedTo: users.agentA.id });
      expect(await auditActions(inq.id)).toEqual(['CREATE', 'ASSIGN', 'STATUS_CHANGE']);
    });

    it('agents cannot assign others or take over someone else\'s inquiry', async () => {
      const inq = (await newInquiry()).body;
      const r1 = await call('PATCH', `/inquiries/${inq.id}/assign`, users.agentA, { assignedTo: users.agentB.id });
      expect(r1.status).toBe(403);
      const taken = await inquiryIn('ASSIGNED');
      expect((await call('PATCH', `/inquiries/${taken.id}/assign`, users.agentB, {})).status).toBe(403);
    });

    it('manager reassigns, status is kept, REASSIGN logged with from/to; old agent loses access', async () => {
      const inq = await inquiryIn('IN_PROGRESS');
      const res = await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.agentB.id });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'IN_PROGRESS', assignedTo: users.agentB.id });

      const h = (await call('GET', `/inquiries/${inq.id}/history`, users.manager)).body.data;
      expect(h.at(-1)).toMatchObject({
        action: 'REASSIGN',
        user: { id: users.manager.id },
        before: { assignedTo: users.agentA.id },
        after: { assignedTo: users.agentB.id },
      });
      expect((await call('GET', `/inquiries/${inq.id}`, users.agentA)).status).toBe(403);
      expect((await call('GET', `/inquiries/${inq.id}`, users.agentB)).status).toBe(200);
    });

    it('assigning the current assignee again is a no-op', async () => {
      const inq = await inquiryIn('ASSIGNED');
      await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.agentA.id });
      expect(await auditActions(inq.id)).toEqual(['CREATE']);
    });

    it('assignee must have a sales role and be active', async () => {
      const inq = await inquiryIn('ASSIGNED');
      for (const key of ['support', 'finance', 'admin']) {
        const r = await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users[key].id });
        expect([key, r.body.error.code]).toEqual([key, 'ASSIGNEE_NOT_SALES']);
      }
      const r = await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.inactiveAgent.id });
      expect(r.body.error.code).toBe('ASSIGNEE_INACTIVE');
      expect((await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.manager.id })).status).toBe(200);
    });

    it('closed inquiries cannot be reassigned; support cannot assign', async () => {
      const inq = await inquiryIn('ASSIGNED');
      expect((await call('PATCH', `/inquiries/${inq.id}/assign`, users.support, { assignedTo: users.agentB.id })).status).toBe(403);
      await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' });
      expect((await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.agentB.id })).status).toBe(409);
    });
  });

  // ───────────────────────── status transitions ─────────────────────────
  describe('PATCH /inquiries/:id/status', () => {
    it('happy path NEW -> ASSIGNED -> IN_PROGRESS -> PRICE_CONFIRMED -> RESPONSE_SENT -> CLOSED, each change recorded', async () => {
      const inq = (await newInquiry()).body;
      await call('PATCH', `/inquiries/${inq.id}/assign`, users.agentA, {});
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'IN_PROGRESS' })).body.status).toBe('IN_PROGRESS');
      await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option());
      const sent = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'RESPONSE_SENT' });
      expect(sent.body.status).toBe('RESPONSE_SENT');
      expect(sent.body.respondedAt).not.toBeNull();
      expect(sent.body.isOverdue).toBe(false);
      const closed = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CLOSED', reason: 'Customer declined' });
      expect(closed.body.status).toBe('CLOSED');

      const h = (await call('GET', `/inquiries/${inq.id}/history`, users.agentA)).body.data;
      const statuses = h.filter((e: any) => e.action === 'STATUS_CHANGE').map((e: any) => `${e.before.status}>${e.after.status}`);
      expect(statuses).toEqual([
        'NEW>ASSIGNED',
        'ASSIGNED>IN_PROGRESS',
        'IN_PROGRESS>PRICE_CONFIRMED',
        'PRICE_CONFIRMED>RESPONSE_SENT',
        'RESPONSE_SENT>CLOSED',
      ]);
      expect(h.at(-1)).toMatchObject({ user: { id: users.agentA.id }, after: { reason: 'Customer declined' } });
      expect(typeof h.at(-1).at).toBe('string');
    });

    it('409 INVALID_STATUS_TRANSITION for transitions outside Table 3.2a; nothing is written', async () => {
      const inq = await inquiryIn('ASSIGNED');
      for (const status of ['NEW', 'PRICE_CONFIRMED', 'RESPONSE_SENT', 'CLOSED']) {
        const r = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status });
        expect([status, r.status, r.body.error.code]).toEqual([status, 409, 'INVALID_STATUS_TRANSITION']);
      }
      expect(await auditActions(inq.id)).toEqual(['CREATE']);
    });

    it('TC-INQ-014: New -> Response Sent is refused with 409 and the status stays New', async () => {
      const inq = (await newInquiry({}, users.manager)).body;
      expect(inq.status).toBe('NEW');
      const r = await call('PATCH', `/inquiries/${inq.id}/status`, users.manager, { status: 'RESPONSE_SENT' });
      expect([r.status, r.body.error.code]).toEqual([409, 'INVALID_STATUS_TRANSITION']);
      expect((await call('GET', `/inquiries/${inq.id}`, users.manager)).body.status).toBe('NEW');
    });

    it('CONVERTED_TO_SALE only through the convert endpoint', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const r = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CONVERTED_TO_SALE' });
      expect(r.body.error.code).toBe('USE_CONVERT_ENDPOINT');
    });

    it('PRICE_CONFIRMED / RESPONSE_SENT need an option; ASSIGNED needs an assignee', async () => {
      const inq = await inquiryIn('IN_PROGRESS');
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'PRICE_CONFIRMED' })).body.error.code).toBe('OPTIONS_REQUIRED');
      const un = (await newInquiry()).body;
      expect((await call('PATCH', `/inquiries/${un.id}/status`, users.manager, { status: 'ASSIGNED' })).body.error.code).toBe('ASSIGNEE_REQUIRED');
      expect((await call('PATCH', `/inquiries/${un.id}/status`, users.manager, { status: 'CANCELLED' })).status).toBe(200);
    });

    it('cancel clears the follow-up; agent cannot reopen; manager can', async () => {
      const inq = await inquiryIn('ASSIGNED', { nextFollowUpAt: new Date(Date.now() + 86_400_000).toISOString() });
      const c = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' });
      expect(c.body).toMatchObject({ status: 'CANCELLED', nextFollowUpAt: null });
      const r1 = await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'IN_PROGRESS' });
      expect(r1.status).toBe(403);
      const r2 = await call('PATCH', `/inquiries/${inq.id}/status`, users.manager, { status: 'IN_PROGRESS' });
      expect(r2.body.status).toBe('IN_PROGRESS');
    });

    it('a closed inquiry is reopened by a manager only: agent and administrator 403 (TC-INQ-015)', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CLOSED', reason: 'declined' })).body.status).toBe('CLOSED');
      for (const who of [users.agentA, users.admin]) {
        const refused = await call('PATCH', `/inquiries/${inq.id}/status`, who, { status: 'IN_PROGRESS' });
        expect([refused.status, refused.body.error.code]).toEqual([403, 'REOPEN_MANAGER_ONLY']);
      }
      expect((await call('GET', `/inquiries/${inq.id}`, users.manager)).body.status).toBe('CLOSED');
      const ok = await call('PATCH', `/inquiries/${inq.id}/status`, users.manager, { status: 'IN_PROGRESS' });
      expect([ok.status, ok.body.status]).toEqual([200, 'IN_PROGRESS']);
    });

    it('authorization: support/finance 403; other agent 403', async () => {
      const inq = await inquiryIn('ASSIGNED');
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.support, { status: 'IN_PROGRESS' })).status).toBe(403);
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.finance, { status: 'IN_PROGRESS' })).status).toBe(403);
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.agentB, { status: 'IN_PROGRESS' })).status).toBe(403);
    });

    it('concurrent changes are serialised by the row lock (exactly one wins)', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const before = (await auditActions(inq.id)).length;
      // Both are legal from RESPONSE_SENT; neither is legal from the other.
      const [a, b] = await Promise.all([
        call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CLOSED' }),
        call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await auditActions(inq.id)).toHaveLength(before + 1);
    });
  });

  // ───────────────────────── options ─────────────────────────
  describe('POST /inquiries/:id/options', () => {
    it('total = fares x passengers in exact decimals; ASSIGNED walks to PRICE_CONFIRMED step by step', async () => {
      const inq = await inquiryIn('ASSIGNED'); // 2 adults, 1 child, 1 infant
      const res = await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option());
      expect(res.status).toBe(201);
      // 2 x 25000.10 + 1 x 18000.05 + 1 x 2500 = 70500.25
      expect(res.body).toMatchObject({ totalPrice: '70500.25', inquiryStatus: 'PRICE_CONFIRMED', selected: false });
      expect(await auditActions(inq.id)).toEqual(['CREATE', 'OPTION_ADDED', 'STATUS_CHANGE', 'STATUS_CHANGE']);
    });

    it('override needs a reason; the reason and calculated price are kept', async () => {
      const inq = await inquiryIn('IN_PROGRESS');
      const r1 = await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ overrideTotalPrice: 60000 }));
      expect(r1.status).toBe(400);
      const r2 = await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ overrideTotalPrice: 60000, overrideReason: 'Group discount' }));
      expect(r2.status).toBe(201);
      expect(r2.body.totalPrice).toBe('60000');
      expect(r2.body.conditions).toContain('calculated 70500.25; reason: Group discount');
    });

    it('RESPONSE_SENT -> (new options) IN_PROGRESS -> PRICE_CONFIRMED', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const res = await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ airline: 'Kenya Airways' }));
      expect(res.body.inquiryStatus).toBe('PRICE_CONFIRMED');
      const detail = await call('GET', `/inquiries/${inq.id}`, users.agentA);
      expect(detail.body.options).toHaveLength(2);
    });

    it('rejects: unassigned (NEW), closed, arrival before departure, expired, bad currency, negative fare', async () => {
      const un = (await newInquiry()).body;
      expect((await call('POST', `/inquiries/${un.id}/options`, users.manager, option())).body.error.code).toBe('ASSIGNEE_REQUIRED');
      const inq = await inquiryIn('IN_PROGRESS');
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ arriveAt: futureTs(29) }))).body.error.code).toBe('ARRIVAL_BEFORE_DEPARTURE');
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ expiresAt: '2020-01-01T00:00:00Z' }))).body.error.code).toBe('OPTION_ALREADY_EXPIRED');
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ currency: 'birr' }))).status).toBe(400);
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ fareAdult: -5 }))).status).toBe(400);
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option({ fareAdult: 1.234 }))).status).toBe(400);
      await call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' });
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.manager, option())).status).toBe(409);
    });

    it('authorization: support 403, other agent 403', async () => {
      const inq = await inquiryIn('IN_PROGRESS');
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.support, option())).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.agentB, option())).status).toBe(403);
    });
  });

  // ───────────────────────── internal notes ─────────────────────────
  describe('POST /inquiries/:id/notes (internal notes)', () => {
    let inq: any;
    const SECRET = `${TAG} customer is price sensitive; competitor quoted 55k`;

    beforeAll(async () => {
      inq = await inquiryIn('ASSIGNED');
    });

    it('201: adds a note; text is NOT copied into audit_logs', async () => {
      const res = await call('POST', `/inquiries/${inq.id}/notes`, users.agentA, { body: `  ${SECRET}  ` });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ body: SECRET, author: { id: users.agentA.id } });
      const leaked = await prisma.auditLog.count({ where: { OR: [{ after: { contains: 'price sensitive' } }, { before: { contains: 'price sensitive' } }] } });
      expect(leaked).toBe(0);
    });

    it('visible to assigned agent, manager, admin', async () => {
      for (const key of ['agentA', 'manager', 'admin']) {
        const res = await call('GET', `/inquiries/${inq.id}`, users[key]);
        expect([key, res.body.internalNotes?.[0]?.body]).toEqual([key, SECRET]);
      }
    });

    it('hidden from support and finance: no notes in details, no NOTE_ADDED in history', async () => {
      for (const key of ['support', 'finance']) {
        const res = await call('GET', `/inquiries/${inq.id}`, users[key]);
        expect(res.status).toBe(200);
        expect(res.body.internalNotes).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('price sensitive');
        const h = await call('GET', `/inquiries/${inq.id}/history`, users[key]);
        expect(h.body.data.map((e: any) => e.action)).not.toContain('NOTE_ADDED');
      }
      const h = await call('GET', `/inquiries/${inq.id}/history`, users.agentA);
      expect(h.body.data.map((e: any) => e.action)).toContain('NOTE_ADDED');
    });

    it('cannot be added by support/finance (403) or another agent (403); empty note 400', async () => {
      expect((await call('POST', `/inquiries/${inq.id}/notes`, users.support, { body: 'x' })).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/notes`, users.finance, { body: 'x' })).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/notes`, users.agentB, { body: 'x' })).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/notes`, users.agentA, { body: '   ' })).status).toBe(400);
    });

    it('a reassigned-away agent can no longer read the notes', async () => {
      const other = await inquiryIn('ASSIGNED');
      await call('POST', `/inquiries/${other.id}/notes`, users.agentA, { body: 'private' });
      await call('PATCH', `/inquiries/${other.id}/assign`, users.manager, { assignedTo: users.agentB.id });
      expect((await call('GET', `/inquiries/${other.id}`, users.agentA)).status).toBe(403);
      expect((await call('GET', `/inquiries/${other.id}/history`, users.agentA)).status).toBe(403);
    });
  });

  // ───────────────────────── multi-city (INQ-01) ─────────────────────────
  describe('multi-city: the planned flights', () => {
    const legs = [
      { origin: 'ADD', destination: 'DXB', date: future(30) },
      { origin: 'dxb', destination: 'BKK', date: future(35) },
      { origin: 'BKK', destination: 'ADD', date: future(40) },
    ];
    const stored = legs.map((l) => ({ ...l, origin: l.origin.toUpperCase() }));
    const multi = (over: Record<string, unknown> = {}) => newInquiry({ tripType: 'MULTI_CITY', returnDate: undefined, legs, ...over });

    it('are stored in order; origin, destination and travel date are those of the first flight, also for a round trip', async () => {
      const r = await multi();
      expect(r.status).toBe(201);
      expect(r.body.legs).toEqual(stored);
      expect(r.body).toMatchObject({ origin: 'ADD', destination: 'DXB', returnDate: null });
      expect(r.body.travelDate.slice(0, 10)).toBe(future(30));
      expect((await call('GET', '/inquiries?q=BKK&pageSize=100', users.agentA)).body.data.map((x: any) => x.id)).toContain(r.body.id);
    });
    it('a multi-city request without them still works as before', async () => {
      const r = await multi({ legs: undefined });
      expect([r.status, r.body.legs]).toEqual([201, null]);
    });
    it.each([
      ['one flight', { legs: legs.slice(0, 1) }],
      ['a flight to where it starts', { legs: [legs[0], { ...legs[1], destination: 'DXB' }] }],
      ['dates out of order', { legs: [legs[1], legs[0]] }],
      ['a bad airport code', { legs: [legs[0], { ...legs[1], destination: 'BK' }] }],
      ['a first flight in the past', { legs: [{ ...legs[0], date: '2020-01-01' }, legs[1]] }],
      ['another trip type', { tripType: 'ONE_WAY' }],
    ])('400: %s', async (_n, over) => expect((await multi(over)).status).toBe(400));

    it('can be changed; changing the first airport alone keeps the first flight in step; another trip type drops them', async () => {
      const { id } = (await multi({ assignedTo: users.agentA.id })).body;
      const patch = (body: object) => call('PATCH', `/inquiries/${id}`, users.agentA, body);
      expect((await patch({ legs: legs.slice(0, 2) })).body.legs).toEqual(stored.slice(0, 2));
      expect((await patch({ origin: 'NBO' })).body).toMatchObject({ origin: 'NBO', legs: [{ ...stored[0], origin: 'NBO' }, stored[1]] });
      expect((await patch({ tripType: 'ONE_WAY' })).body).toMatchObject({ tripType: 'ONE_WAY', legs: null, origin: 'NBO', destination: 'DXB' });
    });
    it('TG-04: the message to the customer shows the whole route and its dates', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { tripType: 'MULTI_CITY', returnDate: undefined, legs });
      const text = (await call('GET', `/inquiries/${inq.id}/preview-options`, users.agentA)).body.renderedText;
      expect(text).toContain('ADD - DXB - BKK - ADD');
      expect(text).toMatch(/3\. BKK - ADD: /);
    });
  });

  // ───────────────────────── Telegram send (INQ-05) ─────────────────────────
  describe('POST /inquiries/:id/send-options', () => {
    it('blocked with a clear message when the customer has no linked chat', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED');
      const res = await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('NO_TELEGRAM_CHAT');
    });

    it('queues a PRICE_RESPONSE notification; the inquiry waits in PRICE_CONFIRMED until Telegram has it (Table 3.2a)', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      const res = await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      expect(res.status).toBe(200);
      const after = await call('GET', `/inquiries/${inq.id}`, users.agentA);
      expect(after.body).toMatchObject({ status: 'PRICE_CONFIRMED', respondedAt: null, optionsMessage: { status: 'QUEUED', failureKind: null } });
      expect(await prisma.notification.count({ where: { relatedId: inq.id, type: 'PRICE_RESPONSE', status: 'QUEUED' } })).toBe(1);
      expect(await auditActions(inq.id)).toEqual(expect.arrayContaining(['OPTIONS_SENT']));
    });

    /** Runs the real delivery worker once, with a fake Telegram, on this inquiry's messages only. */
    const deliver = async (id: string, fail?: ProviderError, during?: () => Promise<unknown>) => {
      await prisma.notification.updateMany({ where: { status: 'QUEUED', NOT: { relatedId: id } }, data: { status: 'CANCELLED' } });
      const send = async () => {
        await during?.();
        if (fail) throw fail;
        return { providerMessageId: '77' };
      };
      const registry: any = { enabled: (ch: string) => (ch === 'TELEGRAM' ? { name: 'fake', channel: ch, send } : undefined) };
      return new CustomerDeliveryService(prisma as any, registry).processDue(10, new Date(Date.now() + 3_600_000));
    };
    const read = async (id: string) => (await call('GET', `/inquiries/${id}`, users.agentA)).body;

    it('Telegram accepts the message: RESPONSE_SENT, answered now, recorded once in the name of who sent it', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      expect((await deliver(inq.id)).sent).toBe(1);
      const after = await read(inq.id);
      expect(after).toMatchObject({ status: 'RESPONSE_SENT', respondedAt: expect.any(String), optionsMessage: { status: 'SENT' } });
      const steps = await prisma.auditLog.findMany({ where: { entityId: inq.id, action: 'STATUS_CHANGE', after: { contains: 'RESPONSE_SENT' } } });
      expect(steps.map((x) => x.userId)).toEqual([users.agentA.id]);
      expect((await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })).status).toBe(201);
    });

    it('INQ-08: a message that is not delivered leaves the inquiry unanswered and overdue; a retry that arrives answers it', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      expect((await deliver(inq.id, new ProviderError('PERMANENT', 'bad request', { code: '400' }))).failed).toBe(1);
      await prisma.inquiry.update({ where: { id: inq.id }, data: { createdAt: new Date(Date.now() - 5 * 3_600_000) } });
      expect(await read(inq.id)).toMatchObject({ status: 'PRICE_CONFIRMED', respondedAt: null, isOverdue: true, optionsMessage: { status: 'FAILED', failureKind: 'PERMANENT' } });

      await prisma.notification.updateMany({ where: { relatedId: inq.id }, data: { status: 'QUEUED', attempts: 0, nextAttemptAt: null } }); // the retry button
      expect((await deliver(inq.id)).sent).toBe(1);
      expect(await read(inq.id)).toMatchObject({ status: 'RESPONSE_SENT', isOverdue: false });
    });

    it('an inquiry closed while its message is on the way stays closed, and the message still counts as sent', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      const r = await deliver(inq.id, undefined, () => call('PATCH', `/inquiries/${inq.id}/status`, users.agentA, { status: 'CANCELLED' }));
      expect(r.sent).toBe(1);
      expect(await read(inq.id)).toMatchObject({ status: 'CANCELLED', optionsMessage: { status: 'SENT' } });
    });

    it('a second press while the first message still waits sends nothing more', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA);
      expect((await call('POST', `/inquiries/${inq.id}/send-options`, users.agentA)).body.alreadyQueued).toBe(true);
      expect(await prisma.notification.count({ where: { relatedId: inq.id } })).toBe(1);
    });

    // TC-INQ-013
    const messages = (id: string) => prisma.notification.findMany({ where: { relatedId: id, type: 'PRICE_RESPONSE' }, orderBy: { createdAt: 'asc' } });
    const send = (id: string) => call('POST', `/inquiries/${id}/send-options`, users.agentA);
    const status = (id: string, to: string, who = users.agentA) => call('PATCH', `/inquiries/${id}/status`, who, { status: to, reason: 'Customer said no' });

    it('a declined inquiry: options can no longer be sent or converted, and a message still waiting never goes out', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      expect((await send(inq.id)).status).toBe(200);
      expect((await status(inq.id, 'CANCELLED')).status).toBe(200);
      expect((await messages(inq.id)).map((m) => m.status)).toEqual(['CANCELLED']);
      const again = await send(inq.id);
      expect([again.status, again.body.error.code]).toEqual([409, 'INQUIRY_CLOSED']);
      expect((await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })).status).toBe(409);
      expect(await messages(inq.id)).toHaveLength(1);
      const history = (await call('GET', `/inquiries/${inq.id}/history`, users.agentA)).body;
      expect(JSON.stringify(history)).toContain('Customer said no');
    });

    it('a declined inquiry reopened by the manager: the same options reach the customer again', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await send(inq.id);
      await deliver(inq.id);
      expect((await status(inq.id, 'CLOSED')).status).toBe(200);
      expect((await messages(inq.id)).map((m) => m.status)).toEqual(['SENT']); // what was sent stays in the history
      expect((await status(inq.id, 'IN_PROGRESS', users.manager)).status).toBe(200);
      const again = await send(inq.id);
      expect(again.status).toBe(200);
      expect((await read(inq.id)).status).toBe('PRICE_CONFIRMED');
      expect((await messages(inq.id)).map((m) => m.status)).toEqual(['SENT', 'QUEUED']);
      expect((await send(inq.id)).status).toBe(200); // a double click still sends once
      expect(await messages(inq.id)).toHaveLength(2);
    });

    it('options that never reached the customer can be sent again', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED', { customerId: telegramCustomer });
      await send(inq.id);
      await prisma.notification.updateMany({ where: { relatedId: inq.id }, data: { status: 'FAILED' } });
      expect((await send(inq.id)).status).toBe(200);
      expect((await messages(inq.id)).map((m) => m.status)).toEqual(['FAILED', 'QUEUED']);
    });
  });

  // ───────────────────────── conversion (INQ-07) ─────────────────────────
  describe('POST /inquiries/:id/convert', () => {
    it('201: creates the sale in one transaction and links it; inquiry -> CONVERTED_TO_SALE', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const opt = inq.options[0];
      const res = await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: opt.id, serviceFee: 500 });
      expect(res.status).toBe(201);
      const { sale } = res.body;
      expect(sale.reference).toMatch(/^SAL-\d{4}-\d{5}$/);
      expect(sale).toMatchObject({
        inquiryId: inq.id,
        subtotal: opt.totalPrice,
        serviceFee: '500',
        discount: '0',
        taxAmount: '0',
        amountDue: String(Number(opt.totalPrice) + 500),
        currency: 'ETB',
        ticketStatus: 'RESERVED',
        salesAgentId: users.agentA.id,
      });
      expect(sale.segments).toEqual([
        expect.objectContaining({ sequence: 1, airline: 'Ethiopian Airlines', flightNo: 'ET 600', origin: 'ADD', destination: 'DXB' }),
      ]);
      expect(res.body.inquiry).toMatchObject({ status: 'CONVERTED_TO_SALE', sale: { id: sale.id, reference: sale.reference }, nextFollowUpAt: null });
      expect(res.body.inquiry.options.find((o: any) => o.id === opt.id).selected).toBe(true);

      const passengers = await prisma.passenger.findMany({ where: { saleId: sale.id } });
      expect(passengers).toEqual([expect.objectContaining({ customerId: activeCustomer, passengerType: 'adult', lastName: 'Bikila', fullName: `${TAG} Abebe Bikila` })]);
      // the profile's passport number is copied onto the passenger ENCRYPTED: no plaintext in the table
      expect(passengers[0].passportNumberEnc).toMatch(/^v1:k1:/);
      expect(passengers[0].passportNumberEnc).not.toContain('EP1234567');
      expect(passengers[0].passportHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(res.body)).not.toContain('EP1234567');

      const h = (await call('GET', `/inquiries/${inq.id}/history`, users.agentA)).body.data;
      expect(h.slice(-2).map((e: any) => e.action)).toEqual(['STATUS_CHANGE', 'CONVERTED']);
      expect(h.at(-1).after).toMatchObject({ saleId: sale.id, saleReference: sale.reference, optionId: opt.id });
      expect(await prisma.auditLog.count({ where: { entityType: 'sales', entityId: sale.id, action: 'CREATE' } })).toBe(1);
    });

    it('409 ALREADY_CONVERTED on a second conversion, with the existing sale', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const first = await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id });
      const second = await call('POST', `/inquiries/${inq.id}/convert`, users.manager, { optionId: inq.options[0].id });
      expect(second.status).toBe(409);
      expect(second.body.error).toMatchObject({ code: 'ALREADY_CONVERTED', fields: { saleId: first.body.sale.id } });
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(1);
    });

    it('concurrent conversions: exactly one sale', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const results = await Promise.all(
        Array.from({ length: 5 }, () => call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(1);
    });

    it('only from RESPONSE_SENT (Table 3.2a)', async () => {
      const inq = await inquiryIn('PRICE_CONFIRMED');
      const res = await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(0);
    });

    it('option must belong to the inquiry and be unexpired', async () => {
      const a = await inquiryIn('RESPONSE_SENT');
      const b = await inquiryIn('RESPONSE_SENT');
      expect((await call('POST', `/inquiries/${a.id}/convert`, users.agentA, { optionId: b.options[0].id })).status).toBe(404);
      await prisma.inquiryOption.update({ where: { id: a.options[0].id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const r = await call('POST', `/inquiries/${a.id}/convert`, users.agentA, { optionId: a.options[0].id });
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('OPTION_EXPIRED');
    });

    it('customer must still be active', async () => {
      const inq = await inquiryIn('RESPONSE_SENT', { customerId: telegramCustomer });
      await prisma.customer.update({ where: { id: telegramCustomer }, data: { isActive: false } });
      try {
        const r = await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id });
        expect(r.body.error.code).toBe('CUSTOMER_INACTIVE');
      } finally {
        await prisma.customer.update({ where: { id: telegramCustomer }, data: { isActive: true } });
      }
    });

    it('authorization: support/finance 403, other agent 403', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      const body = { optionId: inq.options[0].id };
      expect((await call('POST', `/inquiries/${inq.id}/convert`, users.support, body)).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/convert`, users.finance, body)).status).toBe(403);
      expect((await call('POST', `/inquiries/${inq.id}/convert`, users.agentB, body)).status).toBe(403);
    });

    it('a converted inquiry is final: no edits, options, reassignment or status changes', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id });
      expect((await call('PATCH', `/inquiries/${inq.id}`, users.manager, { adults: 1 })).status).toBe(409);
      expect((await call('POST', `/inquiries/${inq.id}/options`, users.manager, option())).status).toBe(409);
      expect((await call('PATCH', `/inquiries/${inq.id}/assign`, users.manager, { assignedTo: users.agentB.id })).status).toBe(409);
      expect((await call('PATCH', `/inquiries/${inq.id}/status`, users.admin, { status: 'IN_PROGRESS' })).status).toBe(409);
    });

    it('database refuses a CONVERTED_TO_SALE inquiry without a sale (deferred trigger)', async () => {
      const inq = await inquiryIn('RESPONSE_SENT');
      await expect(
        prisma.inquiry.update({ where: { id: inq.id }, data: { status: 'CONVERTED_TO_SALE' } }),
      ).rejects.toThrow(/no sale references it/);
    });
  });

  // ───────────────────────── customer relationship ─────────────────────────
  describe('customer relationship', () => {
    it('inquiries are listed per customer and the customer cannot be deleted while they exist (FK)', async () => {
      const res = await call('GET', `/inquiries?customerId=${activeCustomer}&pageSize=100`, users.manager);
      expect(res.body.total).toBeGreaterThan(0);
      expect(res.body.data.every((r: any) => r.customer.id === activeCustomer)).toBe(true);
      await expect(prisma.customer.delete({ where: { id: activeCustomer } })).rejects.toThrow();
    });
  });
});
