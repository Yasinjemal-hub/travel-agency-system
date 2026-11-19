import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { CustomersModule } from './customers.module';
import { PrismaService } from '../../prisma/prisma.service';
import { PrismaModule } from '../../prisma/prisma.module';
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
        const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
        const row = { id, createdAt: new Date(), updatedAt: new Date(), telegramChats: [], ...data };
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
    sale: { count: jest.fn(async () => 0) },
    telegramChat: { deleteMany: jest.fn() },
    inquiry: { deleteMany: jest.fn() },
    supportCase: { deleteMany: jest.fn() },
    notification: { deleteMany: jest.fn() },
    incomingMessage: { deleteMany: jest.fn() },
    auditLog: { create: jest.fn(async ({ data }: any) => void audits.push(data)) },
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
      expect(dup.body.error.fields.existingCustomer.fullName).toBe('Abebe Bikila');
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
});
