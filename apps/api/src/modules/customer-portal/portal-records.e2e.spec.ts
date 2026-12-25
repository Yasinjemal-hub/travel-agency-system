import 'reflect-metadata';
import { randomBytes, randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { purgePayments } from '../payments/testing/payment-test-utils';
import { testCrypto } from '../../common/crypto/testing/test-crypto';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { resetRateLimits } from '../../common/rate-limit/rate-limit.guard';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { CustomerJwtStrategy } from './customer-jwt.strategy';
import { PortalController } from './portal.controller';
import { PortalDataService } from './portal-data.service';

/**
 * The customer portal's read-only record endpoints (inquiries, booking detail, payments, notifications), end to end
 * against a REAL PostgreSQL (opt-in: BENCH_DATABASE_URL pointing at a disposable database whose name contains "bench"
 * or "tmp"). The point of these tests: a customer sees exactly their own records, and never staff-only or sensitive data.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url && /bench|tmp/i.test(url) ? describe : describe.skip;
jest.setTimeout(120_000);

const TAG = `prc${Date.now().toString(36)}`;
const PASSWORD = 'Sup3rSecret99';
let seq = Math.floor(Math.random() * 9e6);
const nextPhone = () => `+2519${String(10_000_000 + ++seq).padStart(8, '0')}`.slice(0, 13);
const SECRET = { passport: 'EP9876543', bankRef: 'BANKREF-SECRET-77', staffNote: 'STAFF-ONLY-NOTE-XYZ', paymentNote: 'FINANCE-NOTE-QQ', saleNote: 'SALE-INTERNAL-NOTE' };

d('Customer portal records: inquiries, bookings, payments, notifications (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  const made = { customers: [] as string[], users: [] as string[], sales: [] as string[], inquiries: [] as string[] };

  const call = async (method: string, path: string, token?: string) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };

  const mkCustomer = async () => {
    const email = `${TAG}.${made.customers.length}@example.com`;
    const c = await prisma.customer.create({ data: { fullName: `Portal ${TAG} ${made.customers.length}`, phone: nextPhone(), email, emailNormalized: email, passwordHash: await bcrypt.hash(PASSWORD, 4), registeredVia: 'TELEGRAM' } });
    made.customers.push(c.id);
    const token = (await (await fetch(`${base}/api/v1/portal/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).accessToken as string;
    return { ...c, token };
  };
  const mkAgent = async () => {
    const u = await prisma.user.create({ data: { name: `Agent ${TAG}`, email: `agent.${TAG}.${made.users.length}@example.com`, passwordHash: 'x', role: 'SALES_AGENT' } });
    made.users.push(u.id);
    return u;
  };
  const mkSale = async (customerId: string, ref: string, agentId?: string) => {
    const passengerId = randomUUID();
    const s = await prisma.sale.create({
      data: {
        reference: ref,
        customerId,
        salesAgentId: agentId ?? null,
        subtotal: 1000,
        amountDue: 1000,
        currency: 'ETB',
        notes: SECRET.saleNote,
        segments: { create: [{ sequence: 1, airline: 'Ethiopian', flightNo: 'ET302', origin: 'ADD', destination: 'NBO', departAt: new Date(Date.now() + 10 * 864e5), arriveAt: new Date(Date.now() + 10 * 864e5 + 7.2e6), travelClass: 'Economy' }] },
        passengers: { create: [{ id: passengerId, fullName: 'Liya Tesfaye', firstName: 'Liya', lastName: 'Tesfaye', passengerType: 'adult', passportNumberEnc: testCrypto().encrypt(SECRET.passport, passengerId), passportHash: 'h'.repeat(64), ticketNumber: '0711234567890', dateOfBirth: new Date('1990-01-02') }] },
      },
    });
    made.sales.push(s.id);
    return s;
  };
  const pay = (saleId: string, ref: string, amount: number, status: 'CONFIRMED' | 'PENDING' | 'FAILED') =>
    prisma.payment.create({ data: { paymentReference: ref, saleId, amount, currency: 'ETB', method: 'BANK_TRANSFER', status, referenceNo: `${SECRET.bankRef}-${ref}`.toUpperCase(), confirmedAt: status === 'CONFIRMED' ? new Date() : null, note: SECRET.paymentNote, paidAt: new Date(), statusReason: status === 'FAILED' ? 'bounced' : null } });

  let a: Awaited<ReturnType<typeof mkCustomer>>;
  let b: Awaited<ReturnType<typeof mkCustomer>>;
  let saleA: { id: string; reference: string };
  let saleB: { id: string; reference: string };
  let inqA: { id: string };
  let inqAOpen: { id: string };
  let inqB: { id: string };
  let agent: { id: string; name: string };

  beforeAll(async () => {
    process.env.CUSTOMER_PORTAL_ENABLED = 'true'; // closed by default (SRS section 2); these tests cover it while open
    process.env.DATABASE_URL = url;
    process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, PassportModule],
      controllers: [PortalController],
      providers: [CustomerAuthService, CustomerJwtStrategy, CustomerJwtGuard, PortalDataService, ReferenceService, { provide: PassportCryptoService, useValue: testCrypto() }],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.use((req: any, _res: any, next: any) => ((req.cookies = {}), next()));
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    prisma = app.get(PrismaService);
    resetRateLimits();

    a = await mkCustomer();
    b = await mkCustomer();
    agent = await mkAgent();
    saleA = await mkSale(a.id, `S-${TAG}-A`, agent.id);
    saleB = await mkSale(b.id, `S-${TAG}-B`);
    await pay(saleA.id, `P-${TAG}-1`, 400, 'CONFIRMED');
    await pay(saleA.id, `P-${TAG}-2`, 100, 'PENDING');
    await pay(saleA.id, `P-${TAG}-3`, 50, 'FAILED');
    await pay(saleB.id, `P-${TAG}-4`, 999, 'CONFIRMED');

    const inq = (customerId: string, ref: string, respondedAt: Date | null) =>
      prisma.inquiry.create({
        data: {
          reference: ref,
          customerId,
          tripType: 'ONE_WAY',
          origin: 'ADD',
          destination: 'DXB',
          travelDate: new Date(Date.now() + 20 * 864e5),
          channel: 'phone',
          status: respondedAt ? 'RESPONSE_SENT' : 'IN_PROGRESS',
          respondedAt,
          assignedTo: agent.id,
          notes: SECRET.staffNote,
          budget: 5000,
          internalNotes: { create: [{ body: SECRET.staffNote }] },
          options: { create: [{ airline: 'Emirates', flightNumbers: 'EK 724', departAt: new Date(Date.now() + 20 * 864e5), arriveAt: new Date(Date.now() + 20 * 864e5 + 1.4e7), stops: 0, travelClass: 'Economy', fareAdult: 30000, totalPrice: 30000, currency: 'ETB' }] },
        },
      });
    inqA = await inq(a.id, `I-${TAG}-A1`, new Date());
    inqAOpen = await inq(a.id, `I-${TAG}-A2`, null);
    inqB = await inq(b.id, `I-${TAG}-B1`, new Date());
    made.inquiries.push(inqA.id, inqAOpen.id, inqB.id);

    await prisma.notification.createMany({
      data: [
        { type: 'SALE_CONFIRMATION', channel: 'TELEGRAM', customerId: a.id, chatId: 123456789n, body: `Your booking ${saleA.reference} is confirmed`, status: 'SENT', sentAt: new Date() },
        { type: 'PAYMENT_REMINDER', channel: 'EMAIL', customerId: a.id, subject: 'Payment reminder', body: 'Please pay', status: 'FAILED', error: 'smtp down' },
        { type: 'WELCOME', channel: 'TELEGRAM', customerId: b.id, chatId: 987654321n, body: `Welcome B ${TAG}`, status: 'SENT', sentAt: new Date() },
      ],
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.notification.deleteMany({ where: { customerId: { in: made.customers } } });
      await purgePayments(prisma, made.sales);
      await prisma.sale.deleteMany({ where: { id: { in: made.sales } } });
      await prisma.inquiry.deleteMany({ where: { id: { in: made.inquiries } } });
      await prisma.customerRefreshToken.deleteMany({ where: { customerId: { in: made.customers } } });
      await prisma.customer.deleteMany({ where: { id: { in: made.customers } } });
      await prisma.user.deleteMany({ where: { id: { in: made.users } } });
    }
    await app?.close();
  });

  it('every new route needs a customer session', async () => {
    for (const p of ['/portal/dashboard', '/portal/inquiries', '/portal/passengers', '/portal/bookings', `/portal/bookings/${saleA.id}`, '/portal/payments', '/portal/notifications']) {
      expect([p, (await call('GET', p)).status]).toEqual([p, 401]);
    }
  });

  describe('inquiries', () => {
    it('lists only my inquiries, newest first, with the agent name and no staff-only data', async () => {
      const r = await call('GET', '/portal/inquiries', a.token);
      expect(r.status).toBe(200);
      expect(r.body.map((i: any) => i.reference).sort()).toEqual([`I-${TAG}-A1`, `I-${TAG}-A2`]);
      expect(r.body[0].assignedAgent).toEqual({ id: agent.id, name: agent.name });
      expect(r.text).not.toContain(SECRET.staffNote);
      expect(r.text).not.toMatch(/budget|nextFollowUpAt|internalNotes|assignedTo"|"email"/);
    });

    it('shows price options only once they were sent to me', async () => {
      const r = await call('GET', '/portal/inquiries', a.token);
      const options = (id: string) => r.body.find((i: any) => i.id === id).options;
      expect(options(inqA.id)).toHaveLength(1);
      expect(options(inqA.id)[0]).toMatchObject({ airline: 'Emirates', totalPrice: '30000', currency: 'ETB' });
      expect(options(inqAOpen.id)).toEqual([]);
    });

    it("another customer's inquiry is never listed, and a bad booking id is refused (400)", async () => {
      expect((await call('GET', '/portal/inquiries', a.token)).text).not.toContain(inqB.id);
      expect((await call('GET', '/portal/bookings/not-a-uuid', a.token)).status).toBe(400);
    });
  });

  describe('booking detail', () => {
    it('shows my booking with balance from confirmed payments only, the agent, and ticket progress', async () => {
      const r = await call('GET', `/portal/bookings/${saleA.id}`, a.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ reference: saleA.reference, ticketStatus: 'RESERVED', salesAgent: { id: agent.id, name: agent.name } });
      expect(r.body).toMatchObject({ currency: 'ETB', amountDue: '1000', totalPaid: '400.00', outstandingBalance: '600.00', paymentStatus: 'PARTIAL' });
      expect(r.body.segments[0]).toMatchObject({ flightNo: 'ET302', origin: 'ADD', destination: 'NBO' });
      expect(r.body.payments.map((p: any) => [p.paymentReference, p.status])).toEqual(
        expect.arrayContaining([
          [`P-${TAG}-1`, 'CONFIRMED'],
          [`P-${TAG}-2`, 'PENDING'],
          [`P-${TAG}-3`, 'FAILED'],
        ]),
      );
    });

    it('never sends passport numbers, birth dates, bank references or staff notes', async () => {
      const r = await call('GET', `/portal/bookings/${saleA.id}`, a.token);
      expect(r.body.passengers).toHaveLength(1);
      expect(r.body.passengers[0]).toMatchObject({ fullName: 'Liya Tesfaye', passengerType: 'adult', ticketNumber: '0711234567890', passportMasked: expect.stringMatching(/^\*/) });
      for (const s of Object.values(SECRET)) expect(r.text).not.toContain(s);
      expect(r.text).not.toMatch(/passportNumberEnc|passportHash|dateOfBirth|referenceNo|statusReason|receivedBy|confirmedBy|"version"/);
    });

    it('a refunded payment leaves the full amount owed, not more', async () => {
      const s = await mkSale(a.id, `S-${TAG}-R`);
      const p = await prisma.payment.create({ data: { paymentReference: `P-${TAG}-R1`, saleId: s.id, amount: 400, currency: 'ETB', method: 'CASH', status: 'REFUNDED', confirmedAt: new Date(), paidAt: new Date(), statusReason: 'returned' } });
      await prisma.payment.create({ data: { paymentReference: `P-${TAG}-R2`, saleId: s.id, amount: -400, isRefund: true, refundOfId: p.id, currency: 'ETB', method: 'CASH', status: 'CONFIRMED', confirmedAt: new Date(), paidAt: new Date(), statusReason: 'returned' } });
      expect((await call('GET', `/portal/bookings/${s.id}`, a.token)).body).toMatchObject({ totalPaid: '0.00', outstandingBalance: '1000.00' });
      expect((await call('GET', '/portal/bookings', a.token)).body.find((x: any) => x.id === s.id)).toMatchObject({ totalPaid: '0.00', outstandingBalance: '1000.00' });
      await purgePayments(prisma, [s.id]);
      await prisma.sale.delete({ where: { id: s.id } });
    });

    it.each([
      ['paid above the amount due', [400, 700], '1100.00', 'OVERPAID'],
      ['paid exactly', [400, 600], '1000.00', 'PAID'],
      ['paid exactly in cents that do not add up in floating point', [0.1, 0.2, 999.7], '1000.00', 'PAID'],
    ])('a booking %s says so in the list and in the detail (SAL-03)', async (_name, amounts, totalPaid, paymentStatus) => {
      const s = await mkSale(a.id, `S-${TAG}-O`);
      for (const [i, amount] of amounts.entries()) await pay(s.id, `P-${TAG}-O${i}`, amount, 'CONFIRMED');
      const expected = { amountDue: '1000', totalPaid, outstandingBalance: '0.00', paymentStatus };
      expect((await call('GET', `/portal/bookings/${s.id}`, a.token)).body).toMatchObject(expected);
      expect((await call('GET', '/portal/bookings', a.token)).body.find((x: any) => x.id === s.id)).toMatchObject(expected);
      await purgePayments(prisma, [s.id]);
      await prisma.sale.delete({ where: { id: s.id } });
    });

    it('a pending payment above the amount due does not make a booking overpaid', async () => {
      const s = await mkSale(a.id, `S-${TAG}-Q`);
      await pay(s.id, `P-${TAG}-Q1`, 1000, 'CONFIRMED');
      await pay(s.id, `P-${TAG}-Q2`, 500, 'PENDING');
      expect((await call('GET', `/portal/bookings/${s.id}`, a.token)).body).toMatchObject({ totalPaid: '1000.00', paymentStatus: 'PAID' });
      await purgePayments(prisma, [s.id]);
      await prisma.sale.delete({ where: { id: s.id } });
    });

    it("another customer's booking is not found (404)", async () => {
      expect((await call('GET', `/portal/bookings/${saleB.id}`, a.token)).status).toBe(404);
    });

    it('the trips list now names the assigned agent', async () => {
      const r = await call('GET', '/portal/trips', a.token);
      expect(r.body.find((t: any) => t.reference === saleA.reference).salesAgent).toEqual({ id: agent.id, name: agent.name });
    });
  });

  describe('payments', () => {
    it('lists my payments across bookings with totals per currency, and nothing of anyone else', async () => {
      const r = await call('GET', '/portal/payments', a.token);
      expect(r.status).toBe(200);
      expect(r.body.payments.map((p: any) => p.paymentReference).sort()).toEqual([`P-${TAG}-1`, `P-${TAG}-2`, `P-${TAG}-3`]);
      expect(r.body.payments[0].booking).toEqual({ id: saleA.id, reference: saleA.reference });
      expect(r.body.totals).toEqual([{ currency: 'ETB', amountDue: '1000.00', paid: '400.00', pending: '100.00', outstanding: '600.00' }]);
      expect(r.text).not.toContain(`P-${TAG}-4`);
      for (const s of Object.values(SECRET)) expect(r.text).not.toContain(s);
    });
  });

  describe('notifications', () => {
    it('lists the messages sent to me, newest first, without delivery internals', async () => {
      const r = await call('GET', '/portal/notifications', a.token);
      expect(r.status).toBe(200);
      expect(r.body.map((n: any) => n.type).sort()).toEqual(['PAYMENT_REMINDER', 'SALE_CONFIRMATION']);
      expect(r.body.find((n: any) => n.type === 'SALE_CONFIRMATION')).toMatchObject({ channel: 'TELEGRAM', status: 'SENT', message: `Your booking ${saleA.reference} is confirmed` });
      expect(r.text).not.toMatch(/chatId|123456789|smtp down|"error"|emailData|telegramMessageId/);
      expect(r.text).not.toContain(`Welcome B ${TAG}`);
    });
  });
});
