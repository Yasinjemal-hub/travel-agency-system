import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { CustomersModule } from './customers.module';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';

/**
 * Authentication on the customer routes with the REAL JwtAuthGuard + JwtStrategy
 * (the other HTTP suite replaces auth with a header). Only the database is fake.
 */
const SECRET = 'unit-test-secret';
const ID = '11111111-1111-4111-8111-111111111111';

describe('Customers API authentication (real JWT guard)', () => {
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  let userRow: any;

  const prisma: any = {
    user: { findUnique: jest.fn(async () => userRow) },
    customer: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null), count: jest.fn(async () => 0) },
    $queryRaw: jest.fn(async (q: any) => (/count\(\*\)/.test(q.sql) ? [{ total: 0 }] : [])),
  };

  const previousSecret = process.env.JWT_SECRET;

  beforeAll(async () => {
    // ConfigService prefers process.env over `load`, and the Prisma client auto-loads apps/api/.env,
    // so pin the secret explicitly or the guard would verify against the developer's real one.
    process.env.JWT_SECRET = SECRET;
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_SECRET: SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: SECRET, signOptions: { expiresIn: '15m' } }),
        PrismaModule,
        CustomersModule,
      ],
      providers: [JwtStrategy],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    jwt = mod.get(JwtService);
  });
  afterAll(async () => {
    await app.close();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  beforeEach(() => {
    userRow = { id: ID, email: 'a@b.c', name: 'A', role: 'SALES_AGENT', isActive: true, mustChangePassword: false };
  });

  const get = (auth?: string, path = '/customers') =>
    fetch(`${base}/api/v1${path}`, { headers: auth ? { authorization: auth } : {} });
  const token = (payload: object = { sub: ID, email: 'a@b.c', role: 'SALES_AGENT' }, opts: object = {}) => jwt.sign(payload, opts);

  it('401 without a token, with a malformed header, and with garbage', async () => {
    for (const auth of [undefined, 'Bearer', 'Bearer not.a.jwt', 'Basic abc', 'token']) {
      const res = await get(auth);
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    }
  });

  it('401 for a token signed with another secret and for an expired token', async () => {
    const forged = new JwtService({ secret: 'attacker-secret' }).sign({ sub: ID, role: 'ADMIN' });
    expect((await get(`Bearer ${forged}`)).status).toBe(401);
    expect((await get(`Bearer ${token(undefined, { expiresIn: '-10s' })}`)).status).toBe(401);
  });

  it('401 when the token is valid but the user was deactivated or deleted since', async () => {
    userRow = { ...userRow, isActive: false };
    expect((await get(`Bearer ${token()}`)).status).toBe(401);
    userRow = null;
    expect((await get(`Bearer ${token()}`)).status).toBe(401);
  });

  it('a role claim inside the token is ignored: the role comes from the database', async () => {
    userRow = { ...userRow, role: 'FINANCE_OFFICER' };
    const lying = token({ sub: ID, email: 'a@b.c', role: 'ADMIN' });
    const res = await fetch(`${base}/api/v1/customers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${lying}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fullName: 'X', phone: '0911000001' }),
    });
    expect(res.status).toBe(403); // FINANCE_OFFICER may not create, whatever the token claims
  });

  it('200 with a valid token for an active user', async () => {
    const res = await get(`Bearer ${token()}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: [], total: 0 });
  });

  it('every customer route rejects anonymous callers (no unprotected route)', async () => {
    const routes: Array<[string, string]> = [
      ['GET', '/customers'], ['POST', '/customers'], ['GET', `/customers/${ID}`], ['PATCH', `/customers/${ID}`],
      ['PATCH', `/customers/${ID}/status`], ['DELETE', `/customers/${ID}`], ['GET', `/customers/${ID}/history`],
      ['GET', `/customers/${ID}/timeline`], ['GET', `/customers/${ID}/telegram-messages`], ['GET', `/customers/${ID}/travel-history`],
      ['POST', `/customers/${ID}/telegram-link-code`], ['DELETE', `/customers/${ID}/telegram-link`], ['POST', '/customers/merge'],
    ];
    for (const [method, path] of routes) {
      const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
      expect([method, path, res.status]).toEqual([method, path, 401]);
    }
  });
});
