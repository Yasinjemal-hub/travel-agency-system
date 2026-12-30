import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

/**
 * PER-01 / PER-02 through the real application: 50,000 customers, 200,000 notifications, one year of business, and 20
 * signed-in staff working at the same time. Opt-in because it fills the (disposable) database: PERF=1 and
 * BENCH_DATABASE_URL, whose name must contain "bench" or "tmp".
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url && process.env.PERF === '1' ? describe : describe.skip;
/** How long the 20 users keep working. TC-NFR-009 asks for 15 minutes: PERF_MINUTES=15. Default: 15 pages each. */
const MINUTES = Number(process.env.PERF_MINUTES) || 0;
jest.setTimeout(600_000 + MINUTES * 60_000);
const TAG = `perf${Date.now().toString(36)}`;

d('performance and capacity (PER-01, PER-02)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  const tokens: string[] = [];
  const get = async (path: string, user = 0) => {
    const t = performance.now();
    const res = await fetch(`${base}/api/v1${path}`, { headers: { authorization: `Bearer ${tokens[user]}` } });
    await res.arrayBuffer();
    return { path, status: res.status, ms: performance.now() - t };
  };
  const signIn = async (i: number) => {
    (await import('./common/rate-limit/rate-limit.guard')).resetRateLimits();
    const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${TAG}-${i}@test.local`, password: 'Passw0rd#1234' }) });
    expect(r.status).toBe(200);
    tokens[i] = ((await r.json()) as any).accessToken;
  };
  const p95 = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1];

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    process.env.DATABASE_URL = url;
    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
    prisma = new PrismaClient({ datasourceUrl: url });
    const passwordHash = await bcrypt.hash('Passw0rd#1234', 4);
    await prisma.user.createMany({ data: Array.from({ length: 20 }, (_, i) => ({ name: `${TAG} ${i}`, email: `${TAG}-${i}@test.local`, passwordHash, role: i % 2 ? ('SALES_AGENT' as const) : ('MANAGER' as const), isActive: true, mustChangePassword: false })) });
    const run = (sql: string) => prisma.$executeRawUnsafe(sql);
    await run(`INSERT INTO customers (id, full_name, phone, email, created_at, updated_at)
      SELECT gen_random_uuid(), '${TAG} ' || (ARRAY['Abebe','Almaz','Bekele','Chaltu','Dawit'])[i % 5 + 1] || ' ' || i, '+2518' || lpad(i::text, 8, '0'), '${TAG}' || i || '@example.com', now() - i * interval '10 minutes', now()
      FROM generate_series(1, 50000) i`);
    // 60 sales a day for a year, shared between the agents, half of them paid
    await run(`INSERT INTO sales (id, reference, customer_id, sales_agent_id, subtotal, amount_due, currency, ticket_status, sale_date, created_at, updated_at)
      SELECT gen_random_uuid(), right('${TAG}', 6) || '-' || c.n, c.id, (ARRAY(SELECT id FROM users WHERE email LIKE '${TAG}-%'))[c.n % 20 + 1], 1000, 1000, CASE WHEN c.n % 10 = 0 THEN 'USD' ELSE 'ETB' END, 'RESERVED', current_date - (c.n % 365)::int, now() - (c.n % 365) * interval '1 day', now()
      FROM (SELECT row_number() OVER () n, id FROM customers WHERE email LIKE '${TAG}%' LIMIT 21900) c`);
    await run(`INSERT INTO sale_segments (id, sale_id, sequence, airline, flight_no, origin, destination, depart_at, arrive_at, class, updated_at)
      SELECT gen_random_uuid(), s.id, 1, (ARRAY['Ethiopian Airlines','Emirates','Flydubai'])[s.n % 3 + 1], 'ET600', 'ADD', (ARRAY['DXB','NBO','JED','IST'])[s.n % 4 + 1], s.created_at + interval '30 days', s.created_at + interval '30 days 4 hours', 'Economy', now()
      FROM (SELECT row_number() OVER () n, id, created_at FROM sales WHERE reference LIKE right('${TAG}', 6) || '-%') s`);
    await run(`INSERT INTO payments (id, payment_reference, sale_id, amount, currency, method, status, paid_at, confirmed_at, updated_at)
      SELECT gen_random_uuid(), right('${TAG}', 6) || 'P' || s.n, s.id, 1000, s.currency, 'CASH', 'CONFIRMED', s.created_at, s.created_at, now()
      FROM (SELECT row_number() OVER () n, id, currency, created_at FROM sales WHERE reference LIKE right('${TAG}', 6) || '-%') s WHERE s.n % 2 = 0`);
    await run(`INSERT INTO inquiries (id, reference, customer_id, trip_type, origin, destination, travel_date, adults, channel, status, created_at, updated_at)
      SELECT gen_random_uuid(), right('${TAG}', 6) || 'I' || c.n, c.id, 'ONE_WAY', 'ADD', 'DXB', current_date + 30, 1, 'phone', 'CLOSED', now() - (c.n % 365) * interval '1 day', now()
      FROM (SELECT row_number() OVER () n, id FROM customers WHERE email LIKE '${TAG}%') c`);
    await run(`INSERT INTO notifications (id, type, channel, customer_id, body, status, sent_at, created_at, updated_at)
      SELECT gen_random_uuid(), 'SALE_CONFIRMATION', 'TELEGRAM', c.id, 'Your booking is confirmed', CASE WHEN g % 4 = 0 THEN 'FAILED' ELSE 'SENT' END::"NotificationStatus", now(), now() - g * interval '1 hour' - random() * interval '300 days', now()
      FROM customers c, generate_series(1, 4) g WHERE c.email LIKE '${TAG}%'`);
    await run('VACUUM (ANALYZE) customers, sales, sale_segments, payments, inquiries, notifications');

    const { AppModule } = await import('./app.module');
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    for (let i = 0; i < 20; i++) await signIn(i);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const LISTS = ['/customers?pageSize=25', '/customers?q=almaz', '/customers?q=almaz%20123', '/customers?page=1000', '/sales?pageSize=25', '/sales?q=abebe', '/inquiries?pageSize=25', '/inquiries?q=dawit', '/payments?pageSize=25', '/support-cases'];
  const ADMIN_LISTS = ['/messages', '/messages?status=FAILED', '/messages?q=bekele', '/messages?page=5000'];

  it('holds the SRS volumes', async () => {
    expect(await prisma.customer.count()).toBeGreaterThanOrEqual(50_000);
    expect(await prisma.notification.count()).toBeGreaterThanOrEqual(200_000);
  });

  it('PER-01: lists and searches answer in under 1 second (95th percentile)', async () => {
    const all: Array<{ path: string; status: number; ms: number }> = [];
    // 40 of each: with 10, the 95th percentile is just the slowest one.
    for (let i = 0; i < 40; i++) for (const p of [...LISTS, ...ADMIN_LISTS]) all.push(await get(p));
    expect(all.filter((r) => r.status !== 200)).toEqual([]);
    const rows = [...LISTS, ...ADMIN_LISTS].map((p) => ({ path: p, p95: Math.round(p95(all.filter((r) => r.path === p).map((r) => r.ms))) }));
    console.table(rows);
    console.log(`slowest: ${all.map((r, n) => ({ ...r, n })).sort((a, b) => b.ms - a.ms).slice(0, 5).map((r) => `request ${r.n + 1} ${r.path} ${Math.round(r.ms)} ms`).join(', ')}`);
    expect(rows.filter((r) => r.p95 >= 1000)).toEqual([]);
  });

  it('PER-01: one-year reports, and the dashboard, answer in under 5 seconds', async () => {
    const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const q = `from=${day(365)}&to=${day(0)}`;
    const keys = ['inquiry-summary', 'sales-by-airline', 'sales-by-destination', 'upcoming-departures', 'pending-payments', 'cancelled-refunded', 'support-performance', 'customers', 'inquiries', 'sales', 'payments', 'revenue', 'agents'];
    const rows = [];
    for (const path of [...keys.map((k) => `/reports/${k}?${k === 'customers' || k === 'inquiries' || k === 'sales' || k === 'payments' || k === 'revenue' || k === 'agents' ? `startDate=${day(365)}&endDate=${day(0)}` : q}`), `/dashboard?${q}`, `/reports/sales-by-airline?${q}&format=xlsx`]) rows.push(await get(path));
    console.table(rows.map((r) => ({ ...r, ms: Math.round(r.ms) })));
    expect(rows.filter((r) => r.status !== 200 || r.ms >= 5000)).toEqual([]);
  });

  it('PER-02: 20 staff users at the same time, no errors, lists still under 1 second (95th percentile)', async () => {
    const until = Date.now() + MINUTES * 60_000;
    const all = (
      await Promise.all(
        tokens.map(async (_t, user) => {
          const mine = [];
          let renewAt = Date.now() + (5 + user / 4) * 60_000; // a session lasts 15 minutes; the web app renews it, so must the test
          for (let i = 0; MINUTES ? Date.now() < until : i < 15; i++) {
            if (Date.now() > renewAt) {
              await signIn(user);
              renewAt = Date.now() + 10 * 60_000;
            }
            mine.push(await get(LISTS[(i + user) % LISTS.length], user));
            await new Promise((r) => setTimeout(r, 500 + Math.random() * 1000)); // a person reads the page
          }
          return mine;
        }),
      )
    ).flat();
    console.table(LISTS.map((path) => ({ path, p95: Math.round(p95(all.filter((r) => r.path === path).map((r) => r.ms))) })));
    console.log(`20 users, ${all.length} requests, p95 ${Math.round(p95(all.map((r) => r.ms)))} ms`);
    expect(all.filter((r) => r.status !== 200)).toEqual([]);
    expect(p95(all.map((r) => r.ms))).toBeLessThan(1000);
  });
});
