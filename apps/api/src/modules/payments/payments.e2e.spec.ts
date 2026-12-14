import 'reflect-metadata';
import { randomBytes, randomUUID } from 'crypto';
import { ConfigModule } from '@nestjs/config';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { SalesModule } from '../sales/sales.module';
import { PaymentsModule } from './payments.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { purgePayments } from './testing/payment-test-utils';
import { eatToday } from '../../common/utils/eat-date';

/**
 * Payment Management end to end, against a REAL PostgreSQL: real controllers, DTO validation pipe,
 * permission guard, exception filter, services, Prisma and the migration's CHECKs, unique index and
 * append-only trigger. Only JWT verification is replaced: user id + role come from headers.
 *
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp")
 * with `prisma migrate deploy` applied. Every row this suite creates is deleted afterwards.
 *
 *   BENCH_DATABASE_URL=postgresql://.../travel_agency_bench npx jest payments.e2e
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;

jest.setTimeout(60_000);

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

const TAG = `pay2e-${Date.now()}`;
// Counted from the agency's date (Addis Ababa), like the app; a UTC-based date is a day behind 00:00-03:00 there.
const day = (offset: number) => new Date(Date.parse(`${eatToday()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

d('Payment Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;

  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  let customerId: string;
  const saleIds: string[] = [];

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  /** A sale straight in the database: its price is Sales Management's business, not this suite's. */
  const newSale = async (over: Record<string, unknown> = {}) => {
    const amount = (over.amountDue as number | undefined) ?? 10000;
    const sale = await prisma.sale.create({
      data: {
        reference: `SAL-T-${randomUUID().slice(0, 8)}`,
        customerId,
        salesAgentId: users.agentA.id,
        subtotal: amount,
        amountDue: amount,
        currency: 'ETB',
        ...over,
      } as any,
    });
    saleIds.push(sale.id);
    return sale;
  };

  let counter = 0;
  const ref = () => `TX-${TAG}-${++counter}`.toUpperCase();

  const record = (saleId: string, body: Record<string, unknown> = {}, who: U = users.agentA) =>
    call('POST', `/sales/${saleId}/payments`, who, { amount: 1000, method: 'CASH', ...body });
  const setStatus = (id: string, status: string, reason?: string, who: U = users.finance) =>
    call('PATCH', `/payments/${id}/status`, who, { status, ...(reason ? { reason } : {}) });
  const refund = (id: string, body: Record<string, unknown>, who: U = users.finance) =>
    call('POST', `/payments/${id}/refund`, who, { reason: 'Customer cancelled the trip', ...body });
  /** Records and confirms; returns the payment id. */
  const pay = async (saleId: string, amount: number, extra: Record<string, unknown> = {}) => {
    const r = await record(saleId, { amount, ...extra });
    expect(r.status).toBe(201);
    const c = await setStatus(r.body.payment.id, 'CONFIRMED');
    expect(c.status).toBe(200);
    return r.body.payment.id as string;
  };

  const balanceOf = async (saleId: string) => (await call('GET', `/sales/${saleId}/payments`, users.admin)).body.balance;
  const saleRow = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id } });
  const actions = async (entityId: string) =>
    (await prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((a) => a.action);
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
    await mk('finance2', UserRole.FINANCE_OFFICER);

    customerId = (
      await prisma.customer.create({ data: { fullName: `${TAG} Abebe Bikila`, phone: `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` } })
    ).id;

    // SalesModule brings PassengersModule, which refuses to start without encryption keys.
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.PASSPORT_ENCRYPTION_OLD_KEYS;

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, SalesModule, PaymentsModule],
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
    const userIds = Object.values(users).map((u) => u.id);
    const paymentIds = (await prisma.payment.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })).map((p) => p.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...saleIds, ...paymentIds] } }, { userId: { in: userIds } }] } });
    await purgePayments(prisma, saleIds);
    await prisma.sale.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.domainEvent.deleteMany({ where: { actorId: { in: userIds } } }); // outbox rows written by the actions above
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // ───────────────────────── recording ─────────────────────────

  describe('record a payment', () => {
    it('records a PENDING payment with a unique PAY-YYYY-nnnnn reference, the recorder and the sale reference', async () => {
      const sale = await newSale();
      const r = await record(sale.id, { amount: 2500.5, method: 'MOBILE_MONEY', transactionReference: ` ${ref().toLowerCase()} `, channel: 'Telebirr', note: 'Deposit' });
      expect(r.status).toBe(201);
      const p = r.body.payment;
      expect(p.paymentReference).toMatch(/^PAY-\d{4}-\d{5}$/);
      expect(p).toMatchObject({
        saleId: sale.id,
        saleReference: sale.reference,
        amount: '2500.50',
        currency: 'ETB',
        method: 'MOBILE_MONEY',
        status: 'PENDING',
        isRefund: false,
        channel: 'Telebirr',
        confirmedAt: null,
        confirmedBy: null,
      });
      expect(p.receivedBy.id).toBe(users.agentA.id);
      expect(p.transactionReference).toBe(p.transactionReference.toUpperCase().trim()); // stored canonical
      expect(await actions(p.id)).toEqual(['RECORD']);
    });

    it('a PENDING payment is not money: the balance counts confirmed payments only', async () => {
      const sale = await newSale();
      const r = await record(sale.id, { amount: 10000 });
      expect(r.body.balance).toMatchObject({ amountDue: '10000.00', netPaid: '0.00', pending: '10000.00', outstanding: '10000.00', paymentStatus: 'UNPAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('RESERVED');
    });

    it('issues distinct references to concurrent payments', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const rs = await Promise.all(Array.from({ length: 8 }, () => record(sale.id, { amount: 100 })));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect(new Set(rs.map((r) => r.body.payment.paymentReference)).size).toBe(8);
    });

    it('never trusts a client-provided balance, status, reference or confirmation (400)', async () => {
      const sale = await newSale();
      for (const extra of [{ outstanding: 0 }, { outstandingBalance: '0' }, { status: 'CONFIRMED' }, { paymentReference: 'PAY-2026-00001' }, { confirmedBy: users.admin.id }]) {
        const r = await record(sale.id, extra);
        expect(r.status).toBe(400);
      }
      expect(await prisma.payment.count({ where: { saleId: sale.id } })).toBe(0);
    });

    it.each([
      ['zero', { amount: 0 }],
      ['negative', { amount: -5 }],
      ['three decimals', { amount: 10.123 }],
      ['not a number', { amount: 'ten' }],
      ['above the money limit', { amount: 1e12 }],
      ['unknown method', { method: 'CRYPTO' }],
      ['lower-case garbage currency', { currency: 'birr' }],
      ['future paidAt', { paidAt: new Date(Date.now() + 86_400_000).toISOString() }],
      ['too-short transaction reference', { transactionReference: 'A' }],
    ])('rejects %s (400)', async (_n, body) => {
      const sale = await newSale();
      expect((await record(sale.id, body as any)).status).toBe(400);
    });

    it('rejects a payment on a sale that does not exist (404) or with a malformed id (400)', async () => {
      expect((await record(randomUUID())).status).toBe(404);
      expect((await call('POST', '/sales/not-a-uuid/payments', users.agentA, { amount: 1, method: 'CASH' })).status).toBe(400);
    });

    it('rejects a payment in another currency (no conversion) and accepts the sale currency stated explicitly', async () => {
      const sale = await newSale({ currency: 'ETB' });
      const bad = await record(sale.id, { currency: 'USD' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('CURRENCY_MISMATCH');
      const ok = await record(sale.id, { currency: 'etb' });
      expect(ok.status).toBe(201);
      expect(ok.body.payment.currency).toBe('ETB');
    });

    it('uses the currency of a non-ETB sale', async () => {
      const sale = await newSale({ currency: 'USD', amountDue: 500 });
      const r = await record(sale.id, { amount: 500 });
      expect(r.body.payment.currency).toBe('USD');
      expect((await record(sale.id, { amount: 1, currency: 'ETB' })).body.error.code).toBe('CURRENCY_MISMATCH');
    });

    it('refuses payments on a cancelled or refunded sale', async () => {
      for (const ticketStatus of ['CANCELLED', 'REFUNDED']) {
        const sale = await newSale({ ticketStatus, ...(ticketStatus === 'CANCELLED' ? { cancelledAt: new Date() } : {}) });
        const r = await record(sale.id);
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('SALE_NOT_PAYABLE');
      }
    });

    it('only the enabled payment methods are accepted (PAYMENT_ENABLED_METHODS)', async () => {
      const sale = await newSale();
      process.env.PAYMENT_ENABLED_METHODS = 'cash, bank_transfer';
      try {
        const r = await record(sale.id, { method: 'CARD' });
        expect(r.status).toBe(400);
        expect(r.body.error.code).toBe('PAYMENT_METHOD_DISABLED');
        expect((await record(sale.id, { method: 'BANK_TRANSFER' })).status).toBe(201);
      } finally {
        delete process.env.PAYMENT_ENABLED_METHODS;
      }
      expect((await record(sale.id, { method: 'CARD' })).status).toBe(201);
    });

    it('every payment method is accepted', async () => {
      const sale = await newSale({ amountDue: 100000 });
      for (const method of ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER']) {
        expect((await record(sale.id, { method })).status).toBe(201);
      }
    });
  });

  // ───────────────────────── full / partial / multiple ─────────────────────────

  describe('confirming, partial and multiple payments, outstanding balance', () => {
    it('full payment: confirm -> sale becomes PAID automatically, balance 0, confirmer recorded', async () => {
      const sale = await newSale();
      const rec = await record(sale.id, { amount: 10000, transactionReference: ref() });
      const c = await setStatus(rec.body.payment.id, 'CONFIRMED');
      expect(c.status).toBe(200);
      expect(c.body.payment).toMatchObject({ status: 'CONFIRMED' });
      expect(c.body.payment.confirmedBy.id).toBe(users.finance.id);
      expect(c.body.payment.confirmedAt).toBeTruthy();
      expect(c.body.payment.receivedBy.id).toBe(users.agentA.id); // recorder is not overwritten by the confirmer
      expect(c.body.balance).toMatchObject({ netPaid: '10000.00', outstanding: '0.00', pending: '0.00', paymentStatus: 'PAID' });

      const after = await saleRow(sale.id);
      expect(after.ticketStatus).toBe('PAID');
      expect(after.version).toBe(sale.version + 1);
      expect(await actions(sale.id)).toContain('STATUS_CHANGE');
      expect(await actions(rec.body.payment.id)).toEqual(['RECORD', 'CONFIRM']);
    });

    it('partial payments: balance after each confirmation, RESERVED -> PAYMENT_PENDING -> PAID', async () => {
      const sale = await newSale();
      await pay(sale.id, 3000);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '3000.00', outstanding: '7000.00', paymentStatus: 'PARTIALLY_PAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAYMENT_PENDING');

      await pay(sale.id, 2500.25);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '5500.25', outstanding: '4499.75', paymentStatus: 'PARTIALLY_PAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAYMENT_PENDING');

      await pay(sale.id, 4499.75);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '10000.00', outstanding: '0.00', paymentStatus: 'PAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAID');
    });

    it('exact decimal arithmetic: ten payments of 0.10 add up to exactly 1.00', async () => {
      const sale = await newSale({ amountDue: 1 });
      for (let i = 0; i < 10; i++) await pay(sale.id, 0.1);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '1.00', outstanding: '0.00', paymentStatus: 'PAID' });
    });

    it('payment history of a sale lists every row, oldest first, with the balance; filters narrow it', async () => {
      const sale = await newSale();
      const a = await pay(sale.id, 1000, { method: 'CASH' });
      const b = await record(sale.id, { amount: 2000, method: 'CARD' });
      const c = await record(sale.id, { amount: 500, method: 'CARD' });
      await setStatus(c.body.payment.id, 'FAILED', 'Card declined');
      const all = await call('GET', `/sales/${sale.id}/payments`, users.finance);
      expect(all.status).toBe(200);
      expect(all.body.data.map((p: any) => p.id)).toEqual([a, b.body.payment.id, c.body.payment.id]);
      expect(all.body.balance).toMatchObject({ netPaid: '1000.00', pending: '2000.00', outstanding: '9000.00', available: '7000.00' });
      expect(all.body.sale.id).toBe(sale.id);

      const cards = await call('GET', `/sales/${sale.id}/payments?method=CARD&status=FAILED`, users.finance);
      expect(cards.body.data.map((p: any) => p.id)).toEqual([c.body.payment.id]);
      expect(cards.body.balance.netPaid).toBe('1000.00'); // the balance is the sale's, not the filter's
    });
  });

  // ───────────────────────── overpayment ─────────────────────────

  describe('overpayment (SRS SAL-03: Unpaid, Partially Paid, Paid, Overpaid)', () => {
    it('TC-SAL-005: 10,000 then 21,000 then 500 on a sale of 31,000 goes Unpaid, Partially Paid, Paid, Overpaid', async () => {
      const sale = await newSale({ amountDue: 31000 });
      const seen = [await balanceOf(sale.id)];
      for (const amount of [10000, 21000, 500]) {
        await pay(sale.id, amount);
        seen.push(await balanceOf(sale.id));
      }
      expect(seen.map((b) => [b.paymentStatus, b.netPaid, b.outstanding])).toEqual([
        ['UNPAID', '0.00', '31000.00'],
        ['PARTIALLY_PAID', '10000.00', '21000.00'],
        ['PAID', '31000.00', '0.00'],
        ['OVERPAID', '31500.00', '0.00'],
      ]);
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAID'); // the booking itself is simply paid
    });

    it('one payment above the amount due is accepted, and confirming it makes the sale Paid with the status Overpaid', async () => {
      const sale = await newSale();
      const r = await record(sale.id, { amount: 10000.01 });
      expect(r.status).toBe(201);
      expect(r.body.balance).toMatchObject({ pending: '10000.01', outstanding: '10000.00', available: '0.00', paymentStatus: 'UNPAID' });
      expect((await setStatus(r.body.payment.id, 'CONFIRMED')).status).toBe(200);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '10000.01', outstanding: '0.00', paymentStatus: 'OVERPAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAID');
    });

    it('refunding the extra money brings the sale back to Paid', async () => {
      const sale = await newSale();
      await pay(sale.id, 10000);
      const extra = await pay(sale.id, 500);
      expect((await refund(extra, { amount: 500 })).status).toBe(201);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '10000.00', outstanding: '0.00', paymentStatus: 'PAID' });
    });

    it('a cancelled sale still accepts no money', async () => {
      const sale = await newSale();
      await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date(), cancellationReason: 'x' } });
      expect((await record(sale.id, { amount: 1 })).body.error.code).toBe('SALE_NOT_PAYABLE');
    });
  });

  // ───────────────────────── duplicate transactions ─────────────────────────

  describe('duplicate transaction references', () => {
    it('rejects the same reference twice, whatever its case or spacing, even on another sale', async () => {
      const a = await newSale();
      const b = await newSale();
      const txn = ref();
      expect((await record(a.id, { transactionReference: txn })).status).toBe(201);
      const dup = await record(a.id, { transactionReference: txn });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE_TRANSACTION_REFERENCE');
      expect((await record(a.id, { transactionReference: `  ${txn.toLowerCase()} ` })).status).toBe(409);
      expect((await record(b.id, { transactionReference: txn })).status).toBe(409);
      expect(await prisma.payment.count({ where: { saleId: { in: [a.id, b.id] } } })).toBe(1);
    });

    it('payments without a transaction reference never collide (cash)', async () => {
      const sale = await newSale();
      expect((await record(sale.id, { amount: 100 })).status).toBe(201);
      expect((await record(sale.id, { amount: 100 })).status).toBe(201);
    });

    it('a FAILED or CANCELLED attempt releases its reference so the customer can retry', async () => {
      const sale = await newSale();
      const txn = ref();
      const first = await record(sale.id, { transactionReference: txn, amount: 500 });
      await setStatus(first.body.payment.id, 'FAILED', 'Timeout at the bank');
      const retry = await record(sale.id, { transactionReference: txn, amount: 500 });
      expect(retry.status).toBe(201);
      await setStatus(retry.body.payment.id, 'CANCELLED', 'Entered twice');
      expect((await record(sale.id, { transactionReference: txn, amount: 500 })).status).toBe(201);
    });

    it('a refund cannot reuse the reference of a payment either', async () => {
      const sale = await newSale();
      const txn = ref();
      const id = await pay(sale.id, 1000, { transactionReference: txn });
      const r = await refund(id, { amount: 100, transactionReference: txn });
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('DUPLICATE_TRANSACTION_REFERENCE');
    });

    it('the database itself refuses a duplicate (partial unique index)', async () => {
      const sale = await newSale();
      const txn = ref();
      const mkRow = (status: string) =>
        prisma.payment.create({
          data: {
            paymentReference: `PAY-T-${randomUUID().slice(0, 12)}`,
            saleId: sale.id,
            amount: 10,
            method: 'CASH',
            status: status as any,
            paidAt: new Date(),
            referenceNo: txn,
            statusReason: status === 'FAILED' ? 'x' : null,
          },
        });
      await mkRow('PENDING');
      await expect(mkRow('PENDING')).rejects.toThrow();
      await expect(mkRow('FAILED')).resolves.toBeTruthy(); // a failed attempt does not hold the reference
    });
  });

  // ───────────────────────── status rules ─────────────────────────

  describe('status transitions', () => {
    it('FAILED needs a reason; the balance ignores a failed payment; the reason is kept', async () => {
      const sale = await newSale();
      const rec = await record(sale.id, { amount: 4000 });
      const id = rec.body.payment.id;
      const noReason = await setStatus(id, 'FAILED');
      expect(noReason.status).toBe(400);
      expect(noReason.body.error.code).toBe('REASON_REQUIRED');
      const failed = await setStatus(id, 'FAILED', 'Insufficient funds');
      expect(failed.status).toBe(200);
      expect(failed.body.payment).toMatchObject({ status: 'FAILED', reason: 'Insufficient funds', confirmedAt: null });
      expect(failed.body.balance).toMatchObject({ netPaid: '0.00', pending: '0.00', outstanding: '10000.00' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('RESERVED');
      expect(await actions(id)).toEqual(['RECORD', 'FAIL']);
    });

    it('CANCELLED needs a reason too', async () => {
      const sale = await newSale();
      const id = (await record(sale.id)).body.payment.id;
      expect((await setStatus(id, 'CANCELLED')).body.error.code).toBe('REASON_REQUIRED');
      expect((await setStatus(id, 'CANCELLED', 'Recorded against the wrong sale')).body.payment.status).toBe('CANCELLED');
    });

    it('FAILED, CANCELLED and REFUNDED are final; CONFIRMED can only be reversed by a refund', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const failed = (await record(sale.id)).body.payment.id;
      await setStatus(failed, 'FAILED', 'declined');
      for (const to of ['CONFIRMED', 'CANCELLED']) {
        const r = await setStatus(failed, to, 'again');
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('INVALID_PAYMENT_TRANSITION');
      }

      const confirmed = await pay(sale.id, 1000);
      for (const to of ['FAILED', 'CANCELLED', 'PENDING']) {
        const r = await setStatus(confirmed, to, 'oops');
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('INVALID_PAYMENT_TRANSITION');
      }
      const viaPatch = await setStatus(confirmed, 'REFUNDED', 'nope');
      expect(viaPatch.status).toBe(400);
      expect(viaPatch.body.error.code).toBe('USE_REFUND_ENDPOINT');

      await refund(confirmed, { amount: 1000 });
      expect((await setStatus(confirmed, 'CONFIRMED')).status).toBe(409); // REFUNDED is final
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: confirmed } })).status).toBe('REFUNDED');
    });

    it('repeating the current status is a harmless no-op: no second audit entry, sale untouched', async () => {
      const sale = await newSale();
      const rec = await record(sale.id, { amount: 10000 });
      const id = rec.body.payment.id;
      await setStatus(id, 'CONFIRMED');
      const version = (await saleRow(sale.id)).version;
      const again = await setStatus(id, 'CONFIRMED');
      expect(again.status).toBe(200);
      expect(await actions(id)).toEqual(['RECORD', 'CONFIRM']);
      expect((await saleRow(sale.id)).version).toBe(version);
    });

    it('rejects an unknown status (400) and a missing payment (404)', async () => {
      expect((await call('PATCH', `/payments/${randomUUID()}/status`, users.finance, { status: 'CONFIRMED' })).status).toBe(404);
      const sale = await newSale();
      const id = (await record(sale.id)).body.payment.id;
      expect((await call('PATCH', `/payments/${id}/status`, users.finance, { status: 'DONE' })).status).toBe(400);
      expect((await call('PATCH', `/payments/${id}/status`, users.finance, {})).status).toBe(400);
    });

    it('a payment cannot be confirmed on a sale that has since been cancelled', async () => {
      const sale = await newSale();
      const id = (await record(sale.id, { amount: 5000 })).body.payment.id;
      await prisma.sale.update({ where: { id: sale.id }, data: { ticketStatus: 'CANCELLED', cancelledAt: new Date() } });
      const r = await setStatus(id, 'CONFIRMED');
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('SALE_NOT_PAYABLE');
      expect((await setStatus(id, 'CANCELLED', 'Sale was cancelled')).status).toBe(200); // it can still be closed out
    });
  });

  // ───────────────────────── refunds ─────────────────────────

  describe('refunds', () => {
    it('a partial refund is a new negative CONFIRMED row; the original is preserved; the balance reflects it', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 10000, { transactionReference: ref() });
      const before = await prisma.payment.findUniqueOrThrow({ where: { id } });

      const r = await refund(id, { amount: 4000, reason: 'Passenger denied boarding', transactionReference: ref() });
      expect(r.status).toBe(201);
      expect(r.body.refund).toMatchObject({
        amount: '-4000.00',
        isRefund: true,
        refundOfId: id,
        status: 'CONFIRMED',
        reason: 'Passenger denied boarding',
        currency: 'ETB',
        method: 'CASH',
      });
      expect(r.body.refund.paymentReference).toMatch(/^PAY-\d{4}-\d{5}$/);
      expect(r.body.refund.receivedBy.id).toBe(users.finance.id);
      expect(r.body.refund.confirmedBy.id).toBe(users.finance.id);
      expect(r.body.payment.status).toBe('CONFIRMED'); // only partly refunded
      expect(r.body.balance).toMatchObject({ received: '10000.00', refunded: '4000.00', netPaid: '6000.00', outstanding: '4000.00' });

      // the original transaction is untouched
      const after = await prisma.payment.findUniqueOrThrow({ where: { id } });
      expect(after.amount.toString()).toBe(before.amount.toString());
      expect(after.referenceNo).toBe(before.referenceNo);
      expect(after.paidAt.getTime()).toBe(before.paidAt.getTime());
      expect(after.confirmedAt?.getTime()).toBe(before.confirmedAt?.getTime());
      // ticket status is a separate decision
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAID');
    });

    it('refunding the rest marks the original REFUNDED and nets the sale to zero without double counting', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 10000);
      await refund(id, { amount: 4000 });
      const last = await refund(id, { amount: 6000, reason: 'Remaining balance returned' });
      expect(last.status).toBe(201);
      expect(last.body.payment.status).toBe('REFUNDED');
      expect(last.body.balance).toMatchObject({ received: '10000.00', refunded: '10000.00', netPaid: '0.00', outstanding: '10000.00', paymentStatus: 'UNPAID' });

      const detail = await call('GET', `/payments/${id}`, users.finance);
      expect(detail.body.status).toBe('REFUNDED');
      expect(detail.body.refunds.map((x: any) => x.amount)).toEqual(['-4000.00', '-6000.00']);
      expect(detail.body.refundable).toBe('0.00');
      // history preserved: record, confirm, both refunds
      expect(detail.body.history.map((h: any) => h.action)).toEqual(['RECORD', 'CONFIRM', 'REFUND_RECORD', 'REFUND', 'REFUND_RECORD', 'REFUND']);
    });

    it('a refund can be recorded, then the money can be taken again (re-payment after refund)', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 10000);
      await refund(id, { amount: 10000 });
      expect((await record(sale.id, { amount: 10000 })).status).toBe(201); // outstanding is 10000 again
    });

    it('refunds need a reason, a positive amount, and no more than is left', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 1000);
      expect((await call('POST', `/payments/${id}/refund`, users.finance, { amount: 100 })).status).toBe(400);
      expect((await call('POST', `/payments/${id}/refund`, users.finance, { amount: 100, reason: ' ' })).status).toBe(400);
      expect((await refund(id, { amount: 0 })).status).toBe(400);
      expect((await refund(id, { amount: -5 })).status).toBe(400);
      expect((await refund(id, { amount: 1.234 })).status).toBe(400);
      const over = await refund(id, { amount: 1000.01 });
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe('REFUND_EXCEEDS_PAYMENT');
      expect(over.body.error.fields.refundable).toBe('1000.00');
      expect((await refund(id, { amount: 600 })).status).toBe(201);
      expect((await refund(id, { amount: 400.01 })).body.error.code).toBe('REFUND_EXCEEDS_PAYMENT');
      expect((await refund(id, { amount: 400 })).status).toBe(201);
    });

    it('only a CONFIRMED, non-refund payment can be refunded', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const pending = (await record(sale.id)).body.payment.id;
      const failed = (await record(sale.id)).body.payment.id;
      await setStatus(failed, 'FAILED', 'declined');
      for (const id of [pending, failed]) {
        const r = await refund(id, { amount: 10 });
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('PAYMENT_NOT_REFUNDABLE');
      }
      const confirmed = await pay(sale.id, 1000);
      const refundRow = (await refund(confirmed, { amount: 100 })).body.refund.id;
      expect((await refund(refundRow, { amount: 10 })).body.error.code).toBe('PAYMENT_NOT_REFUNDABLE');
      expect((await refund(randomUUID(), { amount: 10 })).status).toBe(404);
    });

    it('the refund can name a different method; the currency always follows the original', async () => {
      const sale = await newSale({ currency: 'USD', amountDue: 500 });
      const id = await pay(sale.id, 500, { method: 'CARD' });
      const r = await refund(id, { amount: 100, method: 'BANK_TRANSFER', channel: 'CBE' });
      expect(r.body.refund).toMatchObject({ method: 'BANK_TRANSFER', currency: 'USD', channel: 'CBE' });
    });

    it('the sale can be marked REFUNDED afterwards, but not on the strength of a pending or failed payment (SAL-04)', async () => {
      const sale = await newSale();
      const pendingOnly = await record(sale.id, { amount: 1000 });
      const v1 = (await saleRow(sale.id)).version;
      const no = await call('PATCH', `/sales/${sale.id}/status`, users.admin, { status: 'REFUNDED', version: v1 });
      expect(no.status).toBe(409); // RESERVED -> REFUNDED is not even a legal move
      await setStatus(pendingOnly.body.payment.id, 'FAILED', 'declined');

      const sale2 = await newSale();
      const id = await pay(sale2.id, 10000);
      const noRefundYet = await call('PATCH', `/sales/${sale2.id}/status`, users.admin, { status: 'REFUNDED', version: (await saleRow(sale2.id)).version });
      expect(noRefundYet.body.error.code).toBe('REFUND_ENTRY_REQUIRED');
      await refund(id, { amount: 10000 });
      const ok = await call('PATCH', `/sales/${sale2.id}/status`, users.admin, { status: 'REFUNDED', version: (await saleRow(sale2.id)).version });
      expect(ok.status).toBe(200);
      expect(ok.body.ticketStatus).toBe('REFUNDED');
    });

    it('failed / cancelled attempts do not lock the sale price; real payments do', async () => {
      const sale = await newSale();
      const p = await record(sale.id, { amount: 100 });
      const locked = await call('PATCH', `/sales/${sale.id}`, users.admin, { subtotal: 12000, version: (await saleRow(sale.id)).version });
      expect(locked.body.error.code).toBe('SALE_HAS_PAYMENTS');
      await setStatus(p.body.payment.id, 'CANCELLED', 'mistake');
      const unlocked = await call('PATCH', `/sales/${sale.id}`, users.admin, { subtotal: 12000, version: (await saleRow(sale.id)).version });
      expect(unlocked.status).toBe(200);
    });
  });

  // ───────────────────────── ledger integrity (database) ─────────────────────────

  describe('append-only ledger (database trigger)', () => {
    it('refuses to change the money, references or ownership of any payment row, and to delete one', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 1000, { transactionReference: ref() });
      for (const set of [
        `amount = 1`,
        `currency = 'USD'`,
        `method = 'CARD'`,
        `reference_no = 'HACK'`,
        `paid_at = now() - interval '1 day'`,
        `payment_reference = 'PAY-2000-00001'`,
        `received_by = NULL`,
        `note = 'edited'`,
        `confirmed_at = now()`,
        `confirmed_by = NULL`,
      ]) {
        const err = await sqlError(`UPDATE payments SET ${set} WHERE id = '${id}'`);
        expect(err).toMatch(/immutable|cannot change/i);
      }
      expect(await sqlError(`DELETE FROM payments WHERE id = '${id}'`)).toMatch(/cannot be deleted/);
      const row = await prisma.payment.findUniqueOrThrow({ where: { id } });
      expect(row.amount.toString()).toBe('1000');
    });

    it('refuses illegal status moves even when written straight to the database', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const confirmed = await pay(sale.id, 100);
      const pending = (await record(sale.id)).body.payment.id;
      const failed = (await record(sale.id)).body.payment.id;
      await setStatus(failed, 'FAILED', 'declined');
      expect(await sqlError(`UPDATE payments SET status = 'PENDING', confirmed_at = NULL WHERE id = '${confirmed}'`)).toMatch(/Invalid payment status change|cannot change/);
      expect(await sqlError(`UPDATE payments SET status = 'CANCELLED', status_reason = 'x', confirmed_at = NULL WHERE id = '${confirmed}'`)).toMatch(/Invalid payment status change|cannot change/);
      expect(await sqlError(`UPDATE payments SET status = 'CONFIRMED', status_reason = NULL, confirmed_at = now() WHERE id = '${failed}'`)).toMatch(/Invalid payment status change|cannot change/);
      expect(await sqlError(`UPDATE payments SET status = 'REFUNDED', confirmed_at = now() WHERE id = '${pending}'`)).toMatch(/Invalid payment status change|cannot change/);
    });

    it('a refund row is always CONFIRMED, linked to its original and explained', async () => {
      const sale = await newSale();
      const orig = await pay(sale.id, 1000);
      const base = `INSERT INTO payments (id, payment_reference, sale_id, amount, currency, method, status, paid_at, confirmed_at, is_refund, refund_of_id, status_reason, updated_at) VALUES (gen_random_uuid(), 'PAY-T-' || substr(gen_random_uuid()::text,1,12), '${sale.id}', -10, 'ETB', 'CASH'`;
      expect(await sqlError(`${base}, 'PENDING', now(), NULL, true, '${orig}', 'r', now())`)).toMatch(/chk_payments_refund_state|chk_payments_confirmed/);
      expect(await sqlError(`${base}, 'CONFIRMED', now(), now(), true, NULL, 'r', now())`)).toMatch(/chk_payments_refund_link/);
      expect(await sqlError(`${base}, 'CONFIRMED', now(), now(), true, '${orig}', NULL, now())`)).toMatch(/chk_payments_refund_state/);
    });
  });

  // ───────────────────────── audit ─────────────────────────

  describe('audit trail', () => {
    it('records who recorded, who confirmed and who refunded, with previous / new status, reasons, references and timestamps', async () => {
      const sale = await newSale();
      const txn = ref();
      const rec = await record(sale.id, { amount: 10000, transactionReference: txn }, users.agentA);
      const id = rec.body.payment.id;
      await setStatus(id, 'CONFIRMED', undefined, users.finance);
      const rf = await refund(id, { amount: 2500, reason: 'Fare difference', transactionReference: ref() }, users.finance2);

      const detail = await call('GET', `/payments/${id}`, users.admin);
      const h = detail.body.history as any[];
      const byAction = (a: string) => h.find((x) => x.action === a);

      expect(byAction('RECORD').user.id).toBe(users.agentA.id);
      expect(byAction('RECORD').after).toMatchObject({ status: 'PENDING', amount: '10000.00', transactionReference: txn, saleId: sale.id });
      expect(byAction('CONFIRM').user.id).toBe(users.finance.id);
      expect(byAction('CONFIRM').before.status).toBe('PENDING');
      expect(byAction('CONFIRM').after.status).toBe('CONFIRMED');
      expect(byAction('REFUND').user.id).toBe(users.finance2.id);
      expect(byAction('REFUND').before.status).toBe('CONFIRMED');
      expect(byAction('REFUND').after).toMatchObject({ refundReference: rf.body.refund.paymentReference, refundAmount: '2500.00', reason: 'Fare difference' });
      expect(h.every((x) => !!x.at)).toBe(true);

      // and on the rows themselves
      expect(detail.body.receivedBy.id).toBe(users.agentA.id);
      expect(detail.body.confirmedBy.id).toBe(users.finance.id);
      expect(detail.body.refunds[0].receivedBy.id).toBe(users.finance2.id);
    });

    it('a failure reason is kept in the audit trail and the row', async () => {
      const sale = await newSale();
      const id = (await record(sale.id)).body.payment.id;
      await setStatus(id, 'FAILED', 'Receipt did not match the statement');
      const detail = await call('GET', `/payments/${id}`, users.admin);
      expect(detail.body.history.find((x: any) => x.action === 'FAIL').after.reason).toBe('Receipt did not match the statement');
      expect(detail.body.reason).toBe('Receipt did not match the statement');
    });

    it('nothing is audited when a request is rejected', async () => {
      const sale = await newSale();
      await record(sale.id, { amount: 1, currency: 'USD' }); // the sale is in ETB
      await record(sale.id, { amount: -1 });
      expect(await prisma.auditLog.count({ where: { entityType: 'payments', userId: users.agentA.id, after: { contains: sale.id } } })).toBe(0);
    });
  });

  // ───────────────────────── permissions ─────────────────────────

  describe('permissions (SRS Table 3.8a: Payments and refunds)', () => {
    it('unauthenticated requests are refused', async () => {
      const sale = await newSale();
      const id = (await record(sale.id)).body.payment.id;
      expect((await call('POST', `/sales/${sale.id}/payments`, null, { amount: 1, method: 'CASH' })).status).toBe(403);
      expect((await call('GET', `/sales/${sale.id}/payments`, null)).status).toBe(403);
      expect((await call('GET', `/payments`, null)).status).toBe(403);
      expect((await call('GET', `/payments/${id}`, null)).status).toBe(403);
      expect((await call('PATCH', `/payments/${id}/status`, null, { status: 'CONFIRMED' })).status).toBe(403);
      expect((await call('POST', `/payments/${id}/refund`, null, { amount: 1, reason: 'abc' })).status).toBe(403);
    });

    it('record = CREATE: Admin, Finance and Sales Agent may; Manager and Support may not', async () => {
      const sale = await newSale({ amountDue: 100000 });
      for (const who of [users.admin, users.finance, users.agentA]) expect((await record(sale.id, { amount: 10 }, who)).status).toBe(201);
      for (const who of [users.manager, users.support]) {
        const r = await record(sale.id, { amount: 10 }, who);
        expect(r.status).toBe(403);
      }
    });

    it('confirm / fail / cancel = UPDATE: only Admin and Finance', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(async () => (await record(sale.id, { amount: 10 })).body.payment.id as string));
      for (const who of [users.agentA, users.manager, users.support]) {
        expect((await setStatus(ids[0], 'CONFIRMED', undefined, who)).status).toBe(403);
        expect((await setStatus(ids[0], 'FAILED', 'x', who)).status).toBe(403);
      }
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: ids[0] } })).status).toBe('PENDING');
      expect((await setStatus(ids[1], 'CONFIRMED', undefined, users.admin)).status).toBe(200);
      expect((await setStatus(ids[2], 'CONFIRMED', undefined, users.finance)).status).toBe(200);
    });

    it('refund = UPDATE: only Admin and Finance; the sales agent who sold it cannot refund', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const id = await pay(sale.id, 1000);
      for (const who of [users.agentA, users.manager, users.support]) {
        expect((await refund(id, { amount: 10 }, who)).status).toBe(403);
      }
      expect(await prisma.payment.count({ where: { refundOfId: id } })).toBe(0);
      expect((await refund(id, { amount: 10 }, users.admin)).status).toBe(201);
      expect((await refund(id, { amount: 10 }, users.finance)).status).toBe(201);
    });

    it('read = READ: every role may; a sales agent sees only the payments of their own sales (404 otherwise)', async () => {
      const sale = await newSale(); // agentA's
      const id = await pay(sale.id, 1000);
      for (const who of [users.admin, users.manager, users.agentA, users.support, users.finance]) {
        expect((await call('GET', `/sales/${sale.id}/payments`, who)).status).toBe(200);
        expect((await call('GET', `/payments/${id}`, who)).status).toBe(200);
      }
      expect((await call('GET', `/sales/${sale.id}/payments`, users.agentB)).status).toBe(404);
      expect((await call('GET', `/payments/${id}`, users.agentB)).status).toBe(404);
      expect((await record(sale.id, { amount: 10 }, users.agentB)).status).toBe(404);

      const listB = await call('GET', `/payments?saleId=${sale.id}`, users.agentB);
      expect(listB.status).toBe(200);
      expect(listB.body.total).toBe(0);
      const listA = await call('GET', `/payments?saleId=${sale.id}`, users.agentA);
      expect(listA.body.total).toBe(1);
      const listM = await call('GET', `/payments?saleId=${sale.id}`, users.manager);
      expect(listM.body.total).toBe(1);
    });

    it('a sale reassigned to another agent moves the payments with it', async () => {
      const sale = await newSale({ salesAgentId: users.agentB.id });
      await record(sale.id, { amount: 10 }, users.agentB);
      expect((await call('GET', `/sales/${sale.id}/payments`, users.agentA)).status).toBe(404);
    });
  });

  // ───────────────────────── retrieve / filter ─────────────────────────

  describe('retrieve and filter payments', () => {
    let saleA: { id: string; reference: string };
    let saleB: { id: string; reference: string };
    const t1 = `FILTER-${TAG}-1`.toUpperCase();

    beforeAll(async () => {
      saleA = await newSale({ amountDue: 100000 });
      saleB = await newSale({ amountDue: 100000, currency: 'USD' });
      await pay(saleA.id, 1000, { method: 'CASH' });
      await pay(saleA.id, 2000, { method: 'CARD', transactionReference: t1 });
      const failed = await record(saleA.id, { amount: 300, method: 'BANK_TRANSFER' });
      await setStatus(failed.body.payment.id, 'FAILED', 'declined');
      await record(saleA.id, { amount: 400, method: 'MOBILE_MONEY' });
      const usd = await pay(saleB.id, 50, { method: 'CARD' });
      await refund(usd, { amount: 20 });
    });

    const list = (qs: string, who = users.admin) => call('GET', `/payments?${qs}`, who);

    it('GET /payments/:id returns the payment with its sale balance', async () => {
      const first = (await list(`saleId=${saleA.id}&sort=amount:asc`)).body.data[0];
      const r = await call('GET', `/payments/${first.id}`, users.finance);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ id: first.id, saleReference: saleA.reference, refunds: [] });
      expect(r.body.balance.currency).toBe('ETB');
      expect((await call('GET', `/payments/${randomUUID()}`, users.finance)).status).toBe(404);
      expect((await call('GET', `/payments/abc`, users.finance)).status).toBe(400);
    });

    it('filters by sale, status, method, refund flag, transaction reference and amount', async () => {
      expect((await list(`saleId=${saleA.id}`)).body.total).toBe(4);
      expect((await list(`saleId=${saleA.id}&status=CONFIRMED`)).body.total).toBe(2);
      expect((await list(`saleId=${saleA.id}&status=FAILED`)).body.total).toBe(1);
      expect((await list(`saleId=${saleA.id}&status=PENDING`)).body.total).toBe(1);
      expect((await list(`saleId=${saleA.id}&method=CARD`)).body.total).toBe(1);
      expect((await list(`saleId=${saleA.id}&transactionReference=${t1.toLowerCase()}`)).body.total).toBe(1);
      expect((await list(`saleId=${saleA.id}&minAmount=500&maxAmount=2000`)).body.total).toBe(2);
      expect((await list(`saleId=${saleB.id}&isRefund=true`)).body.data.map((p: any) => p.amount)).toEqual(['-20.00']);
      expect((await list(`saleId=${saleB.id}&isRefund=false`)).body.total).toBe(1);
      expect((await list(`saleId=${saleB.id}&currency=ETB`)).body.total).toBe(0);
      expect((await list(`saleId=${saleB.id}&currency=usd`)).body.total).toBe(2);
    });

    it('filters by customer, recorder and date (East Africa days); searches references', async () => {
      expect((await list(`customerId=${customerId}&saleId=${saleA.id}`)).body.total).toBe(4);
      expect((await list(`saleId=${saleA.id}&receivedBy=${users.agentA.id}`)).body.total).toBe(4);
      expect((await list(`saleId=${saleA.id}&receivedBy=${users.finance.id}`)).body.total).toBe(0);
      expect((await list(`saleId=${saleA.id}&receivedBy=me`, users.agentA)).body.total).toBe(4);
      expect((await list(`saleId=${saleA.id}&paidFrom=${day(-1)}&paidTo=${day(1)}`)).body.total).toBe(4);
      expect((await list(`saleId=${saleA.id}&paidFrom=${day(2)}`)).body.total).toBe(0);
      expect((await list(`saleId=${saleA.id}&paidTo=${day(-2)}`)).body.total).toBe(0);
      expect((await list(`q=${saleA.reference.toLowerCase()}`)).body.total).toBe(4);
      expect((await list(`q=${t1.slice(0, 12)}`)).body.total).toBeGreaterThanOrEqual(1);
      const one = (await list(`saleId=${saleA.id}&status=CONFIRMED&method=CASH`)).body.data[0];
      expect((await list(`q=${one.paymentReference}`)).body.data.map((p: any) => p.id)).toEqual([one.id]);
    });

    it('paginates and sorts, and reports the net of confirmed money per currency (refunds subtracted)', async () => {
      const p1 = await list(`saleId=${saleA.id}&pageSize=3&page=1&sort=amount:asc`);
      expect(p1.body).toMatchObject({ total: 4, page: 1, pageSize: 3 });
      expect(p1.body.data.map((p: any) => p.amount)).toEqual(['300.00', '400.00', '1000.00']);
      const p2 = await list(`saleId=${saleA.id}&pageSize=3&page=2&sort=amount:asc`);
      expect(p2.body.data.map((p: any) => p.amount)).toEqual(['2000.00']);
      expect(p1.body.netByCurrency).toEqual([{ currency: 'ETB', net: '3000.00' }]); // pending / failed excluded
      const usd = await list(`saleId=${saleB.id}`);
      expect(usd.body.netByCurrency).toEqual([{ currency: 'USD', net: '30.00' }]);
    });

    it('rejects bad query values (400)', async () => {
      for (const qs of ['sort=bogus', 'status=DONE', 'method=CRYPTO', 'pageSize=1000', 'page=0', 'saleId=x', 'paidFrom=2026-13-45', 'isRefund=maybe', 'receivedBy=nobody']) {
        expect((await list(qs)).status).toBe(400);
      }
    });
  });

  // ───────────────────────── concurrency ─────────────────────────

  describe('concurrent payment operations', () => {
    it('parallel payments that together exceed the amount due are all kept, and once confirmed the sum is exact', async () => {
      const sale = await newSale({ amountDue: 10000 });
      const rs = await Promise.all(Array.from({ length: 6 }, () => record(sale.id, { amount: 6000 })));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect((await balanceOf(sale.id)).pending).toBe('36000.00');
      const done = await Promise.all(rs.map((r) => setStatus(r.body.payment.id, 'CONFIRMED')));
      expect(done.every((r) => r.status === 200)).toBe(true);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '36000.00', outstanding: '0.00', paymentStatus: 'OVERPAID' });
      expect((await saleRow(sale.id)).ticketStatus).toBe('PAID');
    });

    it('parallel payments that fit together are all accepted and sum exactly', async () => {
      const sale = await newSale({ amountDue: 10000 });
      const rs = await Promise.all(Array.from({ length: 10 }, () => record(sale.id, { amount: 1000 })));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect((await balanceOf(sale.id)).pending).toBe('10000.00');
    });

    it('parallel payments with the same transaction reference: one wins, the rest get 409', async () => {
      const sale = await newSale({ amountDue: 100000 });
      const txn = ref();
      const rs = await Promise.all(Array.from({ length: 8 }, () => record(sale.id, { amount: 100, transactionReference: txn })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409 && r.body.error.code === 'DUPLICATE_TRANSACTION_REFERENCE')).toHaveLength(7);
      expect(await prisma.payment.count({ where: { referenceNo: txn } })).toBe(1);
    });

    it('parallel duplicate across two sales: still exactly one row', async () => {
      const a = await newSale();
      const b = await newSale();
      const txn = ref();
      const rs = await Promise.all([a, b, a, b].map((s) => record(s.id, { amount: 100, transactionReference: txn })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    });

    it('confirming the same payment many times at once confirms it once: one audit entry, one sale update', async () => {
      const sale = await newSale();
      const id = (await record(sale.id, { amount: 10000 })).body.payment.id;
      const rs = await Promise.all(Array.from({ length: 6 }, () => setStatus(id, 'CONFIRMED')));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect((await actions(id)).filter((a) => a === 'CONFIRM')).toHaveLength(1);
      expect((await saleRow(sale.id)).version).toBe(sale.version + 1);
      expect((await balanceOf(sale.id)).netPaid).toBe('10000.00');
    });

    it('confirm racing with fail on one payment: exactly one outcome', async () => {
      const sale = await newSale();
      const id = (await record(sale.id, { amount: 1000 })).body.payment.id;
      const rs = await Promise.all([setStatus(id, 'CONFIRMED'), setStatus(id, 'FAILED', 'declined'), setStatus(id, 'CANCELLED', 'dup')]);
      expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
      const final = (await prisma.payment.findUniqueOrThrow({ where: { id } })).status;
      expect(final).toBe(rs.find((r) => r.status === 200)!.body.payment.status);
    });

    it('confirming several payments of one sale at once: sale goes PAID exactly once and the total is exact', async () => {
      const sale = await newSale({ amountDue: 10000 });
      const ids = await Promise.all(Array.from({ length: 5 }, async () => (await record(sale.id, { amount: 2000 })).body.payment.id as string));
      const rs = await Promise.all(ids.map((id) => setStatus(id, 'CONFIRMED')));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '10000.00', outstanding: '0.00', paymentStatus: 'PAID' });
      const after = await saleRow(sale.id);
      expect(after.ticketStatus).toBe('PAID');
      const sale_changes = await prisma.auditLog.count({ where: { entityId: sale.id, action: 'STATUS_CHANGE', entityType: 'sales' } });
      expect(sale_changes).toBe(2); // RESERVED -> PAYMENT_PENDING, then -> PAID
    });

    it('parallel refunds beyond the payment: the total refunded never exceeds what was paid', async () => {
      const sale = await newSale();
      const id = await pay(sale.id, 10000);
      const rs = await Promise.all(Array.from({ length: 5 }, () => refund(id, { amount: 6000 })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409).every((r) => r.body.error.code === 'REFUND_EXCEEDS_PAYMENT')).toBe(true);
      expect((await balanceOf(sale.id)).netPaid).toBe('4000.00');

      const rs2 = await Promise.all(Array.from({ length: 8 }, () => refund(id, { amount: 500 })));
      expect(rs2.filter((r) => r.status === 201)).toHaveLength(8); // 4000 / 500
      expect((await balanceOf(sale.id)).netPaid).toBe('0.00');
      expect((await prisma.payment.findUniqueOrThrow({ where: { id } })).status).toBe('REFUNDED');
      const extra = await refund(id, { amount: 0.01 });
      expect(extra.status).toBe(409);
      expect(extra.body.error.code).toBe('PAYMENT_NOT_REFUNDABLE');
    });

    it('a refund racing with new payments: all succeed and the balance is exact', async () => {
      const sale = await newSale({ amountDue: 10000 });
      const id = await pay(sale.id, 10000);
      const rs = await Promise.all([refund(id, { amount: 10000 }), record(sale.id, { amount: 10000 }), record(sale.id, { amount: 10000 })]);
      expect(rs.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(await balanceOf(sale.id)).toMatchObject({ netPaid: '0.00', pending: '20000.00', outstanding: '10000.00' });
    });

    it('mixed load on one sale ends in a consistent ledger (no 5xx, balance equals the sum of confirmed rows)', async () => {
      const sale = await newSale({ amountDue: 20000 });
      const seeded = await pay(sale.id, 5000);
      const results = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) => record(sale.id, { amount: 3000, transactionReference: i % 2 ? ref() : undefined })),
        refund(seeded, { amount: 1000 }),
        refund(seeded, { amount: 1000 }),
        call('GET', `/sales/${sale.id}/payments`, users.admin),
      ]);
      expect(results.filter((r) => r.status >= 500)).toHaveLength(0);
      const created = results.filter((r) => r.status === 201 && r.body.payment && !r.body.refund).map((r) => r.body.payment.id as string);
      await Promise.all(created.map((id) => setStatus(id, 'CONFIRMED')));

      const rows = await prisma.payment.findMany({ where: { saleId: sale.id } });
      const counted = rows
        .filter((p) => (p.isRefund ? p.status === 'CONFIRMED' : ['CONFIRMED', 'REFUNDED'].includes(p.status)))
        .reduce((s, p) => s + Number(p.amount), 0);
      const b = await balanceOf(sale.id);
      expect(Number(b.netPaid)).toBe(counted);
      expect(counted).toBe(21000); // 5,000 - 2 x 1,000 refunded + 6 x 3,000
      expect(b).toMatchObject({ outstanding: '0.00', paymentStatus: 'OVERPAID' });
    });
  });
});
