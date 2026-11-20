import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { purgePayments } from './modules/payments/testing/payment-test-utils';

/**
 * Phase 3 critical business workflow, end to end, through the REAL application module with REAL JWT login
 * (no guard stubs) against a disposable PostgreSQL (opt-in: BENCH_DATABASE_URL, name must contain "bench"/"tmp").
 *
 * The tests run in order and share state: each step builds on the previous one. Steps whose functionality does
 * not exist yet (notification producers, customer support cases) are real assertions that FAIL; they are not skipped.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;
jest.setTimeout(60_000);

const TAG = `wf${Date.now().toString(36)}`;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ts = (n: number, h: number) => `${day(n)}T${String(h).padStart(2, '0')}:00:00.000Z`;

d('Phase 3 critical workflow (real app, real JWT, real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;

  const adminPw = 'AdminPass#1234';
  const tempPw = 'TempPass#1234';
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let customerId: string;
  let inquiryId: string;
  let optionId: string;
  let saleId: string;
  let saleReference: string;
  let amountDue: number;
  let paymentId: string;
  let supportCaseId: string;
  const entityIds = new Set<string>();

  const call = async (method: string, path: string, who: string | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };
  const login = async (key: string, email: string, password: string) => {
    const r = await call('POST', '/auth/login', null, { email, password });
    expect([key, r.status]).toEqual([key, 200]);
    tokens[key] = r.body.accessToken;
    return r.body;
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    process.env.DATABASE_URL = url; // must be set before the app (and its PrismaService) is created
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.PASSPORT_ENCRYPTION_OLD_KEYS;
    process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');

    prisma = new PrismaClient({ datasourceUrl: url });
    const admin = await prisma.user.create({
      data: { name: `${TAG} admin`, email: `${TAG}-admin@test.local`, passwordHash: await bcrypt.hash(adminPw, 10), role: UserRole.ADMIN, isActive: true, mustChangePassword: false },
    });
    ids.admin = admin.id;

    const { AppModule } = await import('./app.module');
    const { HttpExceptionFilter } = await import('./common/filters/http-exception.filter');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(ids);
    const sales = saleId ? [saleId] : [];
    const payments = (await prisma.payment.findMany({ where: { saleId: { in: sales } }, select: { id: true } })).map((p) => p.id);
    const all = [...entityIds, ...sales, ...payments, ...(supportCaseId ? [supportCaseId] : [])];
    await prisma.userNotification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: all } }, { userId: { in: userIds } }] } });
    await prisma.notification.deleteMany({ where: { customerId } });
    await prisma.supportCase.deleteMany({ where: { customerId } });
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
    await purgePayments(prisma, sales); // append-only ledger, FK is RESTRICT
    await prisma.sale.deleteMany({ where: { customerId } });
    await prisma.inquiry.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────── 1 ─────────────
  it('1. Admin creates a sales agent (and a finance officer); both can log in with the temporary password', async () => {
    await login('admin', `${TAG}-admin@test.local`, adminPw);
    const agent = await call('POST', '/users', 'admin', { name: `${TAG} Agent`, email: `${TAG}-agent@test.local`, temporaryPassword: tempPw, role: 'SALES_AGENT' });
    expect(agent.status).toBe(201);
    ids.agent = agent.body.id ?? agent.body.user?.id;
    const fin = await call('POST', '/users', 'admin', { name: `${TAG} Finance`, email: `${TAG}-fin@test.local`, temporaryPassword: tempPw, role: 'FINANCE_OFFICER' });
    expect(fin.status).toBe(201);
    ids.finance = fin.body.id ?? fin.body.user?.id;
    expect(JSON.stringify(agent.body)).not.toMatch(/passwordHash|\$2[aby]\$/);

    const a = await login('agent', `${TAG}-agent@test.local`, tempPw);
    await login('finance', `${TAG}-fin@test.local`, tempPw);
    expect(a.user.role).toBe('SALES_AGENT');
  });

  it('1b. A non-admin can NOT create users', async () => {
    const r = await call('POST', '/users', 'agent', { name: 'x', email: `${TAG}-evil@test.local`, temporaryPassword: tempPw, role: 'ADMIN' });
    expect(r.status).toBe(403);
  });

  // ───────────── 2 ─────────────
  it('2. Sales agent registers a customer', async () => {
    const r = await call('POST', '/customers', 'agent', {
      fullName: `${TAG} Abebe Bikila`,
      phone: `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      nationality: 'ET',
      passportNo: 'EP7654321',
      passportExpiry: day(3000),
    });
    expect(r.status).toBe(201);
    customerId = r.body.id;
    entityIds.add(customerId);
    expect(JSON.stringify(r.body)).not.toContain('EP7654321'); // passport is masked in API output
  });

  // ───────────── 3, 4 ─────────────
  it('3. Agent creates a travel inquiry', async () => {
    const r = await call('POST', '/inquiries', 'agent', {
      customerId,
      assignedTo: ids.agent,
      tripType: 'RETURN',
      origin: 'ADD',
      destination: 'DXB',
      travelDate: day(30),
      returnDate: day(40),
      adults: 2,
      children: 1,
      infants: 1,
      channel: 'telegram',
      notes: `${TAG} window seats`,
    });
    expect(r.status).toBe(201);
    inquiryId = r.body.id;
    entityIds.add(inquiryId);
    expect(r.body.status).toBe('ASSIGNED');
  });

  it('4. Agent adds travel options', async () => {
    expect((await call('PATCH', `/inquiries/${inquiryId}/status`, 'agent', { status: 'IN_PROGRESS' })).status).toBe(200);
    for (const [airline, fare] of [['Ethiopian Airlines', 25000], ['Emirates', 31000]] as const) {
      const r = await call('POST', `/inquiries/${inquiryId}/options`, 'agent', {
        airline,
        flightNumbers: 'ET 600, ET 601',
        departAt: ts(30, 8),
        arriveAt: ts(30, 13),
        stops: 0,
        travelClass: 'Economy',
        fareAdult: fare,
        fareChild: fare * 0.75,
        fareInfant: 2500,
        currency: 'ETB',
      });
      expect(r.status).toBe(201);
    }
    const g = await call('GET', `/inquiries/${inquiryId}`, 'agent');
    expect(g.body.options).toHaveLength(2);
    optionId = g.body.options.find((o: any) => o.airline === 'Ethiopian Airlines').id;
  });

  // ───────────── 5 ─────────────
  it('5. Agent follows up with the customer (note, follow-up date, options sent)', async () => {
    expect((await call('POST', `/inquiries/${inquiryId}/notes`, 'agent', { body: `${TAG} called customer, prefers Ethiopian` })).status).toBe(201);
    expect((await call('PATCH', `/inquiries/${inquiryId}`, 'agent', { nextFollowUpAt: ts(2, 9) })).status).toBe(200);
    expect((await call('PATCH', `/inquiries/${inquiryId}/status`, 'agent', { status: 'RESPONSE_SENT' })).status).toBe(200);
  });

  // ───────────── 6, 7 ─────────────
  it('6+7. Customer accepts an option; the inquiry converts into a sale (one transaction, price from the option)', async () => {
    const r = await call('POST', `/inquiries/${inquiryId}/convert`, 'agent', { optionId, serviceFee: 500 });
    expect(r.status).toBe(201);
    saleId = r.body.sale.id;
    saleReference = r.body.sale.reference;
    amountDue = Number(r.body.sale.amountDue);
    expect(saleReference).toMatch(/^SAL-\d{4}-\d{5}$/);
    expect(r.body.inquiry.status).toBe('CONVERTED_TO_SALE');
    expect(amountDue).toBeCloseTo(2 * 25000 + 18750 + 2500 + 500, 2);

    const again = await call('POST', `/inquiries/${inquiryId}/convert`, 'agent', { optionId });
    expect(again.status).toBe(409); // cannot be sold twice
  });

  // ───────────── 8 ─────────────
  it('8. Passengers are registered against the sale (passport stored encrypted, never returned in clear)', async () => {
    const mk = (firstName: string, passengerType: string, extra: Record<string, unknown> = {}) =>
      call('POST', `/sales/${saleId}/passengers`, 'agent', { firstName, lastName: 'Bikila', passengerType, dateOfBirth: passengerType === 'adult' ? '1988-02-02' : passengerType === 'child' ? '2018-02-02' : day(-200), ...extra });
    const a2 = await mk('Almaz', 'adult', { passportNumber: 'EP9990001', passportExpiryDate: day(3000) });
    expect(a2.status).toBe(201);
    expect((await mk('Dawit', 'child')).status).toBe(201);
    expect((await mk('Selam', 'infant')).status).toBe(201);
    expect(JSON.stringify(a2.body)).not.toContain('EP9990001');
    const list = await call('GET', `/sales/${saleId}/passengers`, 'agent');
    expect(list.status).toBe(200);
    const rows = list.body.data ?? list.body;
    expect(rows.length).toBe(4); // lead passenger copied at conversion + 3 registered
    const raw = await prisma.passenger.findMany({ where: { saleId } });
    expect(raw.every((p) => !JSON.stringify(p).includes('EP9990001'))).toBe(true);
  });

  // ───────────── 9, 10 ─────────────
  it('9+10. Customer pays part; agent records the payment (PENDING: it does not reduce the balance yet)', async () => {
    const r = await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: 20000, method: 'MOBILE_MONEY', transactionReference: `TX-${TAG}`.toUpperCase(), channel: 'Telebirr' });
    expect(r.status).toBe(201);
    paymentId = r.body.payment.id;
    expect(r.body.payment.status).toBe('PENDING');
    const bal = await call('GET', `/sales/${saleId}/payments`, 'agent');
    expect(Number(bal.body.balance.outstanding ?? bal.body.balance.balance ?? bal.body.balance)).toBeCloseTo(amountDue, 2);
  });

  // ───────────── 11 ─────────────
  it('11. Only the authorized accountant can confirm the payment (agent: 403; finance: 200)', async () => {
    expect((await call('PATCH', `/payments/${paymentId}/status`, 'agent', { status: 'CONFIRMED' })).status).toBe(403);
    const ok = await call('PATCH', `/payments/${paymentId}/status`, 'finance', { status: 'CONFIRMED' });
    expect(ok.status).toBe(200);
    expect(ok.body.payment?.status ?? ok.body.status).toBe('CONFIRMED');
  });

  // ───────────── 12 ─────────────
  it('12. System calculates the outstanding balance from confirmed payments', async () => {
    const bal = await call('GET', `/sales/${saleId}/payments`, 'finance');
    expect(bal.status).toBe(200);
    const b = bal.body.balance;
    const outstanding = Number(b.outstanding ?? b.balance ?? b);
    expect(outstanding).toBeCloseTo(amountDue - 20000, 2);
    // over-payment is refused
    const over = await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: amountDue, method: 'CASH' });
    expect([400, 409, 422]).toContain(over.status);
  });

  // ───────────── 13 ─────────────
  it('13. Notifications are generated by the business events (sale created, payment recorded/confirmed) for the right users', async () => {
    // every business action wrote exactly one outbox event, inside its own transaction
    const count = (type: string, aggregateId: string) => prisma.domainEvent.count({ where: { type, aggregateId } });
    expect(await count('sale.created', saleId)).toBe(1);
    expect(await count('payment.recorded', paymentId)).toBe(1);
    expect(await count('payment.confirmed', paymentId)).toBe(1); // the refused 403 attempt and nothing else recorded one
    // confirming again is a no-op and records nothing new
    expect((await call('PATCH', `/payments/${paymentId}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
    expect(await count('payment.confirmed', paymentId)).toBe(1);

    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    const dispatched = await app.get(DomainEventsDispatcher).processDue(500);
    expect(dispatched.failed).toBe(0);

    const mine = (r: any, relatedId: string) => (r.body.data ?? []).filter((n: any) => n.relatedId === relatedId);
    const agentInbox = await call('GET', '/notifications', 'agent');
    const financeInbox = await call('GET', '/notifications', 'finance');
    expect(agentInbox.status).toBe(200);
    // Finance learns a payment awaits confirmation (the agent who recorded it is not told about their own action)...
    expect(mine(financeInbox, paymentId).map((n: any) => n.type)).toEqual(['PAYMENT_RECEIVED']);
    expect(mine(agentInbox, paymentId).map((n: any) => n.type)).toEqual(['PAYMENT_CONFIRMED']);
    // ...and the agent learns it was confirmed (finance, who confirmed it, is not told).
    expect(mine(agentInbox, paymentId).some((n: any) => n.type === 'PAYMENT_RECEIVED')).toBe(false);
    expect(mine(financeInbox, paymentId).some((n: any) => n.type === 'PAYMENT_CONFIRMED')).toBe(false);
    // the agent created the sale themself: no notification about their own action
    expect(mine(agentInbox, saleId)).toEqual([]);
    // no contact data in notification text, and a second dispatch changes nothing
    expect(JSON.stringify([agentInbox.body, financeInbox.body])).not.toMatch(/\+251\d{6,}/);
    await app.get(DomainEventsDispatcher).processDue(500);
    expect(mine(await call('GET', '/notifications', 'agent'), paymentId)).toHaveLength(1);
  });

  // ───────────── 14 ─────────────
  it('14. A support case can be created for the sale/customer, worked by support staff, and its notes stay internal', async () => {
    const sup = await call('POST', '/users', 'admin', { name: `${TAG} Support`, email: `${TAG}-sup@test.local`, temporaryPassword: tempPw, role: 'SUPPORT_AGENT' });
    expect(sup.status).toBe(201);
    ids.support = sup.body.id ?? sup.body.user?.id;
    await login('support', `${TAG}-sup@test.local`, tempPw);

    const r = await call('POST', '/support-cases', 'agent', { customerId, saleId, subject: `${TAG} luggage question`, description: 'Customer asks about baggage allowance', priority: 'HIGH' });
    expect(r.status).toBe(201);
    supportCaseId = r.body.id;
    expect(r.body).toMatchObject({ status: 'OPEN', priority: 'HIGH', sale: { id: saleId } });
    expect(r.body.caseNumber).toMatch(/^SUP-\d{4}-\d{5}$/);

    expect((await call('PATCH', `/support-cases/${supportCaseId}/assign`, 'support', {})).status).toBe(200);
    expect((await call('POST', `/support-cases/${supportCaseId}/notes`, 'support', { body: `${TAG} internal only` })).status).toBe(201);
    expect((await call('PATCH', `/support-cases/${supportCaseId}/status`, 'support', { status: 'IN_PROGRESS' })).status).toBe(200);
    const done = await call('PATCH', `/support-cases/${supportCaseId}/status`, 'support', { status: 'RESOLVED', resolution: '25 kg allowance confirmed' });
    expect(done.status).toBe(200);
    expect(done.body.resolutionTimeMinutes).toBe(0);

    // the agent who opened it sees the case but not the internal note; it also shows on the customer's timeline
    const asAgent = await call('GET', `/support-cases/${supportCaseId}`, 'agent');
    expect(asAgent.status).toBe(200);
    expect(JSON.stringify(asAgent.body)).not.toContain('internal only');

    // support events reach the right people: the support agent heard about the new case, the opener about its resolution
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    await app.get(DomainEventsDispatcher).processDue(500);
    const types = async (who: string) => ((await call('GET', '/notifications', who)).body.data ?? []).filter((n: any) => n.relatedId === supportCaseId).map((n: any) => n.type);
    // the support agent hears about the new, unassigned case; their own later assign / resolve actions do not notify them...
    expect(await types('support')).toEqual(['SUPPORT_CASE_CREATED']);
    expect(await types('agent')).toEqual(['SUPPORT_CASE_RESOLVED']); // ...but the agent who opened it hears the outcome
    expect(await prisma.domainEvent.count({ where: { aggregateId: supportCaseId } })).toBe(3); // created, assigned, resolved
    const tl = await call('GET', `/customers/${customerId}/history`, 'agent');
    expect(JSON.stringify(tl.body)).toContain(r.body.caseNumber);
  });

  // ───────────── 15 ─────────────
  it('15. Every important action is in the audit history', async () => {
    const rows = await prisma.auditLog.findMany({ where: { OR: [{ userId: { in: Object.values(ids) } }, { entityId: { in: [saleId, paymentId, inquiryId, customerId, supportCaseId].filter(Boolean) } }] } });
    const seen = (type: string, action?: string) => rows.some((r) => r.entityType === type && (!action || r.action === action));
    expect(seen('users', 'CREATE')).toBe(true); // admin created the agent
    expect(seen('customers', 'CREATE')).toBe(true);
    expect(seen('inquiries', 'CREATE')).toBe(true);
    expect(rows.some((r) => r.entityId === inquiryId && r.action === 'CONVERTED')).toBe(true);
    expect(seen('sales', 'CREATE')).toBe(true);
    expect(rows.some((r) => r.entityType === 'support_cases' && r.entityId === supportCaseId && r.action === 'CREATE')).toBe(true);
    expect(rows.filter((r) => r.entityId === supportCaseId && r.action === 'STATUS_CHANGE').length).toBe(2);
    expect(seen('passengers')).toBe(true);
    expect(rows.some((r) => r.entityType === 'payments' && r.entityId === paymentId)).toBe(true);
    expect(rows.some((r) => r.entityId === paymentId && /CONFIRM/i.test(r.action))).toBe(true);
    // The recorded actor is the real person, not a placeholder.
    expect(rows.filter((r) => r.entityId === paymentId).some((r) => r.userId === ids.finance)).toBe(true);
    // Audit rows never contain passport numbers or password material.
    const leaks = rows.filter((r) => /EP7654321|EP9990001|passwordHash|TempPass/.test(JSON.stringify(r))).map((r) => `${r.entityType}:${r.action}`);
    expect(leaks).toEqual([]);

    const hist = await call('GET', `/sales/${saleId}/history`, 'agent');
    expect(hist.status).toBe(200);
  });

  it('16. Unauthenticated and cross-role access is refused across modules', async () => {
    for (const p of ['/customers', '/inquiries', '/sales', '/payments', '/notifications', '/airports', '/users']) {
      expect([p, (await call('GET', p, null)).status]).toEqual([p, 401]);
    }
    expect((await call('GET', '/users', 'agent')).status).toBe(403);
    expect((await call('POST', `/inquiries`, 'finance', { customerId })).status).toBe(403);
  });
});
