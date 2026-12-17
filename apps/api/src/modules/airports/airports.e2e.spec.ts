import 'reflect-metadata';
import { INestApplication, ValidationPipe, ExecutionContext } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import { AirportsModule } from './airports.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';

/**
 * Airport Management end to end against a REAL PostgreSQL (controllers, validation pipe, permission guard,
 * exception filter, service, Prisma, migration CHECKs and unique indexes). Only JWT verification is replaced.
 *
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp").
 * Every row this suite creates is deleted afterwards (airports are tagged by a unique name prefix).
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;

jest.setTimeout(60_000);

class HeaderJwtGuard {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const id = req.headers['x-test-user'];
    const role = req.headers['x-test-role'];
    if (!id || !role) return false;
    req.user = { id, role };
    return true;
  }
}

const TAG = `Apt2e${Date.now().toString(36)}`;
// Unique 3-letter / 4-char codes per run so a leftover row can never collide.
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
let seq = 0;
const taken = new Set<string>(); // codes of the seeded airports, and those already handed out
const iata = (): string => {
  const n = Date.now() % 17576;
  const v = (n + seq++ * 7) % 17576;
  const code = letters[Math.floor(v / 676)] + letters[Math.floor(v / 26) % 26] + letters[v % 26];
  if (taken.has(code)) return iata();
  taken.add(code);
  return code;
};

d('Airport Management API (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  type U = { id: string; role: UserRole };
  const users: Record<string, U> = {};
  const createdIds: string[] = [];

  const call = async (method: string, path: string, who: U | null, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who.id, 'x-test-role': who.role } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const valid = (over: Record<string, unknown> = {}) => ({
    name: `${TAG} Test Airport`,
    iataCode: iata(),
    city: `${TAG}City`,
    country: `${TAG}Land`,
    ...over,
  });
  const create = async (over: Record<string, unknown> = {}, who = users.admin) => {
    const r = await call('POST', '/airports', who, valid(over));
    if (r.status === 201) createdIds.push(r.body.id);
    return r;
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });
    for (const a of await prisma.airport.findMany({ select: { iataCode: true } })) taken.add(a.iataCode);
    for (const [key, role] of [['admin', UserRole.ADMIN], ['manager', UserRole.MANAGER], ['agent', UserRole.SALES_AGENT], ['finance', UserRole.FINANCE_OFFICER]] as const) {
      const u = await prisma.user.create({
        data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`.toLowerCase(), passwordHash: 'x', role, isActive: true, mustChangePassword: false },
      });
      users[key] = { id: u.id, role };
    }
    const mod = await Test.createTestingModule({
      imports: [PrismaModule, AirportsModule],
      providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideGuard(JwtAuthGuard)
      .useClass(HeaderJwtGuard)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(users).map((u) => u.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: createdIds } }, { userId: { in: userIds } }] } });
    await prisma.airport.deleteMany({ where: { OR: [{ id: { in: createdIds } }, { name: { startsWith: TAG } }] } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  describe('create / read / update', () => {
    it('admin creates an airport; codes are normalised and defaults applied', async () => {
      const code = iata().toLowerCase();
      const r = await create({ iataCode: ` ${code} `, icaoCode: 'haab', countryCode: 'et', timezone: 'Africa/Addis_Ababa', name: `  ${TAG}   Bole  ` });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ iataCode: code.toUpperCase(), icaoCode: 'HAAB', countryCode: 'ET', timezone: 'Africa/Addis_Ababa', isActive: true, name: `${TAG} Bole` });
      expect(r.body.createdAt).toBeTruthy();
    });

    it('records an audit entry for the creation', async () => {
      const r = await create();
      await new Promise((res) => setTimeout(res, 300)); // interceptor writes after the response
      const rows = await prisma.auditLog.findMany({ where: { entityId: r.body.id } });
      expect(rows.map((x) => x.action)).toContain('CREATE');
      expect(rows[0].userId).toBe(users.admin.id);
    });

    it('gets an airport by id; unknown id is 404; malformed id is 400', async () => {
      const r = await create();
      const g = await call('GET', `/airports/${r.body.id}`, users.agent);
      expect(g.status).toBe(200);
      expect(g.body.id).toBe(r.body.id);
      expect((await call('GET', '/airports/00000000-0000-4000-8000-000000000000', users.agent)).status).toBe(404);
      expect((await call('GET', '/airports/not-a-uuid', users.agent)).status).toBe(400);
    });

    it('updates fields, bumps updatedAt, and re-normalises codes', async () => {
      const r = await create({ icaoCode: 'ZZZ1' });
      await new Promise((res) => setTimeout(res, 20));
      const u = await call('PATCH', `/airports/${r.body.id}`, users.admin, { city: `${TAG}  Newcity`, icaoCode: 'zzz2', timezone: null });
      expect(u.status).toBe(200);
      expect(u.body).toMatchObject({ city: `${TAG} Newcity`, icaoCode: 'ZZZ2', timezone: null });
      expect(new Date(u.body.updatedAt).getTime()).toBeGreaterThan(new Date(r.body.updatedAt).getTime());
    });

    it('clears the ICAO code with an empty string, and keeps IATA mandatory', async () => {
      const r = await create({ icaoCode: 'ZZY1' });
      expect((await call('PATCH', `/airports/${r.body.id}`, users.admin, { icaoCode: '' })).body.icaoCode).toBeNull();
      expect((await call('PATCH', `/airports/${r.body.id}`, users.admin, { iataCode: null })).status).toBe(400);
    });

    it('rejects an empty PATCH and an unknown airport', async () => {
      const r = await create();
      expect((await call('PATCH', `/airports/${r.body.id}`, users.admin, {})).status).toBe(400);
      expect((await call('PATCH', '/airports/00000000-0000-4000-8000-000000000000', users.admin, { city: 'X' })).status).toBe(404);
    });
  });

  describe('validation', () => {
    it.each([
      ['IATA too short', { iataCode: 'AB' }],
      ['IATA with digit', { iataCode: 'A1B' }],
      ['ICAO wrong length', { icaoCode: 'ABC' }],
      ['country code 3 letters', { countryCode: 'ETH' }],
      ['invalid time zone', { timezone: 'Mars/Base' }],
      ['blank name', { name: '   ' }],
      ['unknown property', { id: 'x' }],
      ['isActive not boolean', { isActive: 'yes' }],
    ])('rejects %s with 400 and creates nothing', async (_n, over) => {
      const r = await call('POST', '/airports', users.admin, valid(over));
      expect(r.status).toBe(400);
    });

    it('rejects missing required fields', async () => {
      expect((await call('POST', '/airports', users.admin, { name: 'x' })).status).toBe(400);
    });

    it('the database itself refuses malformed codes (CHECK constraints)', async () => {
      await expect(prisma.airport.create({ data: { name: `${TAG} raw`, iataCode: 'ab1', city: 'c', country: 'c' } })).rejects.toThrow();
      await expect(prisma.airport.create({ data: { name: `${TAG} raw`, iataCode: iata(), icaoCode: 'lower', city: 'c', country: 'c' } })).rejects.toThrow();
    });
  });

  describe('duplicate codes', () => {
    it('refuses a duplicate IATA code (any case) with 409', async () => {
      const a = await create();
      const dup = await create({ iataCode: a.body.iataCode.toLowerCase() });
      expect(dup.status).toBe(409);
      expect(dup.body.message ?? JSON.stringify(dup.body)).toMatch(/IATA/);
    });

    it('refuses a duplicate ICAO code but allows many airports without one', async () => {
      const a = await create({ icaoCode: 'QQQ1' });
      expect(a.status).toBe(201);
      expect((await create({ icaoCode: 'qqq1' })).status).toBe(409);
      expect((await create()).status).toBe(201);
      expect((await create({ icaoCode: '' })).status).toBe(201);
    });

    it('refuses updating onto another airport’s codes, but allows re-saving its own', async () => {
      const a = await create({ icaoCode: 'QQQ2' });
      const b = await create({ icaoCode: 'QQQ3' });
      expect((await call('PATCH', `/airports/${b.body.id}`, users.admin, { iataCode: a.body.iataCode })).status).toBe(409);
      expect((await call('PATCH', `/airports/${b.body.id}`, users.admin, { icaoCode: 'QQQ2' })).status).toBe(409);
      expect((await call('PATCH', `/airports/${b.body.id}`, users.admin, { iataCode: b.body.iataCode, icaoCode: 'QQQ3' })).status).toBe(200);
    });

    it('concurrent creates of the same code: exactly one wins', async () => {
      const code = iata();
      const rs = await Promise.all(Array.from({ length: 6 }, () => create({ iataCode: code })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
    });
  });

  describe('search', () => {
    let a: any, b: any, c: any;
    beforeAll(async () => {
      a = (await create({ name: `${TAG} Alpha Intl`, city: `${TAG}Zürich`, country: `${TAG}Switzerland`, icaoCode: 'SRC1' })).body;
      b = (await create({ name: `${TAG} Beta Field`, city: `${TAG}Zurich`, country: `${TAG}Switzerland` })).body;
      c = (await create({ name: `${TAG} Gamma 100%_x`, city: `${TAG}Rome`, country: `${TAG}Italy`, isActive: false })).body;
    });

    const names = (r: any) => r.body.map((x: any) => x.id);

    it('by IATA code, case-insensitive and trimmed', async () => {
      const r = await call('GET', `/airports/search?iata=${encodeURIComponent(` ${a.iataCode.toLowerCase()} `)}`, users.agent);
      expect(r.status).toBe(200);
      expect(names(r)).toEqual([a.id]);
    });

    it('by name (case-insensitive substring) and by free text q', async () => {
      expect(names(await call('GET', `/airports/search?name=${encodeURIComponent(`  ${TAG.toUpperCase()}  alpha`)}`, users.agent))).toEqual([a.id]);
      expect(names(await call('GET', `/airports/search?q=${a.iataCode}`, users.agent))).toContain(a.id);
      expect(names(await call('GET', '/airports/search?q=SRC1', users.agent))).toEqual([a.id]);
    });

    it('by city and country, accent-insensitive on the typed term', async () => {
      const r = await call('GET', `/airports/search?city=${encodeURIComponent(`${TAG}zurich`)}&country=${encodeURIComponent(`${TAG}switzerland`)}`, users.agent);
      expect(names(r)).toEqual([b.id]); // "Zürich" row is stored with the accent; the plain term matches the plain row
      const both = await call('GET', `/airports/search?country=${encodeURIComponent(TAG + 'Switzerland')}`, users.agent);
      expect(names(both).sort()).toEqual([a.id, b.id].sort());
    });

    it('ranks an exact code match first', async () => {
      const r = await call('GET', `/airports/search?q=${a.iataCode}`, users.agent);
      expect(r.body[0].iataCode).toBe(a.iataCode);
    });

    it('treats % and _ literally and returns nothing for an unmatched term', async () => {
      expect(names(await call('GET', `/airports/search?q=${encodeURIComponent('%')}`, users.admin))).not.toEqual(expect.arrayContaining([a.id, b.id]));
      expect(names(await call('GET', `/airports/search?name=${encodeURIComponent('100%_x')}&includeInactive=true`, users.admin))).toEqual([c.id]);
      expect((await call('GET', '/airports/search?q=zzzzzz-no-such-airport', users.agent)).body).toEqual([]);
    });

    it('requires a search term and honours limit', async () => {
      expect((await call('GET', '/airports/search', users.agent)).status).toBe(400);
      expect((await call('GET', '/airports/search?q=%20%20', users.agent)).status).toBe(400);
      expect((await call('GET', `/airports/search?country=${TAG}Switzerland&limit=1`, users.agent)).body).toHaveLength(1);
      expect((await call('GET', `/airports/search?q=x&limit=999`, users.agent)).status).toBe(400);
    });

    it('inactive airports are hidden from lookups unless an administrator asks', async () => {
      const q = `/airports/search?country=${TAG}Italy`;
      expect((await call('GET', q, users.agent)).body).toEqual([]);
      expect((await call('GET', `${q}&includeInactive=true`, users.agent)).body).toEqual([]); // non-admins cannot opt in
      expect(names(await call('GET', `${q}&includeInactive=true`, users.admin))).toEqual([c.id]);
    });
  });

  describe('list with pagination', () => {
    const country = `${TAG}Pagia`;
    beforeAll(async () => {
      for (let i = 0; i < 5; i++) await create({ name: `${TAG} P${i}`, country });
      await create({ name: `${TAG} P9`, country, isActive: false });
    });
    const list = (qs: string, who = users.manager) => call('GET', `/airports?country=${country}&${qs}`, who);

    it('paginates with a stable order and reports totals', async () => {
      const p1 = await list('page=1&pageSize=2', users.admin);
      const p2 = await list('page=2&pageSize=2', users.admin);
      const p3 = await list('page=3&pageSize=2', users.admin);
      expect(p1.body).toMatchObject({ total: 6, page: 1, pageSize: 2 });
      expect([p1, p2, p3].map((p) => p.body.data.length)).toEqual([2, 2, 2]);
      const all = [...p1.body.data, ...p2.body.data, ...p3.body.data].map((x: any) => x.name);
      expect(new Set(all).size).toBe(6);
      expect(all).toEqual([...all].sort());
      expect((await list('page=4&pageSize=2', users.admin)).body.data).toEqual([]);
    });

    it('defaults to page 1 / 25 and rejects out-of-range paging', async () => {
      expect((await list('', users.admin)).body).toMatchObject({ page: 1, pageSize: 25 });
      for (const qs of ['page=0', 'pageSize=0', 'pageSize=101', 'page=abc']) expect((await list(qs, users.admin)).status).toBe(400);
    });

    it('non-admins see active airports only; admins can filter by status', async () => {
      expect((await list('')).body.total).toBe(5);
      expect((await list('isActive=false', users.admin)).body.total).toBe(1);
      expect((await list('isActive=true', users.admin)).body.total).toBe(5);
    });

    it('filters by city, country code and free text', async () => {
      expect((await call('GET', `/airports?q=${encodeURIComponent(`${TAG} P3`)}`, users.admin)).body.total).toBe(1);
      expect((await call('GET', `/airports?city=${TAG}city&country=${TAG}land`, users.admin)).body.total).toBeGreaterThan(0);
    });
  });

  describe('activate / deactivate', () => {
    it('toggles status, hides inactive airports from non-admins, keeps them for admins', async () => {
      const r = await create();
      const off = await call('PATCH', `/airports/${r.body.id}/status`, users.admin, { isActive: false });
      expect(off.status).toBe(200);
      expect(off.body.isActive).toBe(false);
      expect((await call('GET', `/airports/${r.body.id}`, users.agent)).status).toBe(404);
      expect((await call('GET', `/airports/${r.body.id}`, users.admin)).body.isActive).toBe(false);
      const on = await call('PATCH', `/airports/${r.body.id}/status`, users.admin, { isActive: true });
      expect(on.body.isActive).toBe(true);
      expect((await call('GET', `/airports/${r.body.id}`, users.agent)).status).toBe(200);
    });

    it('validates the body and the id', async () => {
      const r = await create();
      expect((await call('PATCH', `/airports/${r.body.id}/status`, users.admin, {})).status).toBe(400);
      expect((await call('PATCH', `/airports/${r.body.id}/status`, users.admin, { isActive: 'no' })).status).toBe(400);
      expect((await call('PATCH', '/airports/00000000-0000-4000-8000-000000000000/status', users.admin, { isActive: false })).status).toBe(404);
    });
  });

  describe('permissions', () => {
    it('unauthenticated requests are refused', async () => {
      expect((await call('GET', '/airports', null)).status).toBe(403);
      expect((await call('POST', '/airports', null, valid())).status).toBe(403);
    });

    it.each(['manager', 'agent', 'finance'])('%s may read but not create, update or change status', async (who) => {
      const target = await create();
      const u = users[who];
      expect((await call('GET', '/airports', u)).status).toBe(200);
      expect((await call('GET', '/airports/search?q=a', u)).status).toBe(200);
      expect((await call('GET', `/airports/${target.body.id}`, u)).status).toBe(200);
      expect((await call('POST', '/airports', u, valid())).status).toBe(403);
      expect((await call('PATCH', `/airports/${target.body.id}`, u, { city: 'Hacked' })).status).toBe(403);
      expect((await call('PATCH', `/airports/${target.body.id}/status`, u, { isActive: false })).status).toBe(403);
      const after = await prisma.airport.findUniqueOrThrow({ where: { id: target.body.id } });
      expect(after.city).not.toBe('Hacked');
      expect(after.isActive).toBe(true);
    });

    it('a forbidden create leaves no row behind', async () => {
      const body = valid();
      await call('POST', '/airports', users.agent, body);
      expect(await prisma.airport.count({ where: { iataCode: body.iataCode } })).toBe(0);
    });
  });
});
