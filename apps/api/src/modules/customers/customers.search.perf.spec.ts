import { testCrypto } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { CustomersService } from './customers.service';

/**
 * Real-database search tests + benchmark on 50,000 customers.
 * Opt-in: set BENCH_DATABASE_URL to a DISPOSABLE database (name must contain
 * "bench") that has had `prisma migrate deploy` applied. Tables are truncated.
 *
 *   BENCH_DATABASE_URL=postgresql://.../travel_agency_bench npx jest customers.search.perf
 */
const url = process.env.BENCH_DATABASE_URL;
const N = 50_000;
const LIMIT_MS = 1000;
const d = url ? describe : describe.skip;

d('customer search on 50,000 rows (real Postgres)', () => {
  let prisma: PrismaClient;
  let service: CustomersService;
  const timings: Array<{ query: string; ms: number; total: number }> = [];

  const run = async (label: string, q: any) => {
    const t = process.hrtime.bigint();
    const res = await service.findAll({ page: 1, pageSize: 25, ...q });
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    timings.push({ query: label, ms: Math.round(ms), total: res.total });
    expect(ms).toBeLessThan(LIMIT_MS);
    return res;
  };

  beforeAll(async () => {
    if (!/bench/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench"');
    prisma = new PrismaClient({ datasourceUrl: url });
    const crypto = testCrypto();
    service = new CustomersService(prisma as any, crypto);
    await prisma.$executeRawUnsafe(
      'TRUNCATE sale_segments, sales, telegram_chats, customers RESTART IDENTITY CASCADE',
    );
    await prisma.$executeRawUnsafe(`
      INSERT INTO customers (id, full_name, phone, email, created_at, updated_at)
      SELECT gen_random_uuid(),
        (ARRAY['Abebe','Almaz','Bekele','Chaltu','Dawit','Eyerusalem','Fikru','Genet','Hana','Kebede'])[i % 10 + 1]
        || ' ' ||
        (ARRAY['Tesfaye','Alemu','Girma','Haile','Mekonnen','Negash','Tadesse','Wolde','Yilma','Zewdu'])[(i / 10) % 10 + 1],
        '+2519' || lpad(i::text, 8, '0'),
        'user' || i || '@example.com',
        now() - (i * interval '15 minutes'), now()
      FROM generate_series(1, ${N}) i`);
    // Passports are encrypted now: give one customer a real passport (hash = what the service computes) to search for.
    const target = await prisma.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM customers WHERE email = 'user12345@example.com'`);
    await prisma.$executeRawUnsafe(`UPDATE customers SET passport_no_enc = $1, passport_hash = $2 WHERE id = $3::uuid`, crypto.encrypt('EP0012345', target[0].id), crypto.index('EP0012345', 'customers'), target[0].id);
    // 40% have a Telegram chat (every 10th of those blocked).
    await prisma.$executeRawUnsafe(`
      INSERT INTO telegram_chats (id, chat_id, username, status, customer_id, updated_at)
      SELECT gen_random_uuid(), 1000000 + n, 'tg_user_' || n, CASE WHEN n % 10 = 1 THEN 'blocked' ELSE 'active' END, c.id, now()
      FROM (SELECT row_number() OVER () n, id FROM customers) c WHERE c.n % 5 < 2`);
    // A third have a sale; departures spread from -100 to +99 days around now.
    await prisma.$executeRawUnsafe(`
      INSERT INTO sales (id, reference, customer_id, subtotal, amount_due, updated_at)
      SELECT gen_random_uuid(), 'BENCH-' || n, id, 100, 100, now()
      FROM (SELECT row_number() OVER () n, id FROM customers) c WHERE c.n % 3 = 0`);
    await prisma.$executeRawUnsafe(`
      INSERT INTO sale_segments (id, sale_id, sequence, airline, flight_no, origin, destination, depart_at, arrive_at, class, updated_at)
      SELECT gen_random_uuid(), id, 1, 'ET', 'ET500', 'ADD', 'DXB',
        now() + (((substr(reference, 7))::int % 200) - 100) * interval '1 day',
        now() + (((substr(reference, 7))::int % 200) - 100) * interval '1 day' + interval '4 hours', 'Y', now()
      FROM sales`);
    await prisma.$executeRawUnsafe('VACUUM (ANALYZE) customers, telegram_chats, sales, sale_segments');
  }, 900_000);

  afterAll(async () => {
    console.table(timings);
    await prisma?.$disconnect();
  });

  it('seeded 50,000 customers', async () => {
    expect(await prisma.customer.count()).toBe(N);
  });

  describe('partial matches', () => {
    it('name (case-insensitive, substring)', async () => {
      const r = await run('q=abeb', { q: 'abeb' });
      expect(r.total).toBe(5000);
      expect(r.data).toHaveLength(25);
      expect(r.data.every((c: any) => c.fullName.startsWith('Abebe'))).toBe(true);
    });
    it('last name fragment mid-string', async () => {
      expect((await run('q=ekonn', { q: 'ekonn' })).total).toBe(5000);
    });
    it('phone: E.164 fragment', async () => {
      expect((await run('q=00001234', { q: '00001234' })).total).toBeGreaterThanOrEqual(1);
    });
    it('phone: local 0-prefixed format', async () => {
      expect((await run('q=0900001234', { q: '0900001234' })).total).toBe(1);
    });
    it('email', async () => {
      expect((await run('q=user4999@', { q: 'user4999@' })).total).toBe(1);
    });
    it('passport', async () => {
      expect((await run('q=ep0012345', { q: 'ep0012345' })).total).toBe(1);
    });
    it('telegram username, with or without @', async () => {
      expect((await run('q=tg_user_10000', { q: 'tg_user_10000' })).total).toBe(1);
      expect((await run('q=@tg_user_10000', { q: '@tg_user_10000' })).total).toBe(1);
    });
    it('very broad term (worst case for counting)', async () => {
      const r = await run('q=a', { q: 'a' });
      expect(r.total).toBeGreaterThan(10_000);
    });
  });

  describe('filters', () => {
    it('hasTelegram true/false partition the table', async () => {
      const yes = await run('hasTelegram=true', { hasTelegram: 'true' });
      const no = await run('hasTelegram=false', { hasTelegram: 'false' });
      expect(yes.total).toBe(15_000); // 20,000 chats, 5,000 blocked
      expect(yes.total + no.total).toBe(N);
    });
    it('hasUpcomingTravel true/false', async () => {
      const yes = await run('hasUpcomingTravel=true', { hasUpcomingTravel: 'true' });
      const no = await run('hasUpcomingTravel=false', { hasUpcomingTravel: 'false' });
      expect(yes.total).toBeGreaterThan(5000);
      expect(yes.total + no.total).toBe(N);
    });
    it('isActive filter (CUS-06) splits active from deactivated', async () => {
      await prisma.$executeRawUnsafe("UPDATE customers SET is_active = false WHERE phone LIKE '+25190000000%'");
      const off = await run('isActive=false', { isActive: 'false' });
      const on = await run('isActive=true', { isActive: 'true' });
      expect(off.total).toBeGreaterThan(0);
      expect(off.total + on.total).toBe(N);
      // Restore only the rows we touched: rewriting all 50k rows would bloat the table and skew later timings.
      await prisma.$executeRawUnsafe("UPDATE customers SET is_active = true WHERE phone LIKE '+25190000000%'");
    });
    it('created date range, date-only end is inclusive', async () => {
      const day = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const r = await run('createdFrom=createdTo=day', { createdFrom: day, createdTo: day });
      expect(r.total).toBeGreaterThan(80);
      expect(r.total).toBeLessThanOrEqual(97);
    });
  });

  describe('combined filters', () => {
    it('search + telegram + travel + date + sort', async () => {
      const from = new Date(Date.now() - 365 * 864e5).toISOString();
      const r = await run('combined', {
        q: 'abebe',
        hasTelegram: 'true',
        hasUpcomingTravel: 'true',
        createdFrom: from,
        sort: 'fullName:asc',
      });
      expect(r.total).toBeGreaterThan(0);
      expect(r.data.every((c: any) => c.fullName.startsWith('Abebe'))).toBe(true);
      expect(r.data.every((c: any) => c.telegramChats.some((t: any) => t.status === 'active'))).toBe(true);
      expect(r.data.every((c: any) => c.createdAt >= new Date(from))).toBe(true);
    });
    it('filters narrow monotonically', async () => {
      const a = await run('q=a', { q: 'a' });
      const b = await run('q=a+tg', { q: 'a', hasTelegram: 'true' });
      expect(b.total).toBeLessThan(a.total);
    });
  });

  describe('empty results', () => {
    it('no match', async () => {
      const r = await run('q=zzzzqqq', { q: 'zzzzqqq' });
      expect(r).toMatchObject({ data: [], total: 0, page: 1, pageSize: 25 });
    });
    it('page beyond the last page', async () => {
      const r = await run('page=99999', { page: 99_999, pageSize: 5, q: 'abebe' });
      expect(r.data).toEqual([]);
      expect(r.total).toBe(5000);
    });
    it('future date range', async () => {
      const r = await run('future range', { createdFrom: '2999-01-01', createdTo: '2999-12-31' });
      expect(r.total).toBe(0);
    });
  });

  describe('pagination', () => {
    it('defaults to 25 records', async () => {
      const r = await service.findAll({} as any);
      expect(r.data).toHaveLength(25);
      expect(r.pageSize).toBe(25);
      expect(r.total).toBe(N);
    });
    it('pages do not overlap under a tie-heavy sort', async () => {
      const p1 = await service.findAll({ page: 1, pageSize: 50, sort: 'fullName:asc' } as any);
      const p2 = await service.findAll({ page: 2, pageSize: 50, sort: 'fullName:asc' } as any);
      const ids = new Set([...p1.data, ...p2.data].map((c: any) => c.id));
      expect(ids.size).toBe(100);
    });
    it('deep page stays fast', async () => {
      await run('page=2000,size=25', { page: 2000, pageSize: 25 });
    });
  });

  describe('sorting', () => {
    it('fullName asc/desc', async () => {
      const asc = await run('sort=fullName:asc', { sort: 'fullName:asc' });
      const desc = await run('sort=fullName:desc', { sort: 'fullName:desc' });
      expect(asc.data[0].fullName).toBe('Abebe Alemu');
      expect(desc.data[0].fullName).toBe('Kebede Zewdu');
    });
    it('createdAt asc returns the oldest first; default is newest first', async () => {
      const asc = await run('sort=createdAt:asc', { sort: 'createdAt:asc' });
      const def = await run('default sort', {});
      expect(asc.data[0].phone).toBe('+251900050000');
      expect(def.data[0].phone).toBe('+251900000001');
    });
    it.each(['email:asc', 'phone:desc', 'updatedAt:desc'])('sort=%s', async (sort) => {
      await run(`sort=${sort}`, { sort });
    });
  });

  describe('safety', () => {
    it('injection-looking search strings are plain data', async () => {
      const r = await run("q=' OR 1=1 --", { q: "' OR 1=1 --" });
      expect(r.total).toBe(0);
      await run('q=";DROP TABLE customers;--', { q: '";DROP TABLE customers;--' });
      expect(await prisma.customer.count()).toBe(N);
    });
  });
});
