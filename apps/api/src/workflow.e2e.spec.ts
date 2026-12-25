import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { purgePayments } from './modules/payments/testing/payment-test-utils';
import { NotificationChannel } from '@prisma/client';
import type { DeliveryProvider, OutboundMessage } from './modules/integrations/common/delivery-provider';
import { eatToday } from './common/utils/eat-date';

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
// Counted from the agency's date (Addis Ababa), like the app; a UTC-based date is a day behind 00:00-03:00 there.
const day = (n: number) => new Date(Date.parse(`${eatToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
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
  let chatId: bigint;
  let dueDate: string;
  const fakeTelegram = {
    channel: NotificationChannel.TELEGRAM,
    name: 'fake',
    sent: [] as OutboundMessage[],
    isEnabled: () => true,
    async send(m: OutboundMessage) {
      this.sent.push(m);
      return { providerMessageId: String(5000 + this.sent.length) };
    },
    async health() {
      return { ok: true };
    },
  } satisfies DeliveryProvider & { sent: OutboundMessage[] };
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
    const setCookie = res.headers.get('set-cookie') ?? '';
    const refreshCookie = /refreshToken=([^;]+)/.exec(setCookie)?.[1];
    return { status: res.status, body: json, refreshCookie };
  };
  /** SEC-02: the refresh token travels only in the httpOnly cookie. */
  const refreshWith = async (token: string | undefined) => {
    const res = await fetch(`${base}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: `refreshToken=${token}` } });
    return { status: res.status };
  };
  const permanentPw = 'Permanent#5678';
  const login = async (key: string, email: string, password: string) => {
    let r = await call('POST', '/auth/login', null, { email, password });
    expect([key, r.status]).toEqual([key, 200]);
    tokens[key] = r.body.accessToken;
    if (r.body.user.mustChangePassword) {
      // a user holding a temporary password can do nothing else until it is replaced (enforced by the guard)
      expect([key, (await call('POST', '/auth/change-password', key, { currentPassword: password, newPassword: permanentPw })).status]).toEqual([key, 201]);
      r = await call('POST', '/auth/login', null, { email, password: permanentPw });
      expect([key, r.status]).toEqual([key, 200]);
      tokens[key] = r.body.accessToken;
    }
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
    if (!prisma || !customerId) return; // without it the filters below would match every row
    const userIds = Object.values(ids);
    const sales = saleId ? [saleId] : [];
    const payments = (await prisma.payment.findMany({ where: { saleId: { in: sales } }, select: { id: true } })).map((p) => p.id);
    const all = [...entityIds, ...sales, ...payments, ...(supportCaseId ? [supportCaseId] : [])];
    await prisma.userNotification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: all } }, { userId: { in: userIds } }] } });
    await prisma.deliveryAttempt.deleteMany({ where: { targetId: { in: (await prisma.notification.findMany({ where: { customerId }, select: { id: true } })).map((n) => n.id) } } });
    await prisma.notification.deleteMany({ where: { customerId } });
    await prisma.telegramChat.deleteMany({ where: { customerId } });
    await prisma.supportCase.deleteMany({ where: { customerId } });
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
    const customerSales = (await prisma.sale.findMany({ where: { customerId }, select: { id: true } })).map((x) => x.id);
    await prisma.domainEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { aggregateId: { in: customerSales } }] } }); // outbox rows written by the actions above (scheduler events have no actor)
    await purgePayments(prisma, customerSales); // append-only ledger, FK is RESTRICT
    await prisma.sale.deleteMany({ where: { customerId } });
    await prisma.inquiry.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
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

  it('1c. A temporary password must be replaced before anything else works; the change ends old sessions; tokens are hashed at rest', async () => {
    const email = `${TAG}-tmp@test.local`.toUpperCase().replace('@TEST.LOCAL', '@Test.Local'); // mixed case on purpose
    const created = await call('POST', '/users', 'admin', { name: `${TAG} Temp`, email, temporaryPassword: tempPw, role: 'SALES_AGENT' });
    expect(created.status).toBe(201);
    ids.tmp = created.body.id ?? created.body.user?.id;
    expect(created.body.email).toBe(email.toLowerCase()); // stored the way login looks it up
    expect((await call('POST', '/users', 'admin', { name: 'dup', email: email.toLowerCase(), temporaryPassword: tempPw, role: 'SALES_AGENT' })).status).toBe(409); // same address, any case

    // first login (any case of the address works)
    const first = await call('POST', '/auth/login', null, { email, password: tempPw });
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    tokens.tmp = first.body.accessToken;
    const refresh1 = decodeURIComponent(first.refreshCookie as string);
    expect(first.body.refreshToken).toBeUndefined(); // never readable by page scripts (SEC-02)

    // the refresh token is stored only as a hash
    const stored = await prisma.refreshToken.findMany({ where: { userId: ids.tmp } });
    expect(stored).toHaveLength(1);
    expect(stored[0].token).toMatch(/^[0-9a-f]{64}$/);
    expect(stored[0].token).not.toBe(refresh1);

    // everything except "change password / who am I / log out" is refused until the password is replaced
    for (const path of ['/customers', '/inquiries', '/sales', '/notifications', '/notifications/preferences']) {
      const r = await call('GET', path, 'tmp');
      expect([path, r.status, r.body.error.code]).toEqual([path, 403, 'PASSWORD_CHANGE_REQUIRED']);
    }
    expect((await call('POST', '/customers', 'tmp', { fullName: 'X Y', phone: '+251911000001' })).status).toBe(403);
    expect((await call('GET', '/auth/me', 'tmp')).status).toBe(200);

    // password rules: letters AND numbers, at least 8, and not the same as the current one
    expect((await call('POST', '/auth/change-password', 'tmp', { currentPassword: tempPw, newPassword: 'short1' })).status).toBe(400);
    expect((await call('POST', '/auth/change-password', 'tmp', { currentPassword: tempPw, newPassword: 'onlyletters' })).status).toBe(400);
    const same = await call('POST', '/auth/change-password', 'tmp', { currentPassword: tempPw, newPassword: tempPw });
    expect([same.status, same.body.error.code]).toEqual([400, 'NEW_PASSWORD_UNCHANGED']);
    expect((await call('POST', '/auth/change-password', 'tmp', { currentPassword: 'wrong-current-1', newPassword: permanentPw })).status).toBe(401);

    const changed = await call('POST', '/auth/change-password', 'tmp', { currentPassword: tempPw, newPassword: permanentPw });
    expect(changed.status).toBe(201);
    // the same token now works everywhere (the flag is read fresh on every request)
    expect((await call('GET', '/customers', 'tmp')).status).toBe(200);
    // ...but the sessions opened with the old password are gone
    expect(await prisma.refreshToken.count({ where: { userId: ids.tmp } })).toBe(0);
    const reuse = await refreshWith(refresh1);
    expect(reuse.status).toBe(401);
    // and the old (temporary) password no longer logs in
    expect((await call('POST', '/auth/login', null, { email, password: tempPw })).status).toBe(401);
    expect((await call('POST', '/auth/login', null, { email, password: permanentPw })).status).toBe(200);
  });

  it('1d. An administrator resetting a password, or deactivating / re-roling a user, ends that user\'s sessions at once', async () => {
    const a = await call('POST', '/auth/login', null, { email: `${TAG}-tmp@test.local`, password: permanentPw });
    expect(a.status).toBe(200);
    expect(await prisma.refreshToken.count({ where: { userId: ids.tmp } })).toBeGreaterThan(0);
    expect((await call('POST', `/users/${ids.tmp}/reset-password`, 'admin', { temporaryPassword: 'Reset#Temp99' })).status).toBe(201);
    expect(await prisma.refreshToken.count({ where: { userId: ids.tmp } })).toBe(0);
    expect((await refreshWith(a.refreshCookie)).status).toBe(401);
    // the reset puts them back in "must change password"
    const again = await call('POST', '/auth/login', null, { email: `${TAG}-tmp@test.local`, password: 'Reset#Temp99' });
    expect(again.body.user.mustChangePassword).toBe(true);
    expect(await prisma.refreshToken.count({ where: { userId: ids.tmp } })).toBe(1);
    expect((await call('PATCH', `/users/${ids.tmp}`, 'admin', { isActive: false })).status).toBe(200);
    expect(await prisma.refreshToken.count({ where: { userId: ids.tmp } })).toBe(0);
    // a deactivated user's access token stops working immediately (it is re-checked on every request)
    expect((await call('GET', '/auth/me', null)).status).toBe(401);
    const me = await fetch(`${base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${again.body.accessToken}` } });
    expect(me.status).toBe(401);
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

  it('2b. The passport number is encrypted in the database, masked in every response, absent from the audit log, and revealed only to roles that sell, with an audit entry', async () => {
    const NUMBER = 'EP7654321';
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    // at rest: ciphertext and a keyed hash, never the number (the plaintext column no longer exists)
    expect(row.passportNoEnc).toMatch(/^v1:k1:/);
    expect(row.passportNoEnc).not.toContain(NUMBER);
    expect(row.passportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(row)).not.toContain('passportNo');
    const columns = await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'passport_no'`;
    expect(columns[0].n).toBe(0);

    // in the audit log: nothing recoverable, but the change is visible through a short digest
    const audits = await prisma.auditLog.findMany({ where: { entityId: customerId } });
    expect(JSON.stringify(audits)).not.toContain(NUMBER);
    expect(JSON.stringify(audits)).not.toContain(row.passportNoEnc!);
    expect(JSON.stringify(audits)).not.toContain(row.passportHash!);
    expect(JSON.parse(audits.find((a) => a.action === 'CREATE')!.after!)).toMatchObject({ hasPassport: true, passportDigest: row.passportHash!.slice(0, 10) });

    // in responses: masked everywhere a customer is returned
    const masked = '*****4321';
    const one = await call('GET', `/customers/${customerId}`, 'agent');
    expect(one.body).toMatchObject({ passportNo: masked, hasPassport: true });
    expect(one.body).not.toHaveProperty('passportNoEnc');
    expect(one.body).not.toHaveProperty('passportHash');
    const list = await call('GET', `/customers?q=${customerId.slice(0, 0)}${TAG}`, 'agent');
    expect(list.status).toBe(200);
    expect(JSON.stringify([one.body, list.body])).not.toContain(NUMBER);

    // a client that sends the masked value back (an edit form) does not overwrite the real number
    const before = (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).passportNoEnc;
    expect((await call('PATCH', `/customers/${customerId}`, 'agent', { notes: 'edited', passportNo: masked })).status).toBe(200);
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).passportNoEnc).toBe(before);

    // exact-number search works (through the keyed hash); a fragment does not match
    const exact = await call('GET', `/customers?q=${NUMBER}`, 'agent');
    expect(exact.body.data.map((c: any) => c.id)).toContain(customerId);
    expect((await call('GET', `/customers?q=${NUMBER.slice(0, 6)}`, 'agent')).body.data.map((c: any) => c.id)).not.toContain(customerId);

    // reveal: roles that sell, audited; finance refused; unauthenticated refused
    expect((await call('GET', `/customers/${customerId}?revealPassport=true`, null)).status).toBe(401);
    const denied = await call('GET', `/customers/${customerId}?revealPassport=true`, 'finance');
    expect([denied.status, denied.body.error.code]).toEqual([403, 'REVEAL_FORBIDDEN']);
    expect(await prisma.auditLog.count({ where: { entityId: customerId, action: 'PASSPORT_REVEALED' } })).toBe(0);
    const shown = await call('GET', `/customers/${customerId}?revealPassport=true`, 'agent');
    expect(shown.status).toBe(200);
    expect(shown.body.passportNo).toBe(NUMBER);
    const revealed = await prisma.auditLog.findMany({ where: { entityId: customerId, action: 'PASSPORT_REVEALED' } });
    expect(revealed).toHaveLength(1);
    expect(revealed[0].userId).toBe(ids.agent);
    expect(JSON.stringify(revealed)).not.toContain(NUMBER);
    // a plain read afterwards is masked again and writes no reveal entry
    expect((await call('GET', `/customers/${customerId}`, 'agent')).body.passportNo).toBe(masked);
    expect(await prisma.auditLog.count({ where: { entityId: customerId, action: 'PASSPORT_REVEALED' } })).toBe(1);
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
    dueDate = day(15);
    const r = await call('POST', `/inquiries/${inquiryId}/convert`, 'agent', { optionId, serviceFee: 500, paymentDueDate: dueDate });
    expect(r.status).toBe(201);
    expect(String(r.body.sale.paymentDueDate).slice(0, 10)).toBe(dueDate); // the due date rides along with the conversion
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
    expect((await mk('Dawit', 'child', { passportNumber: 'EP9990002', passportExpiryDate: day(3000) })).status).toBe(201);
    expect((await mk('Selam', 'infant', { passportNumber: 'EP9990003', passportExpiryDate: day(3000) })).status).toBe(201);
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
    // paying more than is owed is allowed (SAL-03), but unconfirmed money changes nothing; this one was a mistake and is cancelled
    const over = await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: amountDue, method: 'CASH' });
    expect(over.status).toBe(201);
    expect(Number(over.body.balance.outstanding)).toBeCloseTo(amountDue - 20000, 2);
    const cancelled = await call('PATCH', `/payments/${over.body.payment.id}/status`, 'finance', { status: 'CANCELLED', reason: 'Recorded by mistake' });
    expect(cancelled.status).toBe(200);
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
    // ...but the agent who opened it hears the progress (status change, as an UPDATE, not a new case) and the outcome
    expect((await types('agent')).sort()).toEqual(['SUPPORT_CASE_RESOLVED', 'SUPPORT_CASE_UPDATED']);
    const evTypes = (await prisma.domainEvent.findMany({ where: { aggregateId: supportCaseId }, select: { type: true } })).map((e) => e.type).sort();
    expect(evTypes).toEqual(['support_case.assigned', 'support_case.created', 'support_case.resolved', 'support_case.status_changed']); // the internal note records none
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

  // ═══════════════════════ Phase 4: integrations and automation ═══════════════════════

  it('17. Staff preferences: in-app is on by default (essential types always); Telegram / e-mail are optional, validated, and never required', async () => {
    expect((await call('GET', '/notifications/preferences', null)).status).toBe(401);
    const got = await call('GET', '/notifications/preferences', 'agent'); // not read as a notification id
    expect(got.status).toBe(200);
    // Phase 4.3: in-app is on unless switched off per type, and the essential types can never be switched off
    expect(got.body).toMatchObject({ inApp: { defaultEnabled: true, essentialTypes: expect.arrayContaining(['PAYMENT_OVERDUE', 'CUSTOMER_MESSAGE_FAILED']) }, preferences: [], channels: { telegram: { available: false, linked: false }, email: { available: false } } });
    expect(got.body.channels.email.address).toMatch(/^.\*\*\*@test\.local$/);

    for (const body of [{}, { preferences: [] }, { preferences: [{ type: 'NOPE', channel: 'EMAIL', enabled: true }] }, { preferences: [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: 'yes' }] }, { preferences: [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: true, extra: 1 }] }]) {
      expect([JSON.stringify(body), (await call('PUT', '/notifications/preferences', 'agent', body)).status]).toEqual([JSON.stringify(body), 400]);
    }
    // in-app: switching it on is the default (accepted, nothing stored); an essential type can never be switched off
    expect((await call('PUT', '/notifications/preferences', 'agent', { preferences: [{ type: 'NEW_SALE', channel: 'IN_APP', enabled: true }] })).status).toBe(200);
    const essential = await call('PUT', '/notifications/preferences', 'agent', { preferences: [{ type: 'PAYMENT_OVERDUE', channel: 'IN_APP', enabled: false }] });
    expect([essential.status, essential.body.error.code]).toEqual([409, 'ESSENTIAL_NOTIFICATION']);
    // neither provider is configured here: turning a channel on is refused, nothing is stored, the core workflow is unaffected
    const email = await call('PUT', '/notifications/preferences', 'agent', { preferences: [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: true }] });
    expect([email.status, email.body.error.code]).toEqual([409, 'CHANNEL_NOT_AVAILABLE']);
    const link = await call('POST', '/notifications/preferences/telegram-link', 'agent');
    expect([link.status, link.body.error.code]).toEqual([409, 'TELEGRAM_NOT_CONFIGURED']);
    expect(await prisma.notificationPreference.count({ where: { userId: ids.agent } })).toBe(0);
    expect((await call('DELETE', '/notifications/preferences/telegram-link', 'agent')).status).toBe(204);
  });

  it('18. The payment due date on a sale is validated, editable, and audited', async () => {
    const sale = await call('GET', `/sales/${saleId}`, 'agent');
    const version = sale.body.version;
    const patch = (body: Record<string, unknown>) => call('PATCH', `/sales/${saleId}`, 'agent', { version, ...body });
    const before = await patch({ paymentDueDate: '2000-01-01' });
    expect([before.status, before.body.error.code]).toEqual([400, 'PAYMENT_DUE_BEFORE_SALE']);
    expect((await patch({ paymentDueDate: 'not-a-date' })).status).toBe(400);
    const cleared = await patch({ paymentDueDate: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.paymentDueDate).toBeNull();
    const restored = await call('PATCH', `/sales/${saleId}`, 'agent', { version: cleared.body.version, paymentDueDate: dueDate });
    expect(restored.status).toBe(200);
    expect(String(restored.body.paymentDueDate).slice(0, 10)).toBe(dueDate);
    const h = (await call('GET', `/sales/${saleId}/history`, 'agent')).body.data;
    expect(h.filter((e: any) => e.action === 'UPDATE').length).toBeGreaterThanOrEqual(2); // clear + restore, each recorded
  });

  it('19. Customer messages: payment confirmed reaches the customer on Telegram, once', async () => {
    // the customer links Telegram (verified, active) and the app's real provider registry is given a fake provider
    chatId = BigInt(`8${Math.floor(Math.random() * 1e12)}`);
    await prisma.telegramChat.create({ data: { customerId, chatId, telegramUserId: chatId + 1n, status: 'active', isVerified: true, isActive: true, linkedAt: new Date() } });
    const { ProviderRegistry } = await import('./modules/integrations/common/provider-registry');
    const { CustomerMessagesService } = await import('./modules/notifications/orchestrator/customer-messages.service');
    void CustomerMessagesService;
    app.get(ProviderRegistry).register(fakeTelegram as unknown as DeliveryProvider);

    // step 13 already processed this payment's event while the customer had no chat: a SKIPPED row is on record, not a lost message
    const rows = await prisma.notification.findMany({ where: { relatedId: paymentId, type: 'PAYMENT_RECEIPT', channel: 'TELEGRAM' } }); // the e-mail copy is its own row
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'SKIPPED', error: 'NO_LINKED_CHAT' });

    // a second payment (the rest) is recorded and confirmed through the API, now that the chat exists
    const rest = await call('POST', `/sales/${saleId}/payments`, 'agent', { amount: amountDue - 20000, method: 'BANK_TRANSFER', transactionReference: `TX2-${TAG}`.toUpperCase() });
    expect(rest.status).toBe(201);
    const restId = rest.body.payment.id;
    expect((await call('PATCH', `/payments/${restId}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);

    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    const { CustomerDeliveryService } = await import('./modules/notifications/delivery/customer-delivery.service');
    await app.get(DomainEventsDispatcher).processDue(500, new Date(Date.now() + 1000));
    const queued = await prisma.notification.findMany({ where: { relatedId: restId, channel: 'TELEGRAM' } });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ type: 'PAYMENT_RECEIPT', status: 'QUEUED', chatId });

    await app.get(CustomerDeliveryService).processDue(50, new Date(Date.now() + 1000));
    const sent = fakeTelegram.sent.filter((m) => m.body.includes(saleReference));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ channel: 'TELEGRAM', address: chatId.toString(), format: queued[0].parseMode === 'HTML' ? 'html' : 'text' });
    expect(sent[0].body).toMatch(/Payment received: .* ETB for booking/);
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: queued[0].id } })).toMatchObject({ status: 'SENT', attempts: 1 });
    expect(await prisma.deliveryAttempt.count({ where: { targetId: queued[0].id, outcome: 'SENT' } })).toBe(1);

    // delivering again never repeats it
    await app.get(CustomerDeliveryService).processDue(50, new Date(Date.now() + 1000));
    expect(fakeTelegram.sent.filter((m) => m.body.includes(saleReference))).toHaveLength(1);
  });

  it('20. Overdue reminders: day +1 only while money is owed; history with delivery status; only for people allowed to see the sale', async () => {
    // The sale was paid in full in step 19, so no reminder may be scheduled even long after the due date.
    const { PaymentRemindersService } = await import('./modules/scheduler/payment-reminders.service');
    const { DomainEventsDispatcher } = await import('./modules/events/domain-events.dispatcher');
    const reminders = app.get(PaymentRemindersService);
    const eat = (date: string) => new Date(`${date}T07:00:00Z`); // 10:00 in Addis Ababa
    const plus = (n: number) => new Date(new Date(`${dueDate}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
    await reminders.runDue(eat(plus(1)));
    await app.get(DomainEventsDispatcher).processDue(500, new Date(Date.now() + 1000));
    expect(await prisma.paymentReminder.count({ where: { saleId } })).toBe(0); // fully settled: stop

    // a second sale for the same customer, left unpaid
    const inq = await call('POST', '/inquiries', 'agent', { customerId, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'NBO', travelDate: day(60), adults: 1, channel: 'phone' });
    expect(inq.status).toBe(201);
    await call('PATCH', `/inquiries/${inq.body.id}/status`, 'agent', { status: 'IN_PROGRESS' });
    const opt = await call('POST', `/inquiries/${inq.body.id}/options`, 'agent', { airline: 'Kenya Airways', flightNumbers: 'KQ 401', departAt: `${day(60)}T08:00:00.000Z`, arriveAt: `${day(60)}T11:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult: 9000, fareChild: 0, fareInfant: 0, currency: 'ETB' });
    expect(opt.status).toBe(201);
    await call('PATCH', `/inquiries/${inq.body.id}/status`, 'agent', { status: 'RESPONSE_SENT' });
    const due2 = day(10);
    const conv = await call('POST', `/inquiries/${inq.body.id}/convert`, 'agent', { optionId: (await call('GET', `/inquiries/${inq.body.id}`, 'agent')).body.options[0].id, paymentDueDate: due2 });
    expect(conv.status).toBe(201);
    const sale2 = conv.body.sale.id as string;
    const ref2 = conv.body.sale.reference as string;
    const plus2 = (n: number) => new Date(new Date(`${due2}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

    await reminders.runDue(eat(plus2(0)));
    expect(await prisma.paymentReminder.count({ where: { saleId: sale2 } })).toBe(0); // not on the due date itself
    await reminders.runDue(eat(plus2(1)));
    await app.get(DomainEventsDispatcher).processDue(500, new Date(Date.now() + 1000));
    const { CustomerDeliveryService } = await import('./modules/notifications/delivery/customer-delivery.service');
    await app.get(CustomerDeliveryService).processDue(50, new Date(Date.now() + 1000));
    const reminder = fakeTelegram.sent.filter((m) => m.body.includes(ref2));
    expect(reminder).toHaveLength(1);
    expect(reminder[0].body).toMatch(/Reminder: a balance of 9000\.00 ETB/);

    // history (API): the owner sees it with delivery status; another agent gets 404; finance / manager see it
    await call('POST', '/users', 'admin', { name: `${TAG} Agent2`, email: `${TAG}-agent2@test.local`, temporaryPassword: tempPw, role: 'SALES_AGENT' }).then((r) => (ids.agent2 = r.body.id ?? r.body.user?.id));
    await login('agent2', `${TAG}-agent2@test.local`, tempPw);
    const hist = await call('GET', `/sales/${sale2}/payment-reminders`, 'agent');
    expect(hist.status).toBe(200);
    expect(hist.body.paymentDueDate).toBe(due2);
    expect(hist.body.data).toHaveLength(1);
    expect(hist.body.data[0]).toMatchObject({ sequence: 1, dueDate: due2, outstanding: '9000.00', currency: 'ETB', status: 'SENT', delivery: { status: 'SENT', attempts: 1 } });
    expect((await call('GET', `/sales/${sale2}/payment-reminders`, 'agent2')).status).toBe(404);
    expect((await call('GET', `/sales/${sale2}/payment-reminders`, 'finance')).status).toBe(200);
    expect((await call('GET', `/sales/${sale2}/payment-reminders`, null)).status).toBe(401);
    expect((await call('GET', `/sales/not-a-uuid/payment-reminders`, 'agent')).status).toBe(400);

    // the staff were told too (agent + finance), and a second run the same day changes nothing
    const staffTypes = async (who: string) => ((await call('GET', '/notifications', who)).body.data ?? []).filter((n: any) => n.relatedId === sale2).map((n: any) => n.type);
    expect(await staffTypes('agent')).toEqual(['PAYMENT_OVERDUE']);
    expect(await staffTypes('finance')).toEqual(['PAYMENT_OVERDUE']);
    await reminders.runDue(eat(plus2(1)));
    expect(await prisma.paymentReminder.count({ where: { saleId: sale2 } })).toBe(1);

    // the customer pays in full: the next reminder dates (+4, +7) produce nothing
    const pay = await call('POST', `/sales/${sale2}/payments`, 'agent', { amount: 9000, method: 'CASH' });
    expect(pay.status).toBe(201);
    expect((await call('PATCH', `/payments/${pay.body.payment.id}/status`, 'finance', { status: 'CONFIRMED' })).status).toBe(200);
    await app.get(DomainEventsDispatcher).processDue(500, new Date(Date.now() + 1000));
    await reminders.runDue(eat(plus2(4)));
    await reminders.runDue(eat(plus2(7)));
    expect(await prisma.paymentReminder.count({ where: { saleId: sale2 } })).toBe(1);
  });

  it('21. "Options sent to the customer" is queued once, however many times the button is pressed', async () => {
    const inq = await call('POST', '/inquiries', 'agent', { customerId, assignedTo: ids.agent, tripType: 'ONE_WAY', origin: 'ADD', destination: 'JNB', travelDate: day(90), adults: 1, channel: 'phone' });
    await call('PATCH', `/inquiries/${inq.body.id}/status`, 'agent', { status: 'IN_PROGRESS' });
    await call('POST', `/inquiries/${inq.body.id}/options`, 'agent', { airline: 'South African', flightNumbers: 'SA 1', departAt: `${day(90)}T08:00:00.000Z`, arriveAt: `${day(90)}T14:00:00.000Z`, stops: 0, travelClass: 'Economy', fareAdult: 20000, fareChild: 0, fareInfant: 0, currency: 'ETB' });
    const first = await call('POST', `/inquiries/${inq.body.id}/send-options`, 'agent');
    const second = await call('POST', `/inquiries/${inq.body.id}/send-options`, 'agent');
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.body.message).toBe('Price options queued for Telegram delivery');
    expect(second.body).toMatchObject({ alreadyQueued: true, message: expect.stringMatching(/^Nothing new was sent/) });
    const rows = await prisma.notification.findMany({ where: { relatedId: inq.body.id, type: 'PRICE_RESPONSE' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].idempotencyKey).toMatch(/^inquiry\.options:/);
    expect((await call('GET', `/inquiries/${inq.body.id}`, 'agent')).body.status).toBe('PRICE_CONFIRMED');

    const { CustomerDeliveryService } = await import('./modules/notifications/delivery/customer-delivery.service');
    await app.get(CustomerDeliveryService).processDue(50, new Date(Date.now() + 1000));
    const sent = fakeTelegram.sent.filter((m) => m.body.includes('South African'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toContain('Option 1: South African (SA 1)');
    // Table 3.2a: the send succeeded, so now the customer has a response
    expect((await call('GET', `/inquiries/${inq.body.id}`, 'agent')).body).toMatchObject({ status: 'RESPONSE_SENT', respondedAt: expect.any(String) });
    // the audit trail shows the queueing once
    expect(await prisma.auditLog.count({ where: { entityId: inq.body.id, action: 'OPTIONS_SENT' } })).toBe(1);
  });

  it('22. Operations endpoints: only Admin and Manager; no message text or addresses are ever returned', async () => {
    for (const who of ['agent', 'finance']) {
      expect([who, (await call('GET', '/integrations/status', who)).status]).toEqual([who, 403]);
      expect([who, (await call('GET', '/integrations/deliveries/failed', who)).status]).toEqual([who, 403]);
    }
    expect((await call('GET', '/integrations/status', null)).status).toBe(401);
    const status = await call('GET', '/integrations/status', 'admin');
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ events: { failed: expect.any(Number), pending: expect.any(Number) }, customerMessages: { failed: expect.any(Number), queued: expect.any(Number) }, staffExternal: { failed: expect.any(Number) } });
    expect(status.body.providers.find((p: any) => p.channel === 'TELEGRAM')).toMatchObject({ name: 'fake', enabled: true, ok: true });

    // a dead letter: visible to the admin without its text, and re-queueable
    const dead = await prisma.notification.create({ data: { type: 'THANK_YOU', customerId, chatId, body: `${TAG} PRIVATE-TEXT`, status: 'FAILED', failureKind: 'PERMANENT', attempts: 8, idempotencyKey: `${TAG}:dead` } });
    const list = await call('GET', '/integrations/deliveries/failed', 'admin');
    expect(list.status).toBe(200);
    expect(list.body.customerMessages.find((m: any) => m.id === dead.id)).toMatchObject({ failureKind: 'PERMANENT', attempts: 8, channel: 'TELEGRAM' });
    expect(JSON.stringify(list.body)).not.toContain('PRIVATE-TEXT');
    expect(JSON.stringify(list.body)).not.toContain(chatId.toString());

    expect((await call('POST', `/integrations/deliveries/customer/${dead.id}/retry`, 'agent')).status).toBe(403);
    expect((await call('POST', `/integrations/deliveries/customer/${'00000000-0000-4000-8000-000000000000'}/retry`, 'admin')).status).toBe(404);
    const retried = await call('POST', `/integrations/deliveries/customer/${dead.id}/retry`, 'admin');
    expect([retried.status, retried.body]).toEqual([200, { id: dead.id, status: 'QUEUED' }]);
    expect((await call('POST', `/integrations/deliveries/customer/${dead.id}/retry`, 'admin')).status).toBe(409); // no longer failed
    expect(await prisma.auditLog.count({ where: { entityId: dead.id, action: 'DELIVERY_RETRY', userId: ids.admin } })).toBe(1);
    await prisma.notification.update({ where: { id: dead.id }, data: { status: 'CANCELLED' } });
  });

  it('23. The Telegram webhook is not reachable without the secret (and not at all unless webhook mode is on)', async () => {
    const hook = (headers: Record<string, string> = {}) => fetch(`${base}/api/v1/integrations/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ update_id: 1 }) });
    expect((await hook()).status).toBe(403);
    expect((await hook({ 'x-telegram-bot-api-secret-token': 'guess-guess-guess-guess' })).status).toBe(403);
    expect(await prisma.inboundWebhookEvent.count({ where: { externalId: '1', provider: 'telegram' } })).toBe(0);
  });

  it('24. Every request carries a correlation id, and the events it caused keep it', async () => {
    const id = '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11';
    const res = await fetch(`${base}/api/v1/notifications`, { headers: { authorization: `Bearer ${tokens.agent}`, 'x-request-id': id } });
    expect(res.headers.get('x-request-id')).toBe(id);
    const generated = await fetch(`${base}/api/v1/notifications`, { headers: { authorization: `Bearer ${tokens.agent}`, 'x-request-id': 'not-a-uuid' } });
    expect(generated.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(generated.headers.get('x-request-id')).not.toBe('not-a-uuid');
    // a business action made under a known id leaves that id on its event and on the notifications built from it
    const cid = 'c3f1c8c2-5b0b-4a35-8f3f-6b0c9c9f0a77';
    const created = await fetch(`${base}/api/v1/customers`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.agent}`, 'x-request-id': cid }, body: JSON.stringify({ fullName: `${TAG} Correlated`, phone: `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }) });
    expect(created.status).toBe(201);
    const newCustomer = (await created.json()) as { id: string };
    const ev = await prisma.domainEvent.findFirst({ where: { aggregateId: newCustomer.id, type: 'customer.created' } });
    expect(ev).not.toBeNull();
    expect(ev!.correlationId).toBe(cid);
    await prisma.domainEvent.deleteMany({ where: { aggregateId: newCustomer.id } });
    await prisma.auditLog.deleteMany({ where: { entityId: newCustomer.id } });
    await prisma.customer.delete({ where: { id: newCustomer.id } });
  });

  it('25. Login is rate limited per client IP (429 + Retry-After), and unknown / wrong credentials look identical', async () => {
    const { resetRateLimits } = await import('./common/rate-limit/rate-limit.guard');
    resetRateLimits();
    const attempt = (email: string) => fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Wrong-Pass-1' }) });
    const unknown = await attempt(`${TAG}-nobody@test.local`);
    const wrong = await attempt(`${TAG}-admin@test.local`);
    expect([unknown.status, wrong.status]).toEqual([401, 401]);
    expect((await unknown.json()).error.message).toBe((await wrong.json()).error.message); // no way to tell which e-mails exist

    let limited: Response | undefined;
    for (let i = 0; i < 40 && !limited; i++) {
      const r = await attempt(`${TAG}-nobody${i}@test.local`);
      if (r.status === 429) limited = r;
    }
    expect(limited).toBeDefined();
    expect(Number(limited!.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await limited!.json()).error.code).toBe('RATE_LIMITED');
    // the real admin is NOT locked out by the attacker's guesses against other accounts, only throttled by IP for a few minutes
    resetRateLimits();
    expect((await call('POST', '/auth/login', null, { email: `${TAG}-admin@test.local`, password: adminPw })).status).toBe(200);
  });

  it('26. An unexpected server error never shows internals to the client', async () => {
    // a malformed cookie header must not crash or leak anything (it used to throw inside the cookie parser)
    const res = await fetch(`${base}/api/v1/health`, { headers: { cookie: 'refreshToken=%E0%A4%A' } });
    expect(res.status).toBeLessThan(500);
    // an invalid UUID is a clean 400 with the standard shape, not a database error
    const bad = await call('GET', '/customers/not-a-uuid', 'admin');
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/prisma|postgres|SELECT|stack/i);
  });
});
