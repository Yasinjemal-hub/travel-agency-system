import { customerPassportColumns } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'crypto';
import { INestApplication, Logger, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { SalesModule } from '../sales/sales.module';
import { PassengersModule } from './passengers.module';
import { CustomersModule } from '../customers/customers.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { eatToday } from '../../common/utils/eat-date';

/**
 * Passenger Management end to end, against a REAL PostgreSQL: real controllers, DTO validation pipe,
 * permission guard, exception filter, audit interceptor, services, Prisma, AES-256-GCM encryption,
 * migrations (CHECKs, unique index). Only JWT verification is replaced: user id + role come from headers.
 *
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp") with
 * `prisma migrate deploy` applied. Every row the suite creates is deleted afterwards. The real-DB suites
 * share one database (reference counters), so run them one after another:  npm run test:db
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

const TAG = `pax2e-${Date.now()}`;
// Counted from the agency's date (Addis Ababa), like the app; a UTC-based date is a day behind 00:00-03:00 there.
const future = (days: number) => new Date(Date.parse(`${eatToday()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const futureTs = (days: number, hour = 8) => `${future(days)}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const yearsAgo = (years: number) => new Date(Date.now() - years * 365.25 * 86_400_000).toISOString().slice(0, 10);

d('Passenger Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;

  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let plainCustomer: string; // no passport on the profile
  let passportCustomer: string; // profile has a valid passport
  let expiredCustomer: string; // profile passport already expired

  /** Every passport number this suite ever sends: the final sweeps prove none of them was stored or logged in clear. */
  const SECRETS = new Set<string>(['EP1234567', 'EP7654321']);
  const secret = (n: string) => (SECRETS.add(n.replace(/[\s-]/g, '').toUpperCase()), n);

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, text };
  };

  const saleBody = (over: Record<string, unknown> = {}) => ({
    customerId: plainCustomer,
    subtotal: 50000,
    currency: 'ETB',
    segments: [
      { airline: 'Ethiopian Airlines', flightNo: 'ET 600', origin: 'ADD', destination: 'DXB', departAt: futureTs(30, 8), arriveAt: futureTs(30, 13), travelClass: 'Economy' },
    ],
    ...over,
  });
  const newSale = async (over: Record<string, unknown> = {}, who: U = users.agentA) => {
    const res = await call('POST', '/sales', who, saleBody(over));
    expect(res.status).toBe(201);
    return res.body;
  };

  const adult = (over: Record<string, unknown> = {}) => ({
    firstName: 'Almaz',
    lastName: 'Ayana',
    passengerType: 'adult',
    ...over,
  });
  const withPassport = (n: string, over: Record<string, unknown> = {}) =>
    adult({ passportNumber: secret(n), passportExpiryDate: future(3650), ...over });

  const add = (saleId: string, body: Record<string, unknown>, who: U = users.agentA) =>
    call('POST', `/sales/${saleId}/passengers`, who, { ...('passportNumber' in body || 'passportExpiryDate' in body ? {} : { passportNumber: secret(`T${randomUUID().slice(0, 12).replace(/-/g, '')}`), passportExpiryDate: future(3650) }), ...body });

  const auditRows = (entityId: string) => prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: 'asc' }] });

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });

    // The app refuses to start without keys, and ConfigService prefers process.env: pin explicit test keys.

    const mk = async (key: string, role: UserRole) => {
      const u = await prisma.user.create({
        data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive: true, mustChangePassword: false },
      });
      users[key] = { id: u.id, role };
    };
    await mk('admin', UserRole.ADMIN);
    await mk('manager', UserRole.MANAGER);
    await mk('agentA', UserRole.SALES_AGENT);
    await mk('agentB', UserRole.SALES_AGENT);
    await mk('support', UserRole.SUPPORT_AGENT);
    await mk('finance', UserRole.FINANCE_OFFICER);

    // keys first: the fixtures below encrypt with them, and the app under test must read them with the same ones
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.PASSPORT_ENCRYPTION_OLD_KEYS;
    const phone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    plainCustomer = (await prisma.customer.create({ data: { fullName: 'Abebe Bikila', phone: phone() } })).id;
    passportCustomer = (
      await prisma.customer.create({ data: { fullName: 'Zed Yilma Tadesse', phone: phone(), ...customerPassportColumns(randomUUID(), 'EP1234567'), passportExpiry: new Date(future(3650)), nationality: 'eth', gender: 'm' } })
    ).id;
    expiredCustomer = (await prisma.customer.create({ data: { fullName: 'Old Timer', phone: phone(), ...customerPassportColumns(randomUUID(), 'EP7654321'), passportExpiry: new Date('2020-01-01') } })).id;

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, SalesModule, PassengersModule, CustomersModule],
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
    const customerIds = [plainCustomer, passportCustomer, expiredCustomer].filter(Boolean);
    const userIds = Object.values(users).map((u) => u.id);
    const saleRows = await prisma.sale.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const saleIds = saleRows.map((s) => s.id);
    const paxIds = (await prisma.passenger.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })).map((p) => p.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...saleIds, ...paxIds] } }, { userId: { in: userIds } }] } });
    await prisma.sale.deleteMany({ where: { customerId: { in: customerIds } } }); // segments + passengers cascade
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── registration ─────────────────────────
  describe('POST /sales/:saleId/passengers', () => {
    it('400: a passenger cannot be added without a passport number (SAL-02)', async () => {
      const sale = await newSale();
      const res = await call('POST', `/sales/${sale.id}/passengers`, users.agentA, adult());
      expect([res.status, res.body.error.code]).toEqual([400, 'PASSPORT_NUMBER_REQUIRED']);
      expect(await prisma.passenger.count({ where: { saleId: sale.id, firstName: 'Almaz' } })).toBe(0);
    });

    it('201: registers a passenger; normalises the data, derives the full name, masks the passport', async () => {
      const sale = await newSale();
      const res = await add(sale.id, {
        firstName: '  Almaz ',
        middleName: 'Tulu',
        lastName: "O'Brien-Ayana",
        passengerType: 'adult',
        dateOfBirth: '1990-05-14',
        gender: 'f',
        nationality: 'eth',
        passportNumber: secret('zp-765 4321'),
        passportExpiryDate: future(3650),
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        saleId: sale.id,
        firstName: 'Almaz',
        middleName: 'Tulu',
        lastName: "O'Brien-Ayana",
        fullName: "Almaz Tulu O'Brien-Ayana",
        passengerType: 'adult',
        dateOfBirth: '1990-05-14',
        gender: 'F',
        nationality: 'ETH',
        hasPassport: true,
        passportNumber: '*****4321',
        passportExpiryDate: future(3650),
        version: 1,
        warnings: [],
      });
      expect(res.headers.get('cache-control')).toBe('no-store');
      for (const leaked of ['passportNumberEnc', 'passportHash', 'passportNo']) expect(res.body).not.toHaveProperty(leaked);
      expect(res.text).not.toContain('ZP7654321');
    });

    it('stores the passport ENCRYPTED: no plaintext in the table, ciphertext is v1:<key>:..., hash is a keyed digest', async () => {
      const sale = await newSale();
      const res = await add(sale.id, withPassport('QR2468013', { firstName: 'Bekele' }));
      const raw = await prisma.passenger.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(raw.passportNumberEnc).toMatch(/^v1:k1:[\w-]+:[\w-]+:[\w-]+$/);
      expect(raw.passportNumberEnc).not.toContain('QR2468013');
      expect(raw.passportHash).toMatch(/^[0-9a-f]{64}$/);
      expect(raw.passportHash).not.toContain('QR2468013');
      // and nowhere else in the row
      expect(JSON.stringify(raw)).not.toContain('QR2468013');
      expect((await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM passengers WHERE passport_number_enc LIKE '%QR2468013%'`) as any)[0].n).toBe(0);
    });

    it('the same number encrypts to different ciphertexts on different passengers (random IV, per-row binding)', async () => {
      const a = await add((await newSale()).id, withPassport('SAMEPASS1', { firstName: 'Chaltu' }));
      const b = await add((await newSale()).id, withPassport('SAMEPASS1', { firstName: 'Chaltu' })); // another sale: allowed
      expect(b.status).toBe(201);
      const [ra, rb] = await Promise.all([a.body.id, b.body.id].map((id) => prisma.passenger.findUniqueOrThrow({ where: { id } })));
      expect(ra.passportNumberEnc).not.toBe(rb.passportNumberEnc);
      expect(ra.passportHash).not.toBe(rb.passportHash); // sale-scoped: not linkable across sales
    });

    it('writes exactly one passenger audit entry and one sale-history entry, neither containing the number', async () => {
      const sale = await newSale();
      const res = await add(sale.id, withPassport('AB1234567', { firstName: 'Dawit' }));
      const own = await auditRows(res.body.id);
      expect(own.map((a) => [a.entityType, a.action])).toEqual([['passengers', 'CREATE']]); // generic interceptor skipped
      const after = JSON.parse(own[0].after!);
      expect(after).toMatchObject({ firstName: 'Dawit', passportNumber: '*****4567' });
      expect(after.passportDigest).toMatch(/^[0-9a-f]{10}$/);
      expect(own[0].before).toBeNull();
      expect(own[0].after).not.toContain('AB1234567');
      expect(own[0].userId).toBe(users.agentA.id);

      const history = (await call('GET', `/sales/${sale.id}/history`, users.agentA)).body.data;
      expect(history.at(-1)).toMatchObject({ action: 'PASSENGER_ADDED', user: { id: users.agentA.id }, after: { passengerId: res.body.id, name: 'Dawit Ayana', passengerType: 'adult' } });
      expect(JSON.stringify(history)).not.toContain('AB1234567');
    });

    it('supports multiple passengers per sale; the list is ordered and masked', async () => {
      const sale = await newSale(); // lead: the customer, as an adult
      await add(sale.id, withPassport('LL1111111', { firstName: 'Eyerusalem' }));
      await add(sale.id, adult({ firstName: 'Fikru', passengerType: 'child', dateOfBirth: yearsAgo(5) }));
      await add(sale.id, adult({ firstName: 'Genet', passengerType: 'infant', dateOfBirth: yearsAgo(1) }));
      const list = await call('GET', `/sales/${sale.id}/passengers`, users.agentA);
      expect(list.status).toBe(200);
      expect(list.body.total).toBe(4);
      expect(list.body.data.map((p: any) => [p.firstName, p.passengerType])).toEqual([
        ['Abebe', 'adult'],
        ['Eyerusalem', 'adult'],
        ['Fikru', 'child'],
        ['Genet', 'infant'],
      ]);
      expect(list.body.data[1].passportNumber).toBe('*****1111');
      expect(list.text).not.toContain('LL1111111');
      expect(list.headers.get('cache-control')).toBe('no-store');
      // the sale detail agrees
      expect((await call('GET', `/sales/${sale.id}`, users.agentA)).body.passengers).toHaveLength(4);
    });

    it('the customer becomes the lead passenger when the sale is created without a list, linked to the profile', async () => {
      const sale = await newSale();
      expect(sale.passengers).toEqual([expect.objectContaining({ firstName: 'Abebe', lastName: 'Bikila', passengerType: 'adult', customerId: plainCustomer, hasPassport: false })]);
    });

    it('a profile passport is copied onto the lead passenger encrypted; an expired or incomplete one is left out, never failing the sale', async () => {
      const ok = await newSale({ customerId: passportCustomer });
      expect(ok.passengers[0]).toMatchObject({ firstName: 'Zed', middleName: 'Yilma', lastName: 'Tadesse', nationality: 'ETH', gender: 'M', hasPassport: true, passportNumber: '*****4567' });
      const raw = await prisma.passenger.findUniqueOrThrow({ where: { id: ok.passengers[0].id } });
      expect(raw.passportNumberEnc).toMatch(/^v1:k1:/);
      expect(raw.passportNumberEnc).not.toContain('EP1234567');

      const expired = await newSale({ customerId: expiredCustomer });
      expect(expired.passengers[0]).toMatchObject({ lastName: 'Timer', hasPassport: false, passportNumber: null });
      expect(JSON.stringify(expired)).not.toContain('EP7654321');
    });

    it('returns a warning (not an error) when the passport expires less than 6 months after the trip', async () => {
      const sale = await newSale();
      const res = await add(sale.id, withPassport('WW7777777', { firstName: 'Hana', passportExpiryDate: future(100) }));
      expect(res.status).toBe(201);
      expect(res.body.warnings).toEqual([expect.objectContaining({ code: 'PASSPORT_EXPIRES_WITHIN_6_MONTHS' })]);
    });

    it.each([
      ['missing first name', { firstName: undefined }, 'VALIDATION_ERROR'],
      ['missing last name', { lastName: undefined }, 'VALIDATION_ERROR'],
      ['blank first name', { firstName: '   ' }, 'VALIDATION_ERROR'],
      ['digits in a name', { firstName: 'Almaz2' }, 'VALIDATION_ERROR'],
      ['name over 100 characters', { lastName: 'A'.repeat(101) }, 'VALIDATION_ERROR'],
      ['unknown passenger type', { passengerType: 'senior' }, 'VALIDATION_ERROR'],
      ['malformed passport number', { passportNumber: 'AB', passportExpiryDate: future(3650) }, 'VALIDATION_ERROR'],
      ['passport number with symbols', { passportNumber: 'AB#1234567', passportExpiryDate: future(3650) }, 'VALIDATION_ERROR'],
      ['passport number of 21 characters', { passportNumber: 'A'.repeat(21), passportExpiryDate: future(3650) }, 'VALIDATION_ERROR'],
      ['impossible date of birth', { dateOfBirth: '1990-02-31' }, 'VALIDATION_ERROR'],
      ['future date of birth', { dateOfBirth: future(10) }, 'VALIDATION_ERROR'],
      ['gender "Q"', { gender: 'Q' }, 'VALIDATION_ERROR'],
      ['nationality "ET"', { nationality: 'ET' }, 'VALIDATION_ERROR'],
      ['nationality "Ethiopian"', { nationality: 'Ethiopian' }, 'VALIDATION_ERROR'],
      ['legacy fullName field', { fullName: 'Almaz Ayana' }, 'VALIDATION_ERROR'],
      ['client-supplied saleId', { saleId: randomUUID() }, 'VALIDATION_ERROR'],
      ['client-supplied ciphertext', { passportNumberEnc: 'v1:k1:a:b:c' }, 'VALIDATION_ERROR'],
      ['client-supplied version', { version: 5 }, 'VALIDATION_ERROR'],
      ['passport number without expiry', { passportNumber: 'XY1234567' }, 'PASSPORT_EXPIRY_REQUIRED'],
      ['passport expiry without number', { passportExpiryDate: future(3650) }, 'PASSPORT_NUMBER_REQUIRED'],
      ['expired passport', { passportNumber: 'XY1234567', passportExpiryDate: '2020-01-01' }, 'PASSPORT_EXPIRED'],
      ['passport expiring before the trip ends', { passportNumber: 'XY1234567', passportExpiryDate: future(29) }, 'PASSPORT_EXPIRES_BEFORE_TRAVEL'],
      ['expiry decades away', { passportNumber: 'XY1234567', passportExpiryDate: future(365 * 25) }, 'INVALID_PASSPORT_EXPIRY'],
      ['an adult who is 5 years old', { dateOfBirth: yearsAgo(5) }, 'PASSENGER_TYPE_AGE_MISMATCH'],
      ['a child who is 30 years old', { passengerType: 'child', dateOfBirth: yearsAgo(30) }, 'PASSENGER_TYPE_AGE_MISMATCH'],
      ['an infant who is 5 years old', { passengerType: 'infant', dateOfBirth: yearsAgo(5) }, 'PASSENGER_TYPE_AGE_MISMATCH'],
    ])('400: %s', async (_name, over, code) => {
      const sale = await newSale();
      const res = await add(sale.id, { ...withPassportless(), ...over });
      expect([_name, res.status, res.body.error.code]).toEqual([_name, 400, code]);
      expect(await prisma.passenger.count({ where: { saleId: sale.id } })).toBe(1); // only the lead: nothing was written
    });

    it('400 INVALID_PASSENGERS: a second infant on a one-adult sale', async () => {
      const sale = await newSale();
      expect((await add(sale.id, adult({ firstName: 'Ibsa', passengerType: 'infant', dateOfBirth: yearsAgo(1) }))).status).toBe(201);
      const res = await add(sale.id, adult({ firstName: 'Jemal', passengerType: 'infant', dateOfBirth: yearsAgo(1) }));
      expect([res.status, res.body.error.code]).toEqual([400, 'INVALID_PASSENGERS']);
    });

    it('404 for an unknown sale, 400 for a malformed sale id', async () => {
      expect((await add(randomUUID(), adult())).status).toBe(404);
      expect((await call('POST', '/sales/not-a-uuid/passengers', users.agentA, adult())).status).toBe(400);
      expect((await call('GET', `/sales/${randomUUID()}/passengers`, users.agentA)).status).toBe(404);
      expect((await call('GET', '/sales/not-a-uuid/passengers', users.agentA)).status).toBe(400);
    });
  });

  /** A valid adult with no passport, for the table-driven validation cases above. */
  function withPassportless() {
    return adult({ firstName: 'Kidist' });
  }

  // ───────────────────────── duplicates ─────────────────────────
  describe('duplicate passengers within a sale', () => {
    it('409: the same passport number, even typed differently', async () => {
      const sale = await newSale();
      const first = await add(sale.id, withPassport('DUP1234567', { firstName: 'Lemlem' }));
      const dup = await add(sale.id, withPassport('dup-123 4567', { firstName: 'Mesfin' }));
      expect(dup.status).toBe(409);
      expect(dup.body.error).toMatchObject({ code: 'DUPLICATE_PASSENGER', fields: { reason: 'passport', existingPassengerId: first.body.id, canConfirm: false } });
      expect(dup.text).not.toContain('Lemlem'); // the other passenger's details are not echoed
      expect(await prisma.passenger.count({ where: { saleId: sale.id } })).toBe(2);
    });

    it('the same passport on a different sale is fine (the check is per sale)', async () => {
      const a = await newSale();
      const b = await newSale();
      expect((await add(a.id, withPassport('CROSS12345', { firstName: 'Nardos' }))).status).toBe(201);
      expect((await add(b.id, withPassport('CROSS12345', { firstName: 'Nardos' }))).status).toBe(201);
    });

    it('409: same name and same date of birth; no way to confirm', async () => {
      const sale = await newSale();
      await add(sale.id, adult({ firstName: 'Olana', dateOfBirth: '1985-01-01' }));
      const dup = await add(sale.id, adult({ firstName: 'OLANA', dateOfBirth: '1985-01-01', confirmDuplicate: true }));
      expect(dup.body.error.fields).toMatchObject({ reason: 'name_and_date_of_birth', canConfirm: false });
      expect(dup.status).toBe(409);
    });

    it('same name, different dates of birth: two people', async () => {
      const sale = await newSale();
      await add(sale.id, adult({ firstName: 'Pawulos', dateOfBirth: '1985-01-01' }));
      expect((await add(sale.id, adult({ firstName: 'Pawulos', dateOfBirth: '1986-01-01' }))).status).toBe(201);
    });

    it('same name with no date of birth is ambiguous: 409 until confirmed with confirmDuplicate', async () => {
      const sale = await newSale();
      await add(sale.id, adult({ firstName: 'Qene' }));
      const dup = await add(sale.id, adult({ firstName: 'qené' })); // accents and case are ignored
      expect(dup.status).toBe(409);
      expect(dup.body.error.fields).toMatchObject({ reason: 'same_name', canConfirm: true });
      const confirmed = await add(sale.id, adult({ firstName: 'Qene', confirmDuplicate: true }));
      expect(confirmed.status).toBe(201);
    });

    it('the customer\'s own lead passenger counts: adding "Abebe Bikila" again needs confirmation', async () => {
      const sale = await newSale();
      const res = await add(sale.id, { firstName: 'Abebe', lastName: 'Bikila', passengerType: 'adult' });
      expect([res.status, res.body.error.code]).toEqual([409, 'DUPLICATE_PASSENGER']);
    });

    it('6 simultaneous requests with one passport: exactly one passenger is created', async () => {
      const sale = await newSale();
      const names = ['Rahel', 'Samuel', 'Tigist', 'Umer', 'Veronica', 'Wondimu'];
      const results = await Promise.all(names.map((firstName) => add(sale.id, withPassport('RACE123456', { firstName }))));
      // include any 500's message in the failure output: a concurrency bug must be diagnosable
      expect(results.map((r) => (r.status === 500 ? `500: ${r.body?.error?.message}` : r.status)).sort()).toEqual([201, 409, 409, 409, 409, 409]);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'DUPLICATE_PASSENGER')).toBe(true);
      expect(await prisma.passenger.count({ where: { saleId: sale.id, passportHash: { not: null } } })).toBe(1);
    });

    it('a request queued behind a long-held lock on the sale waits for it instead of failing', async () => {
      const sale = await newSale();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const locker = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM sales WHERE id = ${sale.id}::uuid FOR UPDATE`;
          await held;
        },
        { timeout: 30_000 },
      );
      await new Promise((r) => setTimeout(r, 300));
      const pending = add(sale.id, adult({ firstName: 'Waiter' }));
      await new Promise((r) => setTimeout(r, 6_000)); // longer than Prisma's default 5 s transaction timeout
      release();
      await locker;
      const res = await pending;
      expect([res.status, res.body?.error?.message]).toEqual([201, undefined]);
    }, 45_000);

    it('moving the trip later is refused while a registered passport would no longer be valid (409, ids only)', async () => {
      const sale = await newSale();
      const ok = (await add(sale.id, withPassport('TRIP123456', { firstName: 'Trip', passportExpiryDate: future(100) }))).body; // fine for a trip on day 30
      const move = (days: number) => ({
        version: 1,
        segments: [{ airline: 'Ethiopian Airlines', flightNo: 'ET 600', origin: 'ADD', destination: 'DXB', departAt: futureTs(days, 8), arriveAt: futureTs(days, 13), travelClass: 'Economy' }],
      });
      const refused = await call('PATCH', `/sales/${sale.id}`, users.agentA, move(200));
      expect([refused.status, refused.body.error.code]).toEqual([409, 'TRIP_CHANGE_CONFLICTS_WITH_PASSENGERS']);
      expect(refused.body.error.fields.passengers).toEqual([{ passengerId: ok.id, code: 'PASSPORT_EXPIRES_BEFORE_TRAVEL' }]);
      expect(refused.text).not.toContain('TRIP123456');
      expect((await call('GET', `/sales/${sale.id}`, users.agentA)).body.version).toBe(1); // nothing changed
      expect((await call('PATCH', `/sales/${sale.id}`, users.agentA, move(60))).status).toBe(200); // still before the expiry
    });

    it('a duplicate inside the initial list of POST /sales is refused too', async () => {
      const res = await call('POST', '/sales', users.agentA, saleBody({ passengers: [withPassport('INIT123456', { firstName: 'Xeno' }), withPassport('INIT123456', { firstName: 'Yared' })] }));
      expect([res.status, res.body.error.code]).toEqual([409, 'DUPLICATE_PASSENGER']);
    });
  });

  // ───────────────────────── sale status ─────────────────────────
  describe('sale status rules', () => {
    it('no passengers can be added to a cancelled sale (409 SALE_LOCKED)', async () => {
      const sale = await newSale();
      await call('PATCH', `/sales/${sale.id}/status`, users.agentA, { version: 1, status: 'CANCELLED', reason: 'test' });
      const res = await add(sale.id, adult({ firstName: 'Zerihun' }));
      expect([res.status, res.body.error.code]).toEqual([409, 'SALE_LOCKED']);
    });

    it('after the ticket is issued: no new passengers, no name changes, but a renewed passport can still be recorded', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('ISS1234567', { firstName: 'Abeba' }))).body;
      await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus: 'TICKET_ISSUED' } }); // what Payment Management will do

      expect((await add(sale.id, adult({ firstName: 'Birhanu' }))).body.error.code).toBe('SALE_LOCKED');
      const rename = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, lastName: 'Changed' });
      expect([rename.status, rename.body.error.code]).toEqual([409, 'SALE_LOCKED']);
      const renewed = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, passportNumber: secret('NEW1234567'), passportExpiryDate: future(3700) });
      expect(renewed.status).toBe(200);
      expect(renewed.body.passportNumber).toBe('******4567'); // 10 characters: 6 hidden, last 4 shown
    });

    it('a completed or refunded sale cannot change at all', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('CMP1234567', { firstName: 'Chernet' }))).body;
      await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus: 'TRAVEL_COMPLETED' } });
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, passportExpiryDate: future(3700) });
      expect([res.status, res.body.error.code]).toEqual([409, 'SALE_LOCKED']);
      expect((await add(sale.id, adult({ firstName: 'Debebe' }))).status).toBe(409);
    });
  });

  // ───────────────────────── details + masking + access ─────────────────────────
  describe('GET /passengers/:id: masking, reveal and permissions', () => {
    let sale: any;
    let pax: any;

    beforeAll(async () => {
      sale = await newSale();
      pax = (await add(sale.id, withPassport('MK9876543', { firstName: 'Elias', dateOfBirth: '1991-02-03', gender: 'M', nationality: 'ETH' }))).body;
    });

    it('ordinary responses are masked for every selling role', async () => {
      for (const key of ['agentA', 'manager', 'admin']) {
        const res = await call('GET', `/passengers/${pax.id}`, users[key]);
        expect([key, res.status, res.body.passportNumber, res.body.hasPassport]).toEqual([key, 200, '*****6543', true]);
        expect(res.text).not.toContain('MK9876543');
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
    });

    it('support and finance get no date of birth, gender or passport data at all', async () => {
      for (const key of ['support', 'finance']) {
        const res = await call('GET', `/passengers/${pax.id}`, users[key]);
        expect(res.status).toBe(200);
        for (const field of ['passportNumber', 'passportExpiryDate', 'dateOfBirth', 'gender']) expect(res.body).not.toHaveProperty(field);
        expect(res.body).toMatchObject({ firstName: 'Elias', lastName: 'Ayana', hasPassport: true });
        const list = await call('GET', `/sales/${sale.id}/passengers`, users[key]);
        expect(list.status).toBe(200);
        expect(list.text).not.toMatch(/MK9876543|\*{3}6543|1991-02-03/);
      }
    });

    it('?revealPassport=true returns the full number to Admin, Manager and the owning agent, and audits every reveal', async () => {
      for (const key of ['agentA', 'manager', 'admin']) {
        const res = await call('GET', `/passengers/${pax.id}?revealPassport=true`, users[key]);
        expect([key, res.status, res.body.passportNumber]).toEqual([key, 200, 'MK9876543']);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      const views = (await auditRows(pax.id)).filter((a) => a.action === 'PASSPORT_VIEWED');
      expect(views.map((v) => v.userId).sort()).toEqual([users.admin.id, users.agentA.id, users.manager.id].sort());
      expect(views.every((v) => !(v.after ?? '').includes('MK9876543') && v.before === null)).toBe(true);
      expect(JSON.parse(views[0].after!)).toEqual({ passengerId: pax.id, saleId: sale.id });
    });

    it('revealing is refused for support and finance (403) and for a malformed flag (400); nothing is audited for refusals', async () => {
      const before = (await auditRows(pax.id)).length;
      for (const key of ['support', 'finance']) {
        const res = await call('GET', `/passengers/${pax.id}?revealPassport=true`, users[key]);
        expect([key, res.status, res.body.error.code]).toEqual([key, 403, 'PASSPORT_ACCESS_DENIED']);
        expect(res.text).not.toContain('MK9876543');
      }
      expect((await call('GET', `/passengers/${pax.id}?revealPassport=maybe`, users.manager)).status).toBe(400);
      expect((await auditRows(pax.id)).length).toBe(before);
    });

    it('revealing a passenger without a passport writes no audit entry', async () => {
      // Staff can no longer add one without a passport (SAL-02); older records and a lead copied from the customer may lack it.
      const bare = (await add(sale.id, adult({ firstName: 'Fasil' }))).body;
      await prisma.passenger.update({ where: { id: bare.id }, data: { passportNumberEnc: null, passportHash: null, passportExpiryDate: null } });
      const res = await call('GET', `/passengers/${bare.id}?revealPassport=true`, users.manager);
      expect([res.status, res.body.passportNumber]).toEqual([200, null]);
      expect((await auditRows(bare.id)).map((a) => a.action)).toEqual(['CREATE']);
    });

    it('another sales agent gets 404 on every route (existence not revealed)', async () => {
      expect((await call('GET', `/passengers/${pax.id}`, users.agentB)).status).toBe(404);
      expect((await call('GET', `/passengers/${pax.id}?revealPassport=true`, users.agentB)).status).toBe(404);
      expect((await call('PATCH', `/passengers/${pax.id}`, users.agentB, { version: 1, nationality: 'KEN' })).status).toBe(404);
      expect((await call('GET', `/sales/${sale.id}/passengers`, users.agentB)).status).toBe(404);
      expect((await add(sale.id, adult({ firstName: 'Gebre' }), users.agentB)).status).toBe(404);
    });

    it('support and finance cannot register or change passengers (403)', async () => {
      for (const key of ['support', 'finance']) {
        expect((await add(sale.id, adult({ firstName: 'Habte' }), users[key])).status).toBe(403);
        expect((await call('PATCH', `/passengers/${pax.id}`, users[key], { version: 1, nationality: 'KEN' })).status).toBe(403);
      }
    });

    it('unauthenticated -> 403; unknown passenger -> 404; malformed id -> 400', async () => {
      expect((await call('GET', `/passengers/${pax.id}`, null)).status).toBe(403);
      expect((await call('GET', `/sales/${sale.id}/passengers`, null)).status).toBe(403);
      expect((await call('POST', `/sales/${sale.id}/passengers`, null, adult())).status).toBe(403);
      expect((await call('PATCH', `/passengers/${pax.id}`, null, { version: 1 })).status).toBe(403);
      expect((await call('GET', `/passengers/${randomUUID()}`, users.manager)).status).toBe(404);
      expect((await call('PATCH', `/passengers/${randomUUID()}`, users.manager, { version: 1 })).status).toBe(404);
      expect((await call('GET', '/passengers/not-a-uuid', users.manager)).status).toBe(400);
    });

    it('a ciphertext copied onto another passenger cannot be read (bound to its row); the response degrades safely and the log has no number', async () => {
      const other = (await add(sale.id, withPassport('OT1111111', { firstName: 'Ibrahim' }))).body;
      const donor = await prisma.passenger.findUniqueOrThrow({ where: { id: pax.id } });
      await prisma.passenger.update({ where: { id: other.id }, data: { passportNumberEnc: donor.passportNumberEnc } });
      const errors: string[] = [];
      const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation((m: any) => void errors.push(String(m)));
      try {
        const res = await call('GET', `/passengers/${other.id}`, users.manager);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ passportNumber: null, passportUnreadable: true, hasPassport: true });
        const revealed = await call('GET', `/passengers/${other.id}?revealPassport=true`, users.manager);
        expect(revealed.body.passportNumber).toBeNull();
      } finally {
        spy.mockRestore();
      }
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.join('\n')).toContain(other.id);
      expect(errors.join('\n')).not.toMatch(/MK9876543|OT1111111/);
    });
  });

  // ───────────────────────── updates ─────────────────────────
  describe('PATCH /passengers/:id', () => {
    it('updates names and details; recomputes the full name; bumps the version; records before/after and a sale-history entry', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('UP1234567', { firstName: 'Kebede', dateOfBirth: '1980-01-01' }))).body;
      const res = await call('PATCH', `/passengers/${pax.id}`, users.manager, { version: 1, firstName: 'Kebedech', middleName: 'Tafari', gender: 'f', nationality: 'ken' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ firstName: 'Kebedech', middleName: 'Tafari', fullName: 'Kebedech Tafari Ayana', gender: 'F', nationality: 'KEN', passportNumber: '*****4567', version: 2 });

      const own = await auditRows(pax.id);
      expect(own.map((a) => a.action)).toEqual(['CREATE', 'UPDATE']);
      expect(JSON.parse(own[1].before!)).toMatchObject({ firstName: 'Kebede', middleName: null, gender: null });
      expect(JSON.parse(own[1].after!)).toMatchObject({ firstName: 'Kebedech', middleName: 'Tafari', gender: 'F' });
      expect(own[1].userId).toBe(users.manager.id);

      const history = (await call('GET', `/sales/${sale.id}/history`, users.manager)).body.data;
      expect(history.at(-1)).toMatchObject({ action: 'PASSENGER_UPDATED', after: { passengerId: pax.id, changes: ['firstName', 'gender', 'middleName', 'nationality'] } });
    });

    it('a no-op update changes nothing: no version bump, no audit entry', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('NO1234567', { firstName: 'Lulit' }))).body;
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, firstName: 'Lulit', passportNumber: 'no-1234567', passportExpiryDate: future(3650) });
      expect(res.status).toBe(200);
      expect(res.body.version).toBe(1);
      expect((await auditRows(pax.id)).map((a) => a.action)).toEqual(['CREATE']);
    });

    it('changing the passport re-encrypts it; history shows THAT it changed, never the number', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('OLD1234567', { firstName: 'Mulu' }))).body;
      const before = await prisma.passenger.findUniqueOrThrow({ where: { id: pax.id } });
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, passportNumber: secret('new 7654321') });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ passportNumber: '******4321', version: 2 });

      const after = await prisma.passenger.findUniqueOrThrow({ where: { id: pax.id } });
      expect(after.passportNumberEnc).not.toBe(before.passportNumberEnc);
      expect(after.passportHash).not.toBe(before.passportHash);
      expect(after.passportNumberEnc).not.toContain('NEW7654321');

      const update = (await auditRows(pax.id)).find((a) => a.action === 'UPDATE')!;
      const [b, a] = [JSON.parse(update.before!), JSON.parse(update.after!)];
      expect(b.passportNumber).toBe('******4567');
      expect(a.passportNumber).toBe('******4321');
      expect(b.passportDigest).not.toBe(a.passportDigest);
      expect(`${update.before}${update.after}`).not.toMatch(/OLD1234567|NEW7654321/);
      const history = (await call('GET', `/sales/${sale.id}/history`, users.agentA)).body.data;
      expect(history.at(-1).after.changes).toEqual(['passportNumber']);
    });

    it('removing the passport (null) clears the number and its expiry; adding one needs both', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('RM1234567', { firstName: 'Netsanet' }))).body;
      const removed = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, passportNumber: null });
      expect(removed.body).toMatchObject({ hasPassport: false, passportNumber: null, passportExpiryDate: null, version: 2 });
      const raw = await prisma.passenger.findUniqueOrThrow({ where: { id: pax.id } });
      expect([raw.passportNumberEnc, raw.passportHash, raw.passportExpiryDate]).toEqual([null, null, null]);

      const noExpiry = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 2, passportNumber: secret('RM7654321') });
      expect([noExpiry.status, noExpiry.body.error.code]).toEqual([400, 'PASSPORT_EXPIRY_REQUIRED']);
      const both = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 2, passportNumber: 'RM7654321', passportExpiryDate: future(3650) });
      expect([both.status, both.body.hasPassport]).toEqual([200, true]);
    });

    it('null clears optional fields: middle name, gender, nationality, date of birth', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, adult({ firstName: 'Odda', middleName: 'Gada', gender: 'M', nationality: 'ETH', dateOfBirth: '1980-01-01' }))).body;
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, middleName: null, gender: null, nationality: null, dateOfBirth: null });
      expect(res.body).toMatchObject({ middleName: null, gender: null, nationality: null, dateOfBirth: null, fullName: 'Odda Ayana' });
    });

    it('409 STALE_VERSION: a change based on an outdated read is never silently applied', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, adult({ firstName: 'Petros' }))).body;
      expect((await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, nationality: 'ETH' })).status).toBe(200);
      const stale = await call('PATCH', `/passengers/${pax.id}`, users.manager, { version: 1, nationality: 'KEN' });
      expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
      expect(stale.body.error.fields).toEqual({ currentVersion: 2, yourVersion: 1 });
      expect((await call('GET', `/passengers/${pax.id}`, users.manager)).body.nationality).toBe('ETH');
    });

    it('two simultaneous edits from the same version: exactly one wins', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, adult({ firstName: 'Quteba' }))).body;
      const [a, b] = await Promise.all([
        call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, nationality: 'ETH' }),
        call('PATCH', `/passengers/${pax.id}`, users.manager, { version: 1, nationality: 'KEN' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect((await call('GET', `/passengers/${pax.id}`, users.manager)).body.version).toBe(2);
    });

    it('cannot create a duplicate by editing: a name or passport that matches another passenger -> 409', async () => {
      const sale = await newSale();
      const a = (await add(sale.id, withPassport('ED1111111', { firstName: 'Rediet' }))).body;
      const b = (await add(sale.id, withPassport('ED2222222', { firstName: 'Selam', dateOfBirth: '1990-01-01' }))).body;
      const pass = await call('PATCH', `/passengers/${b.id}`, users.agentA, { version: 1, passportNumber: 'ED1111111' });
      expect([pass.status, pass.body.error.fields.reason, pass.body.error.fields.existingPassengerId]).toEqual([409, 'passport', a.id]);
      const name = await call('PATCH', `/passengers/${b.id}`, users.agentA, { version: 1, firstName: 'Rediet' });
      expect([name.status, name.body.error.fields.reason]).toEqual([409, 'same_name']); // a has no date of birth: ambiguous
      expect((await call('PATCH', `/passengers/${b.id}`, users.agentA, { version: 1, firstName: 'Rediet', confirmDuplicate: true })).status).toBe(200);
    });

    it('re-validates the merged result: type vs date of birth, composition, passport expiry vs trip', async () => {
      const sale = await newSale();
      const child = (await add(sale.id, adult({ firstName: 'Tsion', passengerType: 'child', dateOfBirth: yearsAgo(5) }))).body;
      const asAdult = await call('PATCH', `/passengers/${child.id}`, users.agentA, { version: 1, passengerType: 'adult' });
      expect(asAdult.body.error.code).toBe('PASSENGER_TYPE_AGE_MISMATCH');
      const newDob = await call('PATCH', `/passengers/${child.id}`, users.agentA, { version: 1, dateOfBirth: yearsAgo(40) });
      expect(newDob.body.error.code).toBe('PASSENGER_TYPE_AGE_MISMATCH'); // still typed as a child

      // lead (adult) + Ubah (infant) + Wubit (adult): turning Wubit into an infant would leave 1 adult for 2 infants
      await add(sale.id, adult({ firstName: 'Ubah', passengerType: 'infant', dateOfBirth: yearsAgo(1) }));
      const second = (await add(sale.id, adult({ firstName: 'Wubit' }))).body;
      const toInfant = await call('PATCH', `/passengers/${second.id}`, users.agentA, { version: 1, passengerType: 'infant' });
      expect(toInfant.body.error.code).toBe('INVALID_PASSENGERS');

      const pax = (await add(sale.id, withPassport('RV1234567', { firstName: 'Yodit' }))).body;
      const exp = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, passportExpiryDate: future(29) });
      expect(exp.body.error.code).toBe('PASSPORT_EXPIRES_BEFORE_TRAVEL');
    });

    it('does not block an unrelated edit because of data that was fine when it was entered', async () => {
      const sale = await newSale();
      const pax = (await add(sale.id, withPassport('KEEP123456', { firstName: 'Zenebech' }))).body;
      // trip moves earlier than the passport check would like: shorten the passport window directly
      await prisma.passenger.update({ where: { id: pax.id }, data: { passportExpiryDate: new Date(future(29)) } });
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, { version: 1, nationality: 'ETH' });
      expect(res.status).toBe(200);
    });

    it.each([
      ['missing version', {}],
      ['version 0', { version: 0 }],
      ['unknown property', { version: 1, passportNo: 'X' }],
      ['ciphertext', { version: 1, passportNumberEnc: 'v1:k1:a:b:c' }],
      ['hash', { version: 1, passportHash: 'abc' }],
      ['bad passport', { version: 1, passportNumber: '!!' }],
      ['bad gender', { version: 1, gender: 'Z' }],
      ['blank name', { version: 1, firstName: '  ' }],
      ['sale id', { version: 1, saleId: randomUUID() }],
      ['string "false" for confirmDuplicate is not a boolean', { version: 1, confirmDuplicate: 'false' }],
    ])('400: %s', async (_n, body) => {
      const sale = await newSale();
      const pax = (await add(sale.id, adult({ firstName: 'Aster' }))).body;
      const res = await call('PATCH', `/passengers/${pax.id}`, users.agentA, body);
      expect([_n, res.status]).toEqual([_n, 400]);
    });
  });

  // ───────────────────────── nothing leaks ─────────────────────────
  describe('DELETE /passengers/:id: a passenger added by mistake (SAL-02)', () => {
    const remove = (id: string, who: U | null = users.agentA) => call('DELETE', `/passengers/${id}`, who);
    const sale2 = async () => {
      const sale = await newSale();
      const extra = (await add(sale.id, withPassport('RM1234567'))).body;
      return { sale, lead: sale.passengers[0].id as string, extra: extra.id as string };
    };

    it('removes the person and records who did it, without the passport number', async () => {
      const { sale, lead, extra } = await sale2();
      const r = await remove(extra);
      expect([r.status, r.body]).toEqual([200, { id: extra, removed: true }]);
      expect((await call('GET', `/sales/${sale.id}`, users.agentA)).body.passengers.map((p: any) => p.id)).toEqual([lead]);
      expect((await remove(extra)).status).toBe(404);
      const own = await auditRows(extra);
      expect(own[own.length - 1]).toMatchObject({ action: 'DELETE', userId: users.agentA.id, after: null });
      const onSale = (await auditRows(sale.id)).filter((a) => a.action === 'PASSENGER_REMOVED');
      expect(onSale).toHaveLength(1);
      expect(JSON.stringify([own, onSale])).not.toContain('RM1234567');
      expect((await add(sale.id, withPassport('RM1234567'))).status).toBe(201); // the same passport can be entered again
    });

    it('a sale keeps at least one adult, and an adult for every infant (SAL-01)', async () => {
      const sale = await newSale();
      const lead = sale.passengers[0].id;
      expect((await remove(lead)).body.error.code).toBe('INVALID_PASSENGERS');
      const second = (await add(sale.id, adult({ firstName: 'Second' }))).body.id;
      for (const firstName of ['Babyone', 'Babytwo']) expect((await add(sale.id, adult({ firstName, passengerType: 'infant' }))).status).toBe(201);
      expect((await remove(second)).body.error.code).toBe('INVALID_PASSENGERS');
      expect(await prisma.passenger.count({ where: { saleId: sale.id } })).toBe(4);
    });

    it('not once tickets are issued or the sale is closed', async () => {
      const { sale, extra } = await sale2();
      for (const ticketStatus of ['TICKET_ISSUED', 'TRAVEL_COMPLETED', 'CANCELLED'] as const) {
        await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus, cancelledAt: new Date() } });
        const r = await remove(extra);
        expect([r.status, r.body.error.code]).toEqual([409, 'SALE_LOCKED']);
      }
    });

    it('only for those who may edit the sale (table 3.8a)', async () => {
      const { extra } = await sale2();
      expect((await remove(extra, users.agentB)).status).toBe(404);
      for (const who of [users.support, users.finance, null]) expect((await remove(extra, who)).status).toBe(403);
      expect((await remove(extra, users.manager)).status).toBe(200);
    });
  });

  describe('passport numbers never leak', () => {
    it('GET /customers/:id (any role) shows passengers by name and type only', async () => {
      const sale = await newSale({ customerId: passportCustomer });
      await add(sale.id, withPassport('LEAK123456', { firstName: 'Bruktawit', dateOfBirth: '1990-01-01' }));
      for (const key of ['support', 'finance', 'agentA', 'manager']) {
        const res = await call('GET', `/customers/${passportCustomer}`, users[key]);
        expect(res.status).toBe(200);
        const pax = res.body.sales.find((s: any) => s.id === sale.id).passengers;
        expect(pax.length).toBe(2);
        for (const p of pax) expect(Object.keys(p).sort()).toEqual(['fullName', 'id', 'passengerType', 'ticketNumber']);
        expect(res.text).not.toMatch(/LEAK123456|passportNumberEnc|passportHash|v1:k1:|1990-01-01/);
      }
    });

    it('no response in this suite and no audit row holds a plaintext passport number', async () => {
      const rows = await prisma.auditLog.findMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } }, select: { before: true, after: true } });
      expect(rows.length).toBeGreaterThan(50);
      const haystack = rows.map((r) => `${r.before ?? ''}\n${r.after ?? ''}`).join('\n');
      for (const s of SECRETS) {
        expect([s, haystack.includes(s)]).toEqual([s, false]);
        expect([s, (await prisma.passenger.count({ where: { passportNumberEnc: { contains: s } } }))]).toEqual([s, 0]);
      }
      expect(haystack).not.toMatch(/v1:k1:/); // not even the ciphertext is copied into the audit trail
    });
  });
});
