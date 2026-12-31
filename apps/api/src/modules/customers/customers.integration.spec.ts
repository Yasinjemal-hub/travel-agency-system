import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { CustomersModule } from './customers.module';
import { PrismaService } from '../../prisma/prisma.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { testCrypto } from '../../common/crypto/testing/test-crypto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';

/**
 * HTTP-level tests: real controller, DTO validation pipe, permission guard,
 * exception filter and audit interceptor. Only auth (JWT) and the database
 * are replaced: the role comes from the `x-test-role` header and Prisma is an
 * in-memory fake that honours the unique phone constraint.
 */
const USER_ID = '11111111-1111-4111-8111-111111111111';

function createFakePrisma() {
  const customers = new Map<string, any>();
  const audits: any[] = [];
  let seq = 0;

  const fake: any = {
    customers,
    audits,
    customer: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.id) return customers.get(where.id) ?? null;
        return [...customers.values()].find((c) => c.phone === where.phone) ?? null;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        [...customers.values()].find((c) => c.phone === where.phone && c.id !== where.NOT?.id) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const id = data.id ?? `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`; // the service now chooses the id (the passport ciphertext is bound to it)
        const row = {
          id, createdAt: new Date(), updatedAt: new Date(), isActive: true,
          telegramChats: [], inquiries: [], sales: [], supportCases: [], notifications: [], ...data,
        };
        customers.set(id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = { ...customers.get(where.id), ...data };
        customers.set(where.id, row);
        return row;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const row = customers.get(where.id);
        customers.delete(where.id);
        return row;
      }),
      // findAll hydrates the ids chosen by the raw SQL page query.
      findMany: jest.fn(async ({ where }: any) =>
        (where.id.in as string[]).map((id) => ({
          ...customers.get(id),
          telegramChats: [{ chatId: BigInt(123), username: 'u', status: 'active' }],
          _count: { inquiries: 0, sales: 0, supportCases: 0 },
        })),
      ),
      count: jest.fn(async () => customers.size),
    },
    // First call of findAll = id page (values end with [limit, offset]); second = total.
    $queryRaw: jest.fn(async (q: any) => {
      if (/count\(\*\)/.test(q.sql)) return [{ total: customers.size }];
      const [limit, offset] = q.values.slice(-2);
      return [...customers.keys()].slice(offset, offset + limit).map((id) => ({ id }));
    }),
    sale: { groupBy: jest.fn(async () => []), count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
    inquiry: { groupBy: jest.fn(async () => []), findMany: jest.fn(async () => []), deleteMany: jest.fn() },
    supportCase: { groupBy: jest.fn(async () => []), findMany: jest.fn(async () => []), deleteMany: jest.fn() },
    notification: { findMany: jest.fn(async () => []), deleteMany: jest.fn() },
    incomingMessage: { findMany: jest.fn(async () => []), deleteMany: jest.fn() },
    auditLog: {
      findMany: jest.fn(async () => [
        { id: 'a1', action: 'DEACTIVATE', before: '{"isActive":true,"phone":"+251911111111"}', after: '{"isActive":false,"phone":"+251911111111"}', createdAt: new Date(), user: { name: 'Tester' } },
      ]),
      create: jest.fn(async ({ data }: any) => void audits.push(data)),
    },
    telegramContact: { deleteMany: jest.fn() },
    telegramRequest: { deleteMany: jest.fn() },
    telegramChat: { findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 1 })), create: jest.fn(async () => ({})) },
    domainEvent: { createMany: jest.fn(async () => ({ count: 1 })) }, // creating a customer records customer.created
  };
  fake.$transaction = jest.fn(async (cb: any) => cb(fake));
  return fake;
}

class FakeJwtGuard {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const role = req.headers['x-test-role'];
    if (!role) return false; // -> 403 from Nest when a guard returns false
    req.user = { id: USER_ID, role };
    return true;
  }
}

describe('Customers API (integration)', () => {
  let app: INestApplication;
  let prisma: ReturnType<typeof createFakePrisma>;
  let base: string;

  beforeAll(async () => {
    prisma = createFakePrisma();
    const mod = await Test.createTestingModule({
      imports: [PrismaModule, CustomersModule],
      providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PassportCryptoService)
      .useValue(testCrypto())
      .overrideGuard(JwtAuthGuard)
      .useClass(FakeJwtGuard)
      .compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.customers.clear();
    prisma.audits.length = 0;
  });

  const call = async (method: string, path: string, role: string | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(role ? { 'x-test-role': role } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const create = (phone = '0911223344', role = 'SALES_AGENT') =>
    call('POST', '/customers', role, { fullName: 'Abebe Bikila', phone });

  describe('POST /customers', () => {
    it('201: creates, normalizes phone to E.164, writes exactly one audit entry', async () => {
      const res = await create('0911 22 33 44');
      expect(res.status).toBe(201);
      expect(res.body.phone).toBe('+251911223344');
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.audits).toHaveLength(1); // service entry only; interceptor skipped
      expect(prisma.audits[0]).toMatchObject({ action: 'CREATE', entityType: 'customers', userId: USER_ID });
    });

    it('409: duplicate (even in another format) returns existing customer info', async () => {
      const first = await create('0911223344');
      const dup = await create('+251 911 223 344');

      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE_PHONE');
      expect(dup.body.error.fields.existingCustomerId).toBe(first.body.id);
      expect(dup.body.error.fields.existingCustomer).toEqual({ id: first.body.id, fullName: 'Abebe Bikila', phone: '+251911223344' });
      expect(prisma.customers.size).toBe(1);
      expect(prisma.audits).toHaveLength(1); // no audit for the rejected attempt
    });

    it('400: validation errors use the consistent error shape', async () => {
      const res = await call('POST', '/customers', 'ADMIN', { phone: 'abc', email: 'bad' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.fields.validationErrors.length).toBeGreaterThan(0);
    });

    it('400: rejects unknown properties', async () => {
      const res = await call('POST', '/customers', 'ADMIN', { fullName: 'A', phone: '0911223344', isAdmin: true });
      expect(res.status).toBe(400);
    });

    it('403: unauthenticated request is rejected', async () => {
      expect((await create('0911223344', null as any)).status).toBe(403);
    });

    it('403: FINANCE_OFFICER (read-only on customers) is rejected', async () => {
      const res = await create('0911223344', 'FINANCE_OFFICER');
      expect([403]).toContain(res.status);
      expect(prisma.customers.size).toBe(0);
    });
  });

  describe('GET /customers', () => {
    it('200: paginates, accepts filters + pagination together, serializes BigInt', async () => {
      await create('0911000001');
      await create('0911000002');
      await create('0911000003');

      const res = await call('GET', '/customers?page=2&pageSize=2&hasTelegram=true&q=abe', 'SALES_AGENT');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].telegramChats[0].chatId).toBe('123');
    });

    it('400: invalid pageSize', async () => {
      expect((await call('GET', '/customers?pageSize=1000', 'ADMIN')).status).toBe(400);
    });

    it('does not write an audit entry for reads', async () => {
      await call('GET', '/customers', 'ADMIN');
      expect(prisma.audits).toHaveLength(0);
    });
  });

  describe('GET /customers/:id', () => {
    it('400: non-UUID id', async () => {
      expect((await call('GET', '/customers/not-a-uuid', 'ADMIN')).status).toBe(400);
    });

    it('404: unknown id', async () => {
      const res = await call('GET', '/customers/00000000-0000-4000-8000-0000000000ff', 'ADMIN');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('PATCH /customers/:id', () => {
    it('200: updates and audits before/after', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;

      const res = await call('PATCH', `/customers/${c.id}`, 'MANAGER', { fullName: 'Renamed', phone: '0922334455' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ fullName: 'Renamed', phone: '+251922334455' });
      expect(prisma.audits).toHaveLength(1);
      expect(JSON.parse(prisma.audits[0].before).fullName).toBe('Abebe Bikila');
      expect(JSON.parse(prisma.audits[0].after).fullName).toBe('Renamed');
    });

    it('409: changing phone to one owned by another customer returns that customer', async () => {
      const a = await create('0911000001');
      const b = await create('0911000002');
      const res = await call('PATCH', `/customers/${b.body.id}`, 'ADMIN', { phone: '0911000001' });
      expect(res.status).toBe(409);
      expect(res.body.error.fields.existingCustomerId).toBe(a.body.id);
    });

    it('200: patching own phone to the same value is not a conflict', async () => {
      const { body: c } = await create('0911000001');
      const res = await call('PATCH', `/customers/${c.id}`, 'ADMIN', { phone: '0911000001' });
      expect(res.status).toBe(200);
    });

    it('404: unknown id', async () => {
      const res = await call('PATCH', '/customers/00000000-0000-4000-8000-0000000000ff', 'ADMIN', { fullName: 'X' });
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /customers/:id', () => {
    it('403: MANAGER lacks DELETE permission and nothing changes', async () => {
      const { body: c } = await create();
      const res = await call('DELETE', `/customers/${c.id}`, 'MANAGER');
      expect(res.status).toBe(403);
      expect(prisma.customers.get(c.id).isActive).toBe(true);
    });

    it('200: ADMIN hard-deletes a customer without sales and audits it', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      const res = await call('DELETE', `/customers/${c.id}`, 'ADMIN');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: 'Customer deleted', id: c.id });
      expect(prisma.customers.has(c.id)).toBe(false);
      expect(prisma.audits.map((a: any) => a.action)).toEqual(['DELETE']);
    });

    it('409: a customer with sales cannot be deleted, even by an ADMIN, and stays intact', async () => {
      const { body: c } = await create();
      prisma.sale.count.mockResolvedValueOnce(3);
      prisma.audits.length = 0;
      const res = await call('DELETE', `/customers/${c.id}`, 'ADMIN');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CUSTOMER_HAS_SALES');
      expect(prisma.customers.has(c.id)).toBe(true);
      expect(prisma.customers.get(c.id).isActive).toBe(true);
      expect(prisma.audits).toHaveLength(0);
    });
  });

  describe('PATCH isActive (deactivate / reactivate)', () => {
    it.each(['SALES_AGENT', 'MANAGER', 'SUPPORT_AGENT'])('200: %s can deactivate and reactivate; each is audited', async (role) => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      expect((await call('PATCH', `/customers/${c.id}`, role, { isActive: false })).body.isActive).toBe(false);
      expect((await call('PATCH', `/customers/${c.id}`, role, { isActive: true })).body.isActive).toBe(true);
      expect(prisma.audits.map((a: any) => a.action)).toEqual(['DEACTIVATE', 'REACTIVATE']);
    });

    it('403: FINANCE_OFFICER (read-only) cannot deactivate', async () => {
      const { body: c } = await create();
      const res = await call('PATCH', `/customers/${c.id}`, 'FINANCE_OFFICER', { isActive: false });
      expect(res.status).toBe(403);
      expect(prisma.customers.get(c.id).isActive).not.toBe(false);
    });
  });

  // ───────────────────────── Task 1: status, history, createdBy, validation ─────────────────────────
  describe('PATCH /customers/:id/status', () => {
    it('200: deactivates then reactivates, each audited with its own action', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      const off = await call('PATCH', `/customers/${c.id}/status`, 'SALES_AGENT', { isActive: false });
      expect(off.status).toBe(200);
      expect(off.body.isActive).toBe(false);
      const on = await call('PATCH', `/customers/${c.id}/status`, 'SALES_AGENT', { isActive: true });
      expect(on.body.isActive).toBe(true);
      expect(prisma.audits.map((a: any) => a.action)).toEqual(['DEACTIVATE', 'REACTIVATE']);
      expect(prisma.audits.every((a: any) => a.userId === USER_ID)).toBe(true);
    });

    it('200: asking for the status the customer already has changes nothing and writes no audit entry', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      const res = await call('PATCH', `/customers/${c.id}/status`, 'SALES_AGENT', { isActive: true });
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(true);
      expect(prisma.audits).toHaveLength(0);
    });

    it.each([
      ['a string "false" (must NOT be coerced to true)', { isActive: 'false' }],
      ['a string "true"', { isActive: 'true' }],
      ['the number 0', { isActive: 0 }],
      ['null', { isActive: null }],
      ['a missing field', {}],
      ['extra fields', { isActive: false, fullName: 'Hacker' }],
    ])('400: rejects %s and leaves the customer untouched', async (_n, body) => {
      const { body: c } = await create();
      const res = await call('PATCH', `/customers/${c.id}/status`, 'SALES_AGENT', body);
      expect(res.status).toBe(400);
      expect(prisma.customers.get(c.id).isActive).toBe(true);
    });

    it('400 for an invalid id, 404 for an unknown customer', async () => {
      expect((await call('PATCH', '/customers/not-a-uuid/status', 'ADMIN', { isActive: false })).status).toBe(400);
      expect((await call('PATCH', '/customers/00000000-0000-4000-8000-0000000000ee/status', 'ADMIN', { isActive: false })).status).toBe(404);
    });

    it('403: FINANCE_OFFICER cannot change status; unauthenticated is rejected', async () => {
      const { body: c } = await create();
      expect((await call('PATCH', `/customers/${c.id}/status`, 'FINANCE_OFFICER', { isActive: false })).status).toBe(403);
      expect((await call('PATCH', `/customers/${c.id}/status`, null, { isActive: false })).status).toBe(403);
      expect(prisma.customers.get(c.id).isActive).toBe(true);
    });

    it('PATCH /customers/:id also refuses a string isActive instead of coercing it', async () => {
      const { body: c } = await create();
      const res = await call('PATCH', `/customers/${c.id}`, 'SALES_AGENT', { isActive: 'false' });
      expect(res.status).toBe(400);
      expect(prisma.customers.get(c.id).isActive).toBe(true);
    });
  });

  describe('GET /customers/:id/history', () => {
    it('200: same feed as /timeline, newest first, with profile milestones', async () => {
      const { body: c } = await create();
      const history = await call('GET', `/customers/${c.id}/history`, 'SALES_AGENT');
      const timeline = await call('GET', `/customers/${c.id}/timeline`, 'SALES_AGENT');
      expect(history.status).toBe(200);
      expect(history.body).toEqual(timeline.body);
      expect(history.body.items.map((i: any) => i.type)).toContain('CUSTOMER_CREATED');
    });

    it('internal audit entries are shown to ADMIN/MANAGER only, and never include old/new values', async () => {
      const { body: c } = await create();
      const adminView = await call('GET', `/customers/${c.id}/history`, 'ADMIN');
      const agentView = await call('GET', `/customers/${c.id}/history`, 'SALES_AGENT');
      const audit = adminView.body.items.find((i: any) => i.type === 'AUDIT');
      expect(audit.data).toEqual({ id: 'a1', action: 'DEACTIVATE', actorName: 'Tester', changedFields: ['isActive'] });
      expect(JSON.stringify(adminView.body)).not.toContain('+251911111111');
      expect(agentView.body.items.some((i: any) => i.type === 'AUDIT')).toBe(false);
    });

    it('400 for an invalid id or paging, 404 for an unknown customer', async () => {
      expect((await call('GET', '/customers/not-a-uuid/history', 'ADMIN')).status).toBe(400);
      const { body: c } = await create();
      expect((await call('GET', `/customers/${c.id}/history?limit=0`, 'ADMIN')).status).toBe(400);
      expect((await call('GET', '/customers/00000000-0000-4000-8000-0000000000ee/history', 'ADMIN')).status).toBe(404);
    });
  });

  describe('createdBy and response contents', () => {
    it('createdBy comes from the authenticated user', async () => {
      const { body } = await create();
      expect(prisma.customers.get(body.id).createdBy).toBe(USER_ID);
    });

    it('400: a client-supplied createdBy (or isActive/id) is rejected, never trusted', async () => {
      for (const extra of [{ createdBy: '99999999-9999-4999-8999-999999999999' }, { id: '99999999-9999-4999-8999-999999999999' }, { isActive: false }]) {
        const res = await call('POST', '/customers', 'SALES_AGENT', { fullName: 'X', phone: '0911000009', ...extra });
        expect(res.status).toBe(400);
      }
      expect(prisma.customers.size).toBe(0);
    });

    it('400: createdBy cannot be changed through PATCH either', async () => {
      const { body: c } = await create();
      const res = await call('PATCH', `/customers/${c.id}`, 'SALES_AGENT', { createdBy: '99999999-9999-4999-8999-999999999999' });
      expect(res.status).toBe(400);
      expect(prisma.customers.get(c.id).createdBy).toBe(USER_ID);
    });

    it('the profile never exposes one-time Telegram link codes', async () => {
      const { body: c } = await create();
      prisma.customers.get(c.id).telegramChats = [{ id: 't1', chatId: BigInt(1), username: 'u', status: 'pending', linkedAt: null, linkCode: 'SECRETCODE' }];
      const res = await fetch(`${base}/api/v1/customers/${c.id}`, { headers: { 'x-test-role': 'FINANCE_OFFICER' } });
      expect(res.status).toBe(200);
      // the fake ignores `select`, so assert on what the service asked the database for instead
      const args = prisma.customer.findUnique.mock.calls.at(-1)![0];
      expect(JSON.stringify(args)).not.toContain('linkCode');
    });
  });

  describe('input validation', () => {
    it.each([
      ['no @', 'abebe.example.com'],
      ['no domain', 'abebe@'],
      ['spaces', 'ab ebe@example.com'],
    ])('400: invalid email (%s)', async (_n, email) => {
      const res = await call('POST', '/customers', 'SALES_AGENT', { fullName: 'A', phone: '0911000010', email });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error.fields)).toMatch(/email/i);
    });

    it.each([['letters', 'abcdefghij'], ['too short', '+25191'], ['too long', '+2519112233445566778'], ['symbols', '+251-911-22!']])(
      '400: invalid phone (%s)',
      async (_n, phone) => {
        const res = await call('POST', '/customers', 'SALES_AGENT', { fullName: 'A', phone });
        expect(res.status).toBe(400);
      },
    );

    it('400: whitespace-only name; 201 when optional fields are omitted', async () => {
      expect((await call('POST', '/customers', 'SALES_AGENT', { fullName: '', phone: '0911000011' })).status).toBe(400);
      expect((await call('POST', '/customers', 'SALES_AGENT', { fullName: 'Ok', phone: '0911000012' })).status).toBe(201);
    });

    it('GET /customers: bad status filter, sort, page and date are 400 not 500', async () => {
      for (const qs of ['isActive=maybe', 'sort=passwordHash', 'page=0', 'pageSize=101', 'createdFrom=yesterday']) {
        expect((await call('GET', `/customers?${qs}`, 'ADMIN')).status).toBe(400);
      }
    });
  });

  // ───────────────────────── independent review: regressions ─────────────────────────
  describe('review fixes (HTTP level)', () => {
    it('409 never leaks the existing customer’s personal data', async () => {
      const first = await create('0911223344');
      prisma.customers.get(first.body.id).passportNoEnc = 'v1:k1:not-a-real-ciphertext';
      prisma.customers.get(first.body.id).passportHash = 'f'.repeat(64);
      prisma.customers.get(first.body.id).address = 'Secret Street 9';
      const dup = await create('0911223344');
      expect(dup.status).toBe(409);
      expect(JSON.stringify(dup.body)).not.toMatch(/not-a-real-ciphertext|ffffffff|Secret Street/);
    });

    it('PATCH returns the same shape as POST (customer + telegramChats)', async () => {
      const { body: c } = await create();
      const res = await call('PATCH', `/customers/${c.id}`, 'SALES_AGENT', { fullName: 'Renamed' });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(Object.keys(c).sort());
      expect(res.body.fullName).toBe('Renamed');
    });

    it('PATCH with nothing new changes nothing and is not audited', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      const res = await call('PATCH', `/customers/${c.id}`, 'SALES_AGENT', { fullName: 'Abebe Bikila' });
      expect(res.status).toBe(200);
      expect((await call('PATCH', `/customers/${c.id}`, 'SALES_AGENT', {})).status).toBe(200);
      expect(prisma.audits).toHaveLength(0);
    });

    it.each([
      ['phone as an array', { phone: ['0911223344'] }],
      ['a blank name', { fullName: '   ' }],
      ['a 300-character name', { fullName: 'x'.repeat(300) }],
      ['an impossible date of birth (2026-02-31)', { dateOfBirth: '2026-02-31' }],
      ['a date of birth in the future', { dateOfBirth: '2999-01-01' }],
    ])('400, not 500: %s', async (_n, extra) => {
      const res = await call('POST', '/customers', 'SALES_AGENT', { fullName: 'Abebe', phone: '0911223345', ...extra });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(prisma.customers.size).toBe(0);
    });

    it('link-code and unlink are audited as themselves, never as a customer CREATE / DELETE', async () => {
      const { body: c } = await create();
      prisma.audits.length = 0;
      const code = await call('POST', `/customers/${c.id}/telegram-link-code`, 'SALES_AGENT');
      expect(code.status).toBe(201);
      const unlink = await call('DELETE', `/customers/${c.id}/telegram-link`, 'SALES_AGENT');
      expect(unlink.status).toBe(200);
      expect(prisma.audits.map((a: any) => a.action)).toEqual(['LINK_CODE_ISSUED', 'TELEGRAM_UNLINKED']);
      expect(JSON.stringify(prisma.audits)).not.toContain(code.body.linkCode);
      expect(prisma.customers.has(c.id)).toBe(true); // an unlink never touches the customer row
    });

    it('FINANCE_OFFICER cannot issue link codes or unlink', async () => {
      const { body: c } = await create();
      expect((await call('POST', `/customers/${c.id}/telegram-link-code`, 'FINANCE_OFFICER')).status).toBe(403);
      expect((await call('DELETE', `/customers/${c.id}/telegram-link`, 'FINANCE_OFFICER')).status).toBe(403);
    });
  });

});
