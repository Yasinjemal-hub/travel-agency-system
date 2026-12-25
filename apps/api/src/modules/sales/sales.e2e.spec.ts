import { customerPassportColumns } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'crypto';
import { ConfigModule } from '@nestjs/config';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { InquiriesModule } from '../inquiries/inquiries.module';
import { SalesModule } from './sales.module';
import { SalesService } from './sales.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { eatToday } from '../../common/utils/eat-date';
import { purgePayments } from '../payments/testing/payment-test-utils';

/**
 * Sales Management end to end, against a REAL PostgreSQL: real controllers, DTO validation pipe,
 * permission guard, exception filter, audit interceptor, services, Prisma, migrations (CHECKs,
 * trigger, next_reference()). Only JWT verification is replaced: user id + role come from headers.
 *
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp")
 * with `prisma migrate deploy` applied. Every row this suite creates is deleted afterwards.
 *
 *   BENCH_DATABASE_URL=postgresql://.../travel_agency_bench npx jest sales.e2e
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

const TAG = `sale2e-${Date.now()}`;
// Counted from the agency's date (Addis Ababa), like the app: a UTC-based "tomorrow" equals the agency's "today" between
// 00:00 and 03:00 Addis Ababa time, which made date-range tests fail at night.
const future = (days: number) => new Date(Date.parse(`${eatToday()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const futureTs = (days: number, hour = 8) => `${future(days)}T${String(hour).padStart(2, '0')}:00:00.000Z`;

d('Sales Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let sales: SalesService;
  let base: string;

  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let customerA: string;
  let customerB: string;
  let inactiveCustomer: string;

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const segment = (over: Record<string, unknown> = {}) => ({
    airline: 'Ethiopian Airlines',
    flightNo: 'ET 600',
    origin: 'ADD',
    destination: 'DXB',
    departAt: futureTs(30, 8),
    arriveAt: futureTs(30, 13),
    travelClass: 'Economy',
    ...over,
  });

  const saleBody = (over: Record<string, unknown> = {}) => ({
    customerId: customerA,
    subtotal: 50000,
    currency: 'ETB',
    segments: [segment()],
    ...over,
  });

  const newSale = (over: Record<string, unknown> = {}, who: U = users.agentA) => call('POST', '/sales', who, saleBody(over));

  const option = () => ({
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
  });

  /** An inquiry in RESPONSE_SENT assigned to agentA, built only through the API. */
  const readyInquiry = async (over: Record<string, unknown> = {}) => {
    const created = await call('POST', '/inquiries', users.agentA, {
      customerId: customerA,
      tripType: 'RETURN',
      origin: 'ADD',
      destination: 'DXB',
      travelDate: future(30),
      returnDate: future(40),
      adults: 2,
      children: 1,
      infants: 1,
      channel: 'phone',
      assignedTo: users.agentA.id,
      ...over,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;
    await call('PATCH', `/inquiries/${id}/status`, users.agentA, { status: 'IN_PROGRESS' });
    expect((await call('POST', `/inquiries/${id}/options`, users.agentA, option())).status).toBe(201);
    expect((await call('PATCH', `/inquiries/${id}/status`, users.agentA, { status: 'RESPONSE_SENT' })).status).toBe(200);
    return (await call('GET', `/inquiries/${id}`, users.agentA)).body;
  };

  const auditActions = async (id: string) =>
    (await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: [{ createdAt: 'asc' }] })).map((a) => a.action);

  const salCounter = async () => {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT last_value FROM reference_counters WHERE prefix = 'SAL' AND year = ${Number(eatToday().slice(0, 4))}`,
    )) as Array<{ last_value: number }>;
    return rows[0]?.last_value ?? 0;
  };

  /** Ledger rows inserted directly (Payment Management has its own HTTP suite): money that really moved. */
  const addPayment = async (saleId: string, amount: number, isRefund = false) => {
    const original = isRefund ? await prisma.payment.findFirstOrThrow({ where: { saleId, isRefund: false } }) : null;
    return prisma.payment.create({
      data: {
        paymentReference: `PAY-T-${randomUUID().slice(0, 12)}`,
        saleId,
        amount,
        method: 'CASH',
        status: 'CONFIRMED',
        paidAt: new Date(),
        confirmedAt: new Date(),
        confirmedBy: users.admin.id,
        receivedBy: users.admin.id,
        isRefund,
        refundOfId: original?.id ?? null,
        statusReason: isRefund ? 'test refund' : null,
      },
    });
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
    customerA = (
      await prisma.customer.create({ data: { fullName: `${TAG} Abebe Bikila`, phone: phone(), ...customerPassportColumns(randomUUID(), 'EP1234567'), passportExpiry: new Date(future(3650)) } })
    ).id;
    customerB = (await prisma.customer.create({ data: { fullName: `${TAG} Tirunesh Dibaba`, phone: phone() } })).id;
    inactiveCustomer = (await prisma.customer.create({ data: { fullName: `${TAG} Inactive`, phone: phone(), isActive: false } })).id;

    // Passenger data is encrypted: the app refuses to start without keys, and ConfigService prefers
    // process.env, so pin explicit test keys rather than relying on the developer's .env.

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, InquiriesModule, SalesModule],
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
    sales = app.get(SalesService);
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const customerIds = [customerA, customerB, inactiveCustomer].filter(Boolean);
    const userIds = Object.values(users).map((u) => u.id);
    const inquiries = await prisma.inquiry.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const saleRows = await prisma.sale.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const entityIds = [...inquiries, ...saleRows].map((r) => r.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: entityIds } }, { userId: { in: userIds } }] } });
    await prisma.notification.deleteMany({ where: { customerId: { in: customerIds } } });
    await purgePayments(prisma, saleRows.map((s) => s.id)); // append-only ledger, FK is RESTRICT
    await prisma.sale.deleteMany({ where: { customerId: { in: customerIds } } }); // segments + passengers cascade
    await prisma.inquiry.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── create + calculation ─────────────────────────
  describe('POST /sales (direct) and calculation', () => {
    it('201: creates a RESERVED sale with SAL reference, one segment, the customer as lead passenger, one CREATE audit', async () => {
      const res = await newSale();
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        ticketStatus: 'RESERVED',
        reference: expect.stringMatching(/^SAL-\d{4}-\d{5}$/),
        customerId: customerA,
        salesAgentId: users.agentA.id,
        createdBy: users.agentA.id,
        inquiryId: null,
        subtotal: '50000',
        serviceFee: '0',
        discount: '0',
        taxAmount: '0',
        amountDue: '50000',
        currency: 'ETB',
        version: 1,
        isEditable: true,
      });
      expect(res.body.saleDate.slice(0, 10)).toBe(eatToday());
      expect(res.body.segments).toEqual([expect.objectContaining({ sequence: 1, flightNo: 'ET 600', origin: 'ADD', destination: 'DXB' })]);
      // the profile's passport is copied onto the passenger, encrypted, and shown masked
      expect(res.body.passengers).toEqual([
        expect.objectContaining({ fullName: `${TAG} Abebe Bikila`, lastName: 'Bikila', passengerType: 'adult', hasPassport: true, passportNumber: '*****4567', customerId: customerA }),
      ]);
      expect(res.body.passengers[0]).not.toHaveProperty('passportNo');
      expect(res.body.passengers[0]).not.toHaveProperty('passportNumberEnc');
      expect(res.body.passengers[0]).not.toHaveProperty('passportHash');
      expect(JSON.stringify(res.body)).not.toContain('EP1234567');
      expect(await auditActions(res.body.id)).toEqual(['CREATE']); // service entry only, interceptor skipped
    });

    it('computes the total in exact decimals: (subtotal + fee - discount) + 15% tax rounded half-up', async () => {
      // taxable = 100.10 + 0.20 - 0.05 = 100.25; tax = 15.0375 -> 15.04; total = 115.29
      const res = await newSale({ subtotal: 100.1, serviceFee: 0.2, discount: 0.05, discountReason: 'Promo', taxRate: 15 });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ subtotal: '100.1', serviceFee: '0.2', discount: '0.05', taxRate: '15', taxAmount: '15.04', amountDue: '115.29', discountReason: 'Promo' });
      const row = await prisma.sale.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.amountDue.toFixed(2)).toBe('115.29');
    });

    it('no float drift: 0.1 + 0.2 style amounts and a large total stay exact', async () => {
      const a = await newSale({ subtotal: 0.1, serviceFee: 0.2 });
      expect(a.body.amountDue).toBe('0.3');
      const b = await newSale({ subtotal: 9_999_999_999.98, serviceFee: 0.01 });
      expect(b.body.amountDue).toBe('9999999999.99');
      const c = await newSale({ subtotal: 9_999_999_999.99, serviceFee: 0.01 });
      expect(c.body.error.code).toBe('AMOUNT_TOO_LARGE');
    });

    it.each([
      ['amountDue', { amountDue: 1 }],
      ['total', { total: 1 }],
      ['taxAmount', { taxAmount: 1 }],
      ['totalAmount', { totalAmount: 1 }],
      ['ticketStatus', { ticketStatus: 'PAID' }],
      ['version', { version: 9 }],
    ])('400: a client-supplied %s is rejected, never trusted', async (_n, over) => {
      const res = await newSale(over);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it.each([
      ['discount larger than subtotal + fee', { discount: 50001, discountReason: 'x' }, 'DISCOUNT_TOO_LARGE'],
      ['discount without a reason', { discount: 10 }, 'DISCOUNT_REASON_REQUIRED'],
      ['sale date in the future', { saleDate: future(2) }, 'SALE_DATE_IN_FUTURE'],
      ['segment with identical origin and destination', { segments: [segment({ destination: 'ADD' })] }, 'INVALID_SEGMENT'],
      ['arrival before departure', { segments: [segment({ arriveAt: futureTs(29) })] }, 'INVALID_SEGMENT'],
      ['second segment departing before the first lands', { segments: [segment(), segment({ origin: 'DXB', destination: 'LHR', departAt: futureTs(30, 10), arriveAt: futureTs(30, 20) })] }, 'INVALID_SEGMENT'],
      ['only an infant', { passengers: [{ firstName: 'Baby', lastName: 'Bikila', passengerType: 'infant' }] }, 'INVALID_PASSENGERS'],
      ['more infants than adults', { passengers: [{ firstName: 'A', lastName: 'One', passengerType: 'adult' }, { firstName: 'B', lastName: 'Two', passengerType: 'infant' }, { firstName: 'C', lastName: 'Three', passengerType: 'infant' }] }, 'INVALID_PASSENGERS'],
    ])('400: %s', async (_n, over, code) => {
      const res = await newSale(over);
      expect([_n, res.status, res.body.error.code]).toEqual([_n, 400, code]);
    });

    it.each([
      ['negative subtotal', { subtotal: -1 }],
      ['3 decimal places', { subtotal: 10.123 }],
      ['tax rate over 100', { subtotal: 10, taxRate: 101 }],
      ['negative service fee', { serviceFee: -5 }],
      ['lowercase currency code of wrong length', { currency: 'birr' }],
      ['no segments', { segments: [] }],
      ['missing subtotal', { subtotal: undefined }],
      ['missing customer', { customerId: undefined }],
      ['bad flight number', { segments: [segment({ flightNo: 'XXXXXXXX' })] }],
      ['bad PNR', { pnr: 'no' }],
      ['unknown passenger type', { passengers: [{ fullName: 'A', passengerType: 'senior' }] }],
    ])('400 VALIDATION_ERROR: %s', async (_n, over) => {
      const res = await newSale(over);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('currency is normalised to upper case and may differ from ETB (totals stay per currency)', async () => {
      const res = await newSale({ currency: 'usd', subtotal: 700 });
      expect(res.status).toBe(201);
      expect(res.body.currency).toBe('USD');
    });

    it('explicit passengers are validated together, stored encrypted and returned masked', async () => {
      const res = await newSale({
        passengers: [
          { firstName: 'Abebe', lastName: 'Bikila', passengerType: 'adult', passportNumber: 'ep-1234567', passportExpiryDate: future(3650) },
          { firstName: 'Little', lastName: 'Bikila', passengerType: 'child' },
        ],
      });
      expect(res.status).toBe(201);
      const byName = Object.fromEntries(res.body.passengers.map((p: any) => [p.firstName, p]));
      expect(byName.Abebe).toMatchObject({ fullName: 'Abebe Bikila', passportNumber: '*****4567', hasPassport: true });
      expect(byName.Little).toMatchObject({ passengerType: 'child', hasPassport: false, passportNumber: null });
      const raw = await prisma.passenger.findFirstOrThrow({ where: { saleId: res.body.id, firstName: 'Abebe' } });
      expect(raw.passportNumberEnc).toMatch(/^v1:k1:/);
      expect(raw.passportNumberEnc).not.toContain('EP1234567');
    });

    it('400 for an invalid initial passenger list', async () => {
      const adult = { firstName: 'A', lastName: 'B', passengerType: 'adult' };
      expect((await newSale({ passengers: [{ ...adult, passengerType: 'infant' }] })).body.error.code).toBe('INVALID_PASSENGERS');
      expect((await newSale({ passengers: [adult, adult] })).body.error.code).toBe('DUPLICATE_PASSENGER');
      expect((await newSale({ passengers: [{ ...adult, passportNumber: 'EP1234567', passportExpiryDate: '2020-01-01' }] })).body.error.code).toBe('PASSPORT_EXPIRED');
      expect((await newSale({ passengers: [{ fullName: 'Old Style', passengerType: 'adult' }] })).status).toBe(400);
    });
  });

  // ───────────────────────── customers and agents ─────────────────────────
  describe('customer and agent validation', () => {
    it('404 CUSTOMER_NOT_FOUND for an unknown customer; nothing is written', async () => {
      const before = await prisma.sale.count();
      const res = await newSale({ customerId: randomUUID() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('CUSTOMER_NOT_FOUND');
      expect(await prisma.sale.count()).toBe(before);
    });

    it('400 CUSTOMER_INACTIVE for a deactivated customer', async () => {
      const res = await newSale({ customerId: inactiveCustomer });
      expect(res.body.error.code).toBe('CUSTOMER_INACTIVE');
    });

    it('400 for a malformed customer id', async () => {
      expect((await newSale({ customerId: 'abc' })).status).toBe(400);
    });

    it('manager creates for themselves by default and may name any active sales agent', async () => {
      const own = await newSale({}, users.manager);
      expect(own.body.salesAgentId).toBe(users.manager.id);
      const other = await newSale({ salesAgentId: users.agentB.id }, users.manager);
      expect(other.status).toBe(201);
      expect(other.body.salesAgentId).toBe(users.agentB.id);
    });

    it('admin must name the owning agent (admins do not sell)', async () => {
      const res = await newSale({}, users.admin);
      expect(res.body.error.code).toBe('SALES_AGENT_REQUIRED');
      expect((await newSale({ salesAgentId: users.agentA.id }, users.admin)).status).toBe(201);
    });

    it.each([
      ['support agent', 'support', 'AGENT_NOT_SALES'],
      ['finance officer', 'finance', 'AGENT_NOT_SALES'],
      ['deactivated agent', 'inactiveAgent', 'AGENT_INACTIVE'],
    ])('owner must be an active sales user: %s', async (_n, key, code) => {
      const res = await newSale({ salesAgentId: users[key].id }, users.manager);
      expect([res.status, res.body.error.code]).toEqual([400, code]);
    });

    it('404 for an unknown agent; a sales agent cannot record a sale for someone else', async () => {
      expect((await newSale({ salesAgentId: randomUUID() }, users.manager)).status).toBe(404);
      const res = await newSale({ salesAgentId: users.agentB.id }, users.agentA);
      expect([res.status, res.body.error.code]).toEqual([403, 'ASSIGN_FORBIDDEN']);
    });
  });

  // ───────────────────────── inquiry conversion ─────────────────────────
  describe('inquiry conversion (POST /sales {inquiryId})', () => {
    it('201: validates, creates the sale from the option, converts + links the inquiry, records the activity', async () => {
      const inq = await readyInquiry();
      const opt = inq.options[0]; // 2 x 25000.10 + 18000.05 + 2500 = 70500.25
      const res = await call('POST', '/sales', users.agentA, { inquiryId: inq.id, optionId: opt.id, serviceFee: 500, discount: 250, discountReason: 'Loyal', taxRate: 15 });
      expect(res.status).toBe(201);
      // taxable = 70500.25 + 500 - 250 = 70750.25; tax = 10612.5375 -> 10612.54; total = 81362.79
      expect(res.body).toMatchObject({
        inquiryId: inq.id,
        subtotal: '70500.25',
        serviceFee: '500',
        discount: '250',
        taxAmount: '10612.54',
        amountDue: '81362.79',
        currency: 'ETB',
        ticketStatus: 'RESERVED',
        salesAgentId: users.agentA.id,
        inquiry: { id: inq.id, reference: inq.reference, status: 'CONVERTED_TO_SALE' },
      });
      expect(res.body.segments).toEqual([expect.objectContaining({ sequence: 1, flightNo: 'ET 600', origin: 'ADD', destination: 'DXB' })]);

      const after = (await call('GET', `/inquiries/${inq.id}`, users.agentA)).body;
      expect(after).toMatchObject({ status: 'CONVERTED_TO_SALE', sale: { id: res.body.id, reference: res.body.reference }, nextFollowUpAt: null });
      expect(after.options.find((o: any) => o.id === opt.id).selected).toBe(true);

      const h = (await call('GET', `/inquiries/${inq.id}/history`, users.agentA)).body.data;
      expect(h.slice(-2).map((e: any) => e.action)).toEqual(['STATUS_CHANGE', 'CONVERTED']);
      expect(h.at(-1).after).toMatchObject({ saleId: res.body.id, saleReference: res.body.reference, optionId: opt.id });
      const sh = (await call('GET', `/sales/${res.body.id}/history`, users.agentA)).body.data;
      expect(sh).toHaveLength(1);
      expect(sh[0]).toMatchObject({ action: 'CREATE', after: { source: 'inquiry', inquiryReference: inq.reference, optionId: opt.id } });
    });

    it('the inquiry\'s own convert endpoint is the same workflow', async () => {
      const inq = await readyInquiry();
      const res = await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id, serviceFee: 500 });
      expect(res.status).toBe(201);
      expect(res.body.sale).toMatchObject({ subtotal: '70500.25', amountDue: '71000.25', inquiryId: inq.id });
      expect(res.body.inquiry.status).toBe('CONVERTED_TO_SALE');
    });

    it('SAL-02 / SAL-07: tickets cannot be issued until everyone the price covers is on the sale', async () => {
      const inq = await readyInquiry({ tripType: 'ONE_WAY', returnDate: undefined }); // 2 adults, 1 child, 1 infant
      const { id } = (await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })).body.sale;
      await addPayment(id, 70500.25);
      await prisma.sale.update({ where: { id }, data: { ticketStatus: 'PAID', pnr: 'ABC123' } });
      const issue = async () => {
        const sale = (await call('GET', `/sales/${id}`, users.agentA)).body;
        const base = String(Date.now()).slice(-11);
        return call('POST', `/sales/${id}/issue-tickets`, users.agentA, {
          version: sale.version,
          tickets: sale.passengers.map((p: any, i: number) => ({ passengerId: p.id, ticketNumber: `${base}${10 + i}` })),
        });
      };

      const before = (await call('GET', `/sales/${id}`, users.agentA)).body;
      expect(before).toMatchObject({ expectedPassengers: 4, inquiry: { id: inq.id, reference: inq.reference, status: 'CONVERTED_TO_SALE' } });
      expect(Object.keys(before.inquiry).sort()).toEqual(['id', 'reference', 'status']); // the existing shape is unchanged

      const refused = await issue();
      expect([refused.status, refused.body.error.code, refused.body.error.fields]).toEqual([400, 'PASSENGERS_MISSING', { expected: 4, registered: 1 }]);
      expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).ticketStatus).toBe('PAID');

      for (const [firstName, passengerType] of [['Sara', 'adult'], ['Liya', 'child'], ['Noah', 'infant']]) {
        await prisma.passenger.create({ data: { saleId: id, firstName, lastName: 'Bikila', fullName: `${firstName} Bikila`, passengerType } });
      }
      expect((await issue()).status).toBeLessThan(300);
      expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).ticketStatus).toBe('TICKET_ISSUED');
    });

    it('SAL-01 / SAL-07: a return trip cannot be ticketed without its flight back; adding it with the existing endpoint is enough', async () => {
      const inq = await readyInquiry({ adults: 1, children: 0, infants: 0 }); // ADD - DXB and back
      const { id } = (await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })).body.sale;
      await addPayment(id, 25000.1);
      await prisma.sale.update({ where: { id }, data: { ticketStatus: 'PAID', pnr: 'ABC123' } });
      const read = async () => (await call('GET', `/sales/${id}`, users.agentA)).body;
      const issue = async () => {
        const s = await read();
        return call('POST', `/sales/${id}/issue-tickets`, users.agentA, { version: s.version, tickets: [{ passengerId: s.passengers[0].id, ticketNumber: String(Date.now()).slice(-13).padStart(13, '7') }] });
      };

      expect((await read()).missingFlight).toEqual({ tripType: 'RETURN', returnDate: future(40), flightNumbers: inq.options[0].flightNumbers, legs: [{ origin: 'DXB', destination: 'ADD', date: future(40) }] });
      const refused = await issue();
      expect([refused.status, refused.body.error.code]).toEqual([400, 'FLIGHTS_MISSING']);

      const s = await read();
      const out = segment({ departAt: futureTs(30), arriveAt: futureTs(30, 13) });
      const back = segment({ flightNo: 'ET 601', origin: 'DXB', destination: 'ADD', departAt: futureTs(40), arriveAt: futureTs(40, 13) });
      expect((await call('POST', `/sales/${id}/reschedule`, users.agentA, { version: s.version, reason: 'Return flight added', segments: [out, back] })).status).toBeLessThan(300);

      const after = await read();
      expect(after.missingFlight).toBeNull();
      expect([after.segments.length, after.subtotal]).toEqual([2, s.subtotal]); // the price does not change
      expect((await issue()).status).toBeLessThan(300);
    });

    it('INQ-01 / SAL-07: a multi-city sale starts with the first planned flight and is ticketed only with all of them', async () => {
      const legs = [
        { origin: 'ADD', destination: 'DXB', date: future(30) },
        { origin: 'DXB', destination: 'BKK', date: future(35) },
        { origin: 'BKK', destination: 'ADD', date: future(40) },
      ];
      const inq = await readyInquiry({ tripType: 'MULTI_CITY', returnDate: undefined, legs, adults: 1, children: 0, infants: 0 });
      const { sale } = (await call('POST', `/inquiries/${inq.id}/convert`, users.agentA, { optionId: inq.options[0].id })).body;
      expect(sale.segments.map((s: any) => `${s.origin}-${s.destination}`)).toEqual(['ADD-DXB']);
      expect(sale.missingFlight).toMatchObject({ tripType: 'MULTI_CITY', legs: legs.slice(1) });
      await addPayment(sale.id, 25000.1);
      await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus: 'PAID', pnr: 'ABC123' } });
      const read = async () => (await call('GET', `/sales/${sale.id}`, users.agentA)).body;
      const fly = async (...segments: any[]) => expect((await call('POST', `/sales/${sale.id}/reschedule`, users.agentA, { version: (await read()).version, reason: 'Flights added', segments })).status).toBeLessThan(300);
      const issue = async () => {
        const s = await read();
        return call('POST', `/sales/${sale.id}/issue-tickets`, users.agentA, { version: s.version, tickets: [{ passengerId: s.passengers[0].id, ticketNumber: String(Date.now()).slice(-13).padStart(13, '7') }] });
      };
      const one = segment({ departAt: futureTs(30), arriveAt: futureTs(30, 13) });
      const two = segment({ flightNo: 'EK 384', origin: 'DXB', destination: 'BKK', departAt: futureTs(35), arriveAt: futureTs(35, 13) });
      const three = segment({ flightNo: 'ET 609', origin: 'BKK', destination: 'ADD', departAt: futureTs(40), arriveAt: futureTs(40, 13) });
      await fly(one, two); // two flights used to be enough
      const refused = await issue();
      expect([refused.status, refused.body.error.code]).toEqual([400, 'FLIGHTS_MISSING']);
      expect(refused.body.error.message).toContain('BKK - ADD');
      await fly(one, two, three);
      expect((await issue()).status).toBeLessThan(300);
    });

    it('404 INQUIRY_NOT_FOUND for an unknown inquiry', async () => {
      const res = await call('POST', '/sales', users.agentA, { inquiryId: randomUUID(), optionId: randomUUID() });
      expect([res.status, res.body.error.code]).toEqual([404, 'INQUIRY_NOT_FOUND']);
    });

    it('400 for malformed ids; optionId is required with inquiryId', async () => {
      expect((await call('POST', '/sales', users.agentA, { inquiryId: 'nope', optionId: randomUUID() })).status).toBe(400);
      expect((await call('POST', '/sales', users.agentA, { inquiryId: randomUUID() })).status).toBe(400);
    });

    it('only from RESPONSE_SENT (Table 3.2a): other statuses -> 409, no sale', async () => {
      const inq = await readyInquiry();
      await call('POST', `/inquiries/${inq.id}/options`, users.agentA, option()); // back to PRICE_CONFIRMED
      const res = await call('POST', '/sales', users.agentA, { inquiryId: inq.id, optionId: inq.options[0].id });
      expect([res.status, res.body.error.code]).toEqual([409, 'INVALID_STATUS_TRANSITION']);
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(0);
    });

    it('the option must belong to the inquiry; expired options are refused', async () => {
      const a = await readyInquiry();
      const b = await readyInquiry();
      const wrong = await call('POST', '/sales', users.agentA, { inquiryId: a.id, optionId: b.options[0].id });
      expect([wrong.status, wrong.body.error.code]).toEqual([404, 'OPTION_NOT_FOUND']);
      await prisma.inquiryOption.update({ where: { id: a.options[0].id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const exp = await call('POST', '/sales', users.agentA, { inquiryId: a.id, optionId: a.options[0].id });
      expect([exp.status, exp.body.error.code]).toEqual([409, 'OPTION_EXPIRED']);
    });

    it('customer must match and be active; price and travel details may not be supplied by the client', async () => {
      const inq = await readyInquiry();
      const body = { inquiryId: inq.id, optionId: inq.options[0].id };
      expect((await call('POST', '/sales', users.agentA, { ...body, customerId: customerB })).body.error.code).toBe('CUSTOMER_MISMATCH');
      expect((await call('POST', '/sales', users.agentA, { ...body, subtotal: 1 })).body.error.code).toBe('PRICE_FROM_OPTION');
      expect((await call('POST', '/sales', users.agentA, { ...body, segments: [segment()] })).body.error.code).toBe('PRICE_FROM_OPTION');
      expect((await call('POST', '/sales', users.agentA, { ...body, currency: 'USD' })).body.error.code).toBe('CURRENCY_MISMATCH');
      await prisma.customer.update({ where: { id: customerA }, data: { isActive: false } });
      try {
        expect((await call('POST', '/sales', users.agentA, body)).body.error.code).toBe('CUSTOMER_INACTIVE');
      } finally {
        await prisma.customer.update({ where: { id: customerA }, data: { isActive: true } });
      }
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(0);
    });

    it('409 ALREADY_CONVERTED on a second conversion, through either endpoint, naming the existing sale', async () => {
      const inq = await readyInquiry();
      const body = { optionId: inq.options[0].id };
      const first = await call('POST', '/sales', users.agentA, { inquiryId: inq.id, ...body });
      const viaSales = await call('POST', '/sales', users.manager, { inquiryId: inq.id, ...body });
      const viaInquiry = await call('POST', `/inquiries/${inq.id}/convert`, users.manager, body);
      for (const r of [viaSales, viaInquiry]) {
        expect(r.status).toBe(409);
        expect(r.body.error).toMatchObject({ code: 'ALREADY_CONVERTED', fields: { saleId: first.body.id, saleReference: first.body.reference } });
      }
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(1);
    });

    it('concurrent conversions (8 requests, both endpoints, two roles): exactly one sale, one 201', async () => {
      const inq = await readyInquiry();
      const body = { optionId: inq.options[0].id };
      const before = await salCounter();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          i % 2 === 0
            ? call('POST', '/sales', users.agentA, { inquiryId: inq.id, ...body })
            : call('POST', `/inquiries/${inq.id}/convert`, users.manager, body),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_CONVERTED')).toBe(true);
      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(1);
      expect(await salCounter()).toBe(before + 1); // losers gave their numbers back
      const actions = await auditActions(inq.id);
      expect(actions.filter((a) => a === 'CONVERTED')).toHaveLength(1);
    });

    it('a sales agent cannot convert another agent\'s inquiry or an unassigned one (403)', async () => {
      const inq = await readyInquiry();
      const body = { inquiryId: inq.id, optionId: inq.options[0].id };
      const others = await call('POST', '/sales', users.agentB, body);
      expect([others.status, others.body.error.code]).toEqual([403, 'NOT_YOUR_INQUIRY']);
      const un = await call('POST', '/inquiries', users.agentA, { customerId: customerA, tripType: 'ONE_WAY', origin: 'ADD', destination: 'NBO', travelDate: future(20), channel: 'phone' });
      const r = await call('POST', '/sales', users.agentA, { inquiryId: un.body.id, optionId: randomUUID() });
      expect([r.status, r.body.error.code]).toEqual([403, 'NOT_ASSIGNED_TO_YOU']);
    });

    it('ROLLBACK: a failure at the last step leaves no sale, no status change, no audit, and gives the SAL number back', async () => {
      const inq = await readyInquiry();
      const body = { inquiryId: inq.id, optionId: inq.options[0].id };
      const auditBefore = await prisma.auditLog.count({ where: { entityId: inq.id } });
      const counterBefore = await salCounter();

      const original = (sales as any).audit.bind(sales);
      const spy = jest.spyOn(sales as any, 'audit').mockImplementation(async (...args: any[]) => {
        if (args[1] && args[2] === 'sales' && args[3] === 'CREATE') throw new Error('simulated failure after all writes');
        return original(...args);
      });
      try {
        const failed = await call('POST', '/sales', users.agentA, body);
        expect(failed.status).toBe(500);
      } finally {
        spy.mockRestore();
      }

      expect(await prisma.sale.count({ where: { inquiryId: inq.id } })).toBe(0);
      const row = await prisma.inquiry.findUniqueOrThrow({ where: { id: inq.id }, include: { options: true } });
      expect(row.status).toBe('RESPONSE_SENT');
      expect(row.options.some((o) => o.selected)).toBe(false);
      expect(await prisma.auditLog.count({ where: { entityId: inq.id } })).toBe(auditBefore);
      expect(await salCounter()).toBe(counterBefore);

      // and the same request works afterwards, drawing the number the failed attempt had
      const ok = await call('POST', '/sales', users.agentA, body);
      expect(ok.status).toBe(201);
      expect(await salCounter()).toBe(counterBefore + 1);
    });

    it('ROLLBACK (direct sale): a failure after the insert leaves nothing behind', async () => {
      const counterBefore = await salCounter();
      const salesBefore = await prisma.sale.count({ where: { customerId: customerB } });
      const original = (sales as any).audit.bind(sales);
      const spy = jest.spyOn(sales as any, 'audit').mockImplementation(async (...args: any[]) => {
        if (args[2] === 'sales' && args[3] === 'CREATE') throw new Error('simulated');
        return original(...args);
      });
      try {
        expect((await newSale({ customerId: customerB })).status).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect(await prisma.sale.count({ where: { customerId: customerB } })).toBe(salesBefore);
      expect(await salCounter()).toBe(counterBefore);
    });

    it('the database itself refuses an inconsistent total and a converted inquiry without a sale', async () => {
      const sale = (await newSale()).body;
      await expect(prisma.sale.update({ where: { id: sale.id }, data: { amountDue: 1 } })).rejects.toThrow(/chk_sales_total/);
      await expect(prisma.sale.update({ where: { id: sale.id }, data: { discount: 5 } })).rejects.toThrow(/chk_sales_(total|discount_reason)/);
      const inq = await readyInquiry();
      await expect(prisma.inquiry.update({ where: { id: inq.id }, data: { status: 'CONVERTED_TO_SALE' } })).rejects.toThrow(/no sale references it/);
    });
  });

  // ───────────────────────── update ─────────────────────────
  describe('PATCH /sales/:id', () => {
    it('notes + PNR change; version increments once; no-op changes nothing; history records before/after', async () => {
      const sale = (await newSale()).body;
      const res = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, notes: 'Window seats', pnr: 'ab12cd' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ notes: 'Window seats', pnr: 'AB12CD', version: 2 });

      const again = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 2, notes: 'Window seats' });
      expect(again.status).toBe(200);
      expect(again.body.version).toBe(2);
      expect(await auditActions(sale.id)).toEqual(['CREATE', 'UPDATE']);

      const h = (await call('GET', `/sales/${sale.id}/history`, users.agentA)).body.data;
      expect(h[1]).toMatchObject({ action: 'UPDATE', user: { id: users.agentA.id }, changes: ['notes', 'pnr'], before: { notes: null }, after: { notes: 'Window seats' } });
    });

    it('price change recomputes every total server-side and keeps the identity', async () => {
      const sale = (await newSale({ serviceFee: 100 })).body;
      const res = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, subtotal: 60000, discount: 1000, discountReason: 'Promo', taxRate: 15 });
      expect(res.status).toBe(200);
      // taxable = 60000 + 100 - 1000 = 59100; tax = 8865; total = 67965
      expect(res.body).toMatchObject({ subtotal: '60000', serviceFee: '100', discount: '1000', taxAmount: '8865', amountDue: '67965' });
      const clear = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 2, discount: 0 });
      expect(clear.body).toMatchObject({ discount: '0', discountReason: null, taxAmount: '9015', amountDue: '69115' });
    });

    it('rejects totals sent by the client, bad discounts and a missing version', async () => {
      const sale = (await newSale()).body;
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, amountDue: 1 })).status).toBe(400);
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, discount: 60000, discountReason: 'x' })).body.error.code).toBe('DISCOUNT_TOO_LARGE');
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, discount: 5 })).body.error.code).toBe('DISCOUNT_REASON_REQUIRED');
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { notes: 'x' })).status).toBe(400);
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, subtotal: null })).status).toBe(400);
    });

    it('409 STALE_VERSION: a change based on an outdated read is never silently applied', async () => {
      const sale = (await newSale()).body;
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, notes: 'first' })).status).toBe(200);
      const stale = await call('PATCH', `/sales/${sale.id}`, users.manager, { version: 1, notes: 'overwrite attempt' });
      expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
      expect(stale.body.error.fields).toEqual({ currentVersion: 2, yourVersion: 1 });
      expect((await call('GET', `/sales/${sale.id}`, users.agentA)).body.notes).toBe('first');
    });

    it('two concurrent edits from the same version: exactly one wins', async () => {
      const sale = (await newSale()).body;
      const [a, b] = await Promise.all([
        call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, subtotal: 111 }),
        call('PATCH', `/sales/${sale.id}`, users.manager, { version: 1, subtotal: 222 }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const final = (await call('GET', `/sales/${sale.id}`, users.manager)).body;
      expect(final.version).toBe(2);
      expect(['111', '222']).toContain(final.subtotal);
      expect(final.amountDue).toBe(final.subtotal);
    });

    it('travel details and date can be replaced while editable; PNR/notes only otherwise', async () => {
      const sale = (await newSale()).body;
      const res = await call('PATCH', `/sales/${sale.id}`, users.agentA, {
        version: 1,
        saleDate: future(0),
        segments: [segment({ flightNo: 'ET 700' }), segment({ origin: 'DXB', destination: 'LHR', flightNo: 'EK 001', departAt: futureTs(30, 20), arriveAt: futureTs(31, 4) })],
      });
      expect(res.status).toBe(200);
      expect(res.body.segments.map((s: any) => [s.sequence, s.flightNo])).toEqual([[1, 'ET 700'], [2, 'EK 001']]);
    });

    it('SALE_HAS_PAYMENTS: price and currency are locked once a payment exists; notes still change', async () => {
      const sale = (await newSale()).body;
      await addPayment(sale.id, 1000);
      const price = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, subtotal: 1 });
      expect([price.status, price.body.error.code]).toEqual([409, 'SALE_HAS_PAYMENTS']);
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, notes: 'still ok' })).status).toBe(200);
    });

    it('SALE_LOCKED: a cancelled sale\'s price cannot change and a confirmed (paid) sale is not overwritten', async () => {
      const sale = (await newSale()).body;
      await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'Changed plans' });
      const r = await call('PATCH', `/sales/${sale.id}`, users.manager, { version: 2, subtotal: 5 });
      expect([r.status, r.body.error.code]).toEqual([409, 'SALE_LOCKED']);
      const pnr = await call('PATCH', `/sales/${sale.id}`, users.manager, { version: 2, pnr: 'ZZ99ZZ' });
      expect(pnr.body.error.code).toBe('SALE_LOCKED');

      const paid = (await newSale()).body;
      await prisma.sale.update({ where: { id: paid.id }, data: { ticketStatus: 'PAID' } }); // what Payment Management will do
      const p = await call('PATCH', `/sales/${paid.id}`, users.manager, { version: 1, subtotal: 5 });
      expect([p.status, p.body.error.code]).toEqual([409, 'SALE_LOCKED']);
    });

    it('only a manager/admin reassigns (REASSIGN logged); owner must be an active sales user', async () => {
      const sale = (await newSale()).body;
      const denied = await call('PATCH', `/sales/${sale.id}`, users.agentA, { version: 1, salesAgentId: users.agentB.id });
      expect([denied.status, denied.body.error.code]).toEqual([403, 'REASSIGN_FORBIDDEN']);
      expect((await call('PATCH', `/sales/${sale.id}`, users.manager, { version: 1, salesAgentId: users.support.id })).body.error.code).toBe('AGENT_NOT_SALES');
      const ok = await call('PATCH', `/sales/${sale.id}`, users.manager, { version: 1, salesAgentId: users.agentB.id });
      expect(ok.status).toBe(200);
      expect(ok.body.salesAgentId).toBe(users.agentB.id);
      expect((await auditActions(sale.id)).at(-1)).toBe('REASSIGN');
      expect((await call('GET', `/sales/${sale.id}`, users.agentA)).status).toBe(404); // old owner loses access
    });
  });

  // ───────────────────────── status / cancellation ─────────────────────────
  describe('PATCH /sales/:id/status', () => {
    it('RESERVED -> PAYMENT_PENDING; each change recorded with user and time', async () => {
      const sale = (await newSale()).body;
      const res = await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'PAYMENT_PENDING' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ticketStatus: 'PAYMENT_PENDING', version: 2, isEditable: true });
      const h = (await call('GET', `/sales/${sale.id}/history`, users.agentA)).body.data;
      expect(h.at(-1)).toMatchObject({ action: 'STATUS_CHANGE', user: { id: users.agentA.id }, before: { ticketStatus: 'RESERVED' }, after: { ticketStatus: 'PAYMENT_PENDING' } });
      expect(typeof h.at(-1).at).toBe('string');
    });

    it('statuses tied to evidence cannot be set by hand: PAID, TICKET_ISSUED', async () => {
      const sale = (await newSale()).body;
      const paid = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'PAID' });
      expect([paid.status, paid.body.error.code]).toEqual([409, 'PAID_IS_AUTOMATIC']);
      const issued = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'TICKET_ISSUED' });
      expect([issued.status, issued.body.error.code]).toEqual([409, 'ISSUE_REQUIRES_TICKETS']); // TC-SAL-012
    });

    it('409 INVALID_STATUS_TRANSITION outside Table 3.3a; nothing is written', async () => {
      const sale = (await newSale()).body;
      for (const status of ['TRAVEL_COMPLETED', 'REFUNDED']) {
        const r = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status });
        expect([status, r.status]).toEqual([status, 409]);
      }
      expect(await auditActions(sale.id)).toEqual(['CREATE']);
      expect((await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'OPEN' })).status).toBe(400);
    });

    it('cancel needs a reason; stores who/when/why; closed sales cannot be reopened', async () => {
      const sale = (await newSale()).body;
      const noReason = await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED' });
      expect(noReason.body.error.code).toBe('CANCEL_REASON_REQUIRED');
      const res = await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'Customer changed plans' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ticketStatus: 'CANCELLED', cancellationReason: 'Customer changed plans', isEditable: false });
      expect(res.body.cancelledAt).not.toBeNull();
      const again = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 2, status: 'RESERVED' });
      expect(again.body.error.code).toBe('INVALID_STATUS_TRANSITION');
      const h = (await call('GET', `/sales/${sale.id}/history`, users.agentA)).body.data;
      expect(h.at(-1).after).toMatchObject({ ticketStatus: 'CANCELLED', reason: 'Customer changed plans' });
    });

    it('cancelling a sale that has payments or is paid/issued needs a manager', async () => {
      const sale = (await newSale()).body;
      await addPayment(sale.id, 500);
      const agent = await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'x' });
      expect([agent.status, agent.body.error.code]).toEqual([403, 'CANCEL_NEEDS_MANAGER']);
      const mgr = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'CANCELLED', reason: 'Refund requested' });
      expect(mgr.status).toBe(200);
      expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).ticketStatus).toBe('CANCELLED');
    });

    it('CANCELLED -> REFUNDED needs a payment and a refund entry (SAL-04)', async () => {
      const noPay = (await newSale()).body;
      await call('PATCH', `/sales/${noPay.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'x' });
      const refused = await call('PATCH', `/sales/${noPay.id}/status`, users.manager, { version: 2, status: 'REFUNDED' });
      expect([refused.status, refused.body.error.code]).toEqual([409, 'REFUND_WITHOUT_PAYMENT']); // TC-SAL-012

      const sale = (await newSale()).body;
      await addPayment(sale.id, 500);
      await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'CANCELLED', reason: 'x' });
      expect((await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 2, status: 'REFUNDED' })).body.error.code).toBe('REFUND_ENTRY_REQUIRED');
      await addPayment(sale.id, -500, true);
      const ok = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 2, status: 'REFUNDED' });
      expect([ok.status, ok.body.ticketStatus]).toEqual([200, 'REFUNDED']);
    });

    it('cancelling cancels the pending departure reminder (SAL-08) in the same transaction', async () => {
      const sale = (await newSale()).body;
      const n = await prisma.notification.create({
        data: { type: 'PRE_DEPARTURE_REMINDER', customerId: customerA, body: 'r', status: 'QUEUED', relatedType: 'sales', relatedId: sale.id, scheduledFor: new Date(Date.now() + 86_400_000) },
      });
      await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'x' });
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe('CANCELLED');
    });

    it('409 STALE_VERSION on status changes; concurrent cancel + payment-pending: exactly one wins', async () => {
      const sale = (await newSale()).body;
      const [a, b] = await Promise.all([
        call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'x' }),
        call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'PAYMENT_PENDING' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const late = await call('PATCH', `/sales/${sale.id}/status`, users.manager, { version: 1, status: 'PAYMENT_PENDING' });
      expect(late.body.error.code).toBe('STALE_VERSION');
    });
  });

  // ───────────────────────── list / search / filters ─────────────────────────
  describe('GET /sales', () => {
    let mine: any;
    let theirs: any;
    let usd: any;
    let cancelled: any;
    let fromInquiry: any;

    beforeAll(async () => {
      mine = (await newSale({ customerId: customerA, pnr: 'LIST01', subtotal: 1000 }, users.agentA)).body;
      theirs = (await newSale({ customerId: customerB, subtotal: 2000 }, users.agentB)).body;
      usd = (await newSale({ customerId: customerB, currency: 'USD', subtotal: 300 }, users.agentB)).body;
      cancelled = (await newSale({ customerId: customerA, subtotal: 4000 }, users.agentA)).body;
      await call('PATCH', `/sales/${cancelled.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'x' });
      const inq = await readyInquiry();
      fromInquiry = (await call('POST', '/sales', users.agentA, { inquiryId: inq.id, optionId: inq.options[0].id })).body;
      fromInquiry.inquiryReference = inq.reference;
    });

    const ids = (res: any) => res.body.data.map((r: any) => r.id);
    const list = (qs: string, who: U = users.manager) => call('GET', `/sales?pageSize=100&${qs}`, who);

    it('filters by customer, agent, status, currency, inquiry', async () => {
      expect(ids(await list(`customerId=${customerB}`))).toEqual(expect.arrayContaining([theirs.id, usd.id]));
      expect(ids(await list(`customerId=${customerB}`))).not.toContain(mine.id);
      const byAgent = await list(`salesAgentId=${users.agentB.id}`);
      expect(byAgent.body.data.every((r: any) => r.salesAgentId === users.agentB.id)).toBe(true);
      expect(ids(byAgent)).toEqual(expect.arrayContaining([theirs.id, usd.id]));
      expect(ids(await list('status=CANCELLED'))).toContain(cancelled.id);
      expect(ids(await list('status=CANCELLED'))).not.toContain(mine.id);
      expect(ids(await list(`currency=USD&customerId=${customerB}`))).toEqual([usd.id]);
      expect(ids(await list(`inquiryId=${fromInquiry.inquiryId}`))).toEqual([fromInquiry.id]);
    });

    it('"me" filter and agent scoping: a sales agent sees own sales only, whatever the filter', async () => {
      const me = await list('salesAgentId=me', users.agentA);
      expect(me.body.data.every((r: any) => r.salesAgentId === users.agentA.id)).toBe(true);
      const all = await list('', users.agentA);
      expect(ids(all)).toContain(mine.id);
      expect(ids(all)).not.toContain(theirs.id);
      expect((await list(`salesAgentId=${users.agentB.id}`, users.agentA)).body.total).toBe(0);
      expect((await list(`q=${theirs.reference}`, users.agentA)).body.total).toBe(0);
      expect((await list(`customerId=${customerB}`, users.agentA)).body.total).toBe(0);
    });

    it('search by reference, PNR, customer name, source inquiry reference', async () => {
      expect(ids(await list(`q=${mine.reference}`))).toEqual([mine.id]);
      expect(ids(await list('q=list01'))).toEqual([mine.id]);
      expect(ids(await list(`q=${encodeURIComponent(TAG + ' Tirunesh')}`))).toEqual(expect.arrayContaining([theirs.id, usd.id]));
      expect(ids(await list(`q=${fromInquiry.inquiryReference}`))).toEqual([fromInquiry.id]);
    });

    it('sale date range, sorting and pagination', async () => {
      expect(ids(await list(`saleDateFrom=${future(1)}`))).toEqual([]);
      expect(ids(await list(`saleDateFrom=${eatToday()}&saleDateTo=${eatToday()}&customerId=${customerB}`))).toEqual(expect.arrayContaining([theirs.id]));
      const sorted = await list(`customerId=${customerB}&sort=amountDue:asc`);
      expect(sorted.body.data.map((r: any) => r.currency + r.amountDue)).toEqual(['USD300', 'ETB2000']);
      const p1 = await call('GET', `/sales?q=${TAG}&pageSize=2&page=1`, users.manager);
      const p2 = await call('GET', `/sales?q=${TAG}&pageSize=2&page=2`, users.manager);
      expect(p1.body.data).toHaveLength(2);
      expect(p1.body.total).toBe(p2.body.total);
      expect(ids(p1).some((i: string) => ids(p2).includes(i))).toBe(false);
    });

    it('totalsByCurrency never mixes currencies (SAL-10)', async () => {
      const res = await list(`customerId=${customerB}`);
      expect(res.body.totalsByCurrency).toEqual([
        { currency: 'ETB', count: expect.any(Number), amountDue: expect.any(String) },
        { currency: 'USD', count: expect.any(Number), amountDue: expect.any(String) },
      ]);
      const usdTotal = res.body.totalsByCurrency.find((t: any) => t.currency === 'USD');
      expect(Number(usdTotal.amountDue)).toBeGreaterThanOrEqual(300);
      expect(Number(usdTotal.amountDue)).toBeLessThan(2000); // ETB amounts are not added in
    });

    it('rows carry the customer, agent and counts, but no passport numbers', async () => {
      const row = (await list(`q=${mine.reference}`)).body.data[0];
      expect(row).toMatchObject({ customer: { id: customerA }, salesAgent: { id: users.agentA.id }, _count: { segments: 1, passengers: 1 } });
      expect(JSON.stringify(row)).not.toContain('EP1234567');
    });

    it('400 on invalid filters', async () => {
      for (const qs of ['status=OPEN', 'customerId=x', 'salesAgentId=bob', 'sort=customer.passportNo', 'currency=birr', 'saleDateFrom=2030-02-31', 'pageSize=1000']) {
        const res = await call('GET', `/sales?${qs}`, users.manager);
        expect([qs, res.status]).toEqual([qs, 400]);
      }
    });
  });

  // ───────────────────────── details + authorization ─────────────────────────
  describe('GET /sales/:id and authorization', () => {
    let sale: any;
    beforeAll(async () => {
      sale = (await newSale({ salesAgentId: users.agentA.id }, users.manager)).body;
    });

    it('details include customer, agent, segments, passengers; passport numbers only for selling roles', async () => {
      for (const key of ['agentA', 'manager', 'admin']) {
        const res = await call('GET', `/sales/${sale.id}`, users[key]);
        expect([key, res.status, res.body.passengers[0].passportNumber]).toEqual([key, 200, '*****4567']);
        expect(JSON.stringify(res.body)).not.toContain('EP1234567');
      }
      for (const key of ['support', 'finance']) {
        const res = await call('GET', `/sales/${sale.id}`, users[key]);
        expect(res.status).toBe(200);
        for (const field of ['passportNumber', 'passportExpiryDate', 'dateOfBirth', 'gender', 'passportNo']) expect(res.body.passengers[0]).not.toHaveProperty(field);
        expect(res.body.passengers[0].hasPassport).toBe(true);
        expect(JSON.stringify(res.body)).not.toContain('EP1234567');
        expect(res.body).toMatchObject({ customer: { id: customerA }, salesAgent: { id: users.agentA.id }, segments: [expect.anything()] });
      }
    });

    it('support and finance can read lists and history, but not create or change anything', async () => {
      for (const key of ['support', 'finance']) {
        expect((await call('GET', '/sales?pageSize=1', users[key])).status).toBe(200);
        expect((await call('GET', `/sales/${sale.id}/history`, users[key])).status).toBe(200);
        expect((await call('POST', '/sales', users[key], saleBody())).status).toBe(403);
        expect((await call('PATCH', `/sales/${sale.id}`, users[key], { version: 1, notes: 'x' })).status).toBe(403);
        expect((await call('PATCH', `/sales/${sale.id}/status`, users[key], { version: 1, status: 'PAYMENT_PENDING' })).status).toBe(403);
      }
    });

    it('another sales agent gets 404 (existence not revealed) on get, history, patch and status', async () => {
      expect((await call('GET', `/sales/${sale.id}`, users.agentB)).status).toBe(404);
      expect((await call('GET', `/sales/${sale.id}/history`, users.agentB)).status).toBe(404);
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentB, { version: 1, notes: 'x' })).status).toBe(404);
      expect((await call('PATCH', `/sales/${sale.id}/status`, users.agentB, { version: 1, status: 'PAYMENT_PENDING' })).status).toBe(404);
    });

    it('unauthenticated -> 403; unknown sale -> 404; malformed id -> 400', async () => {
      for (const [m, p] of [['GET', '/sales'], ['POST', '/sales'], ['GET', `/sales/${sale.id}`], ['PATCH', `/sales/${sale.id}`], ['GET', `/sales/${sale.id}/history`]] as const) {
        expect([m, p, (await call(m, p, null, m === 'GET' ? undefined : {})).status]).toEqual([m, p, 403]);
      }
      expect((await call('GET', `/sales/${randomUUID()}`, users.manager)).status).toBe(404);
      expect((await call('GET', '/sales/not-a-uuid', users.manager)).status).toBe(400);
      expect((await call('GET', `/sales/${randomUUID()}/history`, users.manager)).status).toBe(404);
    });

    it('history is ordered, carries user and time, and has no duplicate interceptor entries', async () => {
      const s = (await newSale()).body;
      await call('PATCH', `/sales/${s.id}`, users.agentA, { version: 1, notes: 'n' });
      await call('PATCH', `/sales/${s.id}/status`, users.agentA, { version: 2, status: 'PAYMENT_PENDING' });
      const h = (await call('GET', `/sales/${s.id}/history`, users.agentA)).body.data;
      expect(h.map((e: any) => e.action)).toEqual(['CREATE', 'UPDATE', 'STATUS_CHANGE']);
      expect(h.every((e: any) => e.user.id === users.agentA.id && typeof e.at === 'string')).toBe(true);
      expect(h.map((e: any) => e.at)).toEqual([...h.map((e: any) => e.at)].sort());
      expect(h[0].changes).not.toContain('version');
    });
  });
});
