import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';

/**
 * Database-level tests for migration 20261119090000_database_foundation, against a REAL PostgreSQL.
 * Opt-in: BENCH_DATABASE_URL must point to a disposable database (name contains "bench" or "tmp")
 * on which `prisma migrate deploy` has been run.
 *
 *   BENCH_DATABASE_URL=postgresql://.../travel_agency_bench npx jest database-foundation
 *
 * Every row-level test runs inside a transaction that is always rolled back, so nothing persists.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;

// Real database round-trips on a busy machine: do not let jest's 5 s default turn slowness into failures.
jest.setTimeout(30_000);

class Rollback extends Error {}

d('database foundation (real PostgreSQL)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });
  });
  afterAll(async () => {
    await prisma?.$executeRawUnsafe('DELETE FROM reference_counters WHERE year >= 2090');
    await prisma?.$disconnect();
  });

  // ───────── reference numbers ─────────
  describe('next_reference()', () => {
    const next = async (prefix: string, year: number) =>
      ((await prisma.$queryRawUnsafe(`SELECT next_reference('${prefix}', ${year}) AS ref`)) as any[])[0].ref as string;

    it('formats PREFIX-YYYY-nnnnn and counts up from 00001', async () => {
      expect(await next('INQ', 2090)).toBe('INQ-2090-00001');
      expect(await next('INQ', 2090)).toBe('INQ-2090-00002');
    });

    it('keeps a separate counter per prefix and restarts every year', async () => {
      expect(await next('SAL', 2091)).toBe('SAL-2091-00001');
      expect(await next('SUP', 2091)).toBe('SUP-2091-00001');
      expect(await next('SAL', 2092)).toBe('SAL-2092-00001');
      expect(await next('SAL', 2091)).toBe('SAL-2091-00002');
    });

    it('50 concurrent callers all get distinct, consecutive numbers (no duplicates, no gaps)', async () => {
      const refs = await Promise.all(Array.from({ length: 50 }, () => next('INQ', 2093)));
      expect(new Set(refs).size).toBe(50);
      expect(refs.sort()).toEqual(Array.from({ length: 50 }, (_, i) => `INQ-2093-${String(i + 1).padStart(5, '0')}`));
    }, 60_000); // the counter row lock serialises the 50 callers, so allow for a slow or busy machine

    it('a rolled-back transaction gives its number back', async () => {
      await next('INQ', 2094); // 00001
      await prisma
        .$transaction(async (tx) => {
          await tx.$queryRawUnsafe(`SELECT next_reference('INQ', 2094)`); // would be 00002
          throw new Rollback();
        })
        .catch((e) => expect(e).toBeInstanceOf(Rollback));
      expect(await next('INQ', 2094)).toBe('INQ-2094-00002');
    });

    it('rejects unknown prefixes', async () => {
      await expect(prisma.$queryRawUnsafe(`SELECT next_reference('XYZ', 2095)`)).rejects.toThrow(/Unknown reference prefix/);
    });

    it('stays within the 20-character reference columns', async () => {
      expect((await next('SUP', 2096)).length).toBeLessThanOrEqual(20);
    });
  });

  // ───────── constraints ─────────
  /** Runs `fn` in a transaction that is always rolled back; resolves to the error `fn` threw, if any. */
  const attempt = async (fn: (sql: (q: string) => Promise<unknown>) => Promise<void>): Promise<string | null> => {
    let failure: string | null = null;
    await prisma
      .$transaction(async (tx) => {
        try {
          await fn((q) => tx.$executeRawUnsafe(q));
        } catch (e: any) {
          failure = String(e.message ?? e);
          // A failed statement aborts the transaction; nothing else can run, so just roll back.
        }
        throw new Rollback();
      }, { timeout: 30_000 }) // many sequential statements on a busy machine: do not hit Prisma's 5 s default
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });
    return failure;
  };

  const CUSTOMER = `INSERT INTO customers (id, full_name, phone, updated_at) VALUES ('00000000-0000-4000-8000-000000000001','T','+251999900001', now())`;
  const inquiry = (over: Record<string, string> = {}) => {
    const v = {
      trip_type: "'ONE_WAY'", origin: "'ADD'", destination: "'DXB'", travel_date: "'2030-01-10'",
      return_date: 'NULL', adults: '1', children: '0', infants: '0', ...over,
    };
    return `INSERT INTO inquiries (id, reference, customer_id, trip_type, origin, destination, travel_date, return_date, adults, children, infants, channel, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000011','INQ-T-1','00000000-0000-4000-8000-000000000001',${v.trip_type},${v.origin},${v.destination},${v.travel_date},${v.return_date},${v.adults},${v.children},${v.infants},'phone', now())`;
  };
  const SALE = `INSERT INTO sales (id, reference, customer_id, subtotal, amount_due, updated_at) VALUES ('00000000-0000-4000-8000-000000000021','SAL-T-1','00000000-0000-4000-8000-000000000001',100,100, now())`;
  const segment = (over: Record<string, string> = {}) => {
    const v = { origin: "'ADD'", destination: "'DXB'", depart: "'2030-01-10 08:00+00'", arrive: "'2030-01-10 12:00+00'", seq: '1', ...over };
    return `INSERT INTO sale_segments (id, sale_id, sequence, airline, flight_no, origin, destination, depart_at, arrive_at, class, updated_at)
      VALUES (gen_random_uuid(),'00000000-0000-4000-8000-000000000021',${v.seq},'ET','ET500',${v.origin},${v.destination},${v.depart},${v.arrive},'Y', now())`;
  };
  const passenger = (type = "'adult'", ticket = 'NULL', extra: Record<string, string> = {}) => {
    const v: Record<string, string> = { first_name: "'P'", last_name: "'P'", ...extra };
    const cols = Object.keys(v);
    return `INSERT INTO passengers (id, sale_id, full_name, passenger_type, ticket_number, ${cols.join(', ')}, updated_at)
      VALUES (gen_random_uuid(),'00000000-0000-4000-8000-000000000021','P',${type},${ticket}, ${cols.map((c) => v[c]).join(', ')}, now())`;
  };
  // Payment Management columns: every payment has a reference and a status; a refund points at the
  // payment it reverses (ORIGINAL below) and says why.
  const ORIGINAL_ID = '00000000-0000-4000-8000-000000000031';
  const payment = (amount: string, isRefund: string, method = "'CASH'", currency = "'ETB'", id = 'gen_random_uuid()') =>
    `INSERT INTO payments (id, payment_reference, sale_id, amount, currency, method, status, paid_at, confirmed_at, is_refund, refund_of_id, status_reason, updated_at)
      VALUES (${id.startsWith('gen') ? id : `'${id}'`}, 'PAY-T-' || substr(gen_random_uuid()::text, 1, 12),'00000000-0000-4000-8000-000000000021',${amount},${currency},${method}, 'CONFIRMED', now(), now(), ${isRefund},
        ${isRefund === 'true' ? `'${ORIGINAL_ID}'` : 'NULL'}, ${isRefund === 'true' ? "'test refund'" : 'NULL'}, now())`;
  const ORIGINAL = payment('100', 'false', "'CASH'", "'ETB'", ORIGINAL_ID);

  it('accepts valid rows for every rule (positive control)', async () => {
    const err = await attempt(async (sql) => {
      await sql(CUSTOMER);
      await sql(inquiry());
      await sql(inquiry({ trip_type: "'RETURN'", return_date: "'2030-01-20'" }).replace("'00000000-0000-4000-8000-000000000011','INQ-T-1'", "'00000000-0000-4000-8000-000000000012','INQ-T-2'"));
      await sql(SALE);
      await sql(segment());
      await sql(passenger("'child'", "'1234567890123'"));
      await sql(ORIGINAL);
      await sql(payment('-40', 'true', "'BANK_TRANSFER'"));
    });
    expect(err).toBeNull();
  });

  const cases: Array<[string, string, (string | ((s: (q: string) => Promise<unknown>) => Promise<void>))[], string]> = [
    ['inquiry with 0 adults', 'chk_inquiries_party', [CUSTOMER, inquiry({ adults: '0' })], ''],
    ['inquiry with negative children', 'chk_inquiries_party', [CUSTOMER, inquiry({ children: '-1' })], ''],
    ['inquiry with a lowercase IATA code', 'chk_inquiries_iata', [CUSTOMER, inquiry({ origin: "'add'" })], ''],
    ['inquiry with a 4-letter destination (stopped by the VARCHAR(3) column itself)', 'too long for type character varying(3)', [CUSTOMER, inquiry({ destination: "'DXBB'" })], ''],
    ['return trip without a return date', 'chk_inquiries_return_required', [CUSTOMER, inquiry({ trip_type: "'RETURN'" })], ''],
    ['return date before travel date', 'chk_inquiries_return_after_travel', [CUSTOMER, inquiry({ trip_type: "'RETURN'", return_date: "'2030-01-01'" })], ''],
    ['segment arriving before it departs', 'chk_sale_segments_times', [CUSTOMER, SALE, segment({ arrive: "'2030-01-10 07:00+00'" })], ''],
    ['segment with a bad IATA code', 'chk_sale_segments_iata', [CUSTOMER, SALE, segment({ origin: "'A1D'" })], ''],
    ['segment sequence 0', 'chk_sale_segments_sequence', [CUSTOMER, SALE, segment({ seq: '0' })], ''],
    ['sale with negative amount due', 'chk_sales_money', [CUSTOMER, SALE.replace(',100,100,', ',100,-1,')], ''],
    ['sale with a lowercase currency', 'chk_sales_currency', [CUSTOMER, SALE.replace('amount_due, updated_at', "amount_due, currency, updated_at").replace(',100,100, now()', ",100,100,'etb', now()")], ''],
    ['passenger ticket number of 12 digits', 'chk_passengers_ticket_number', [CUSTOMER, SALE, passenger("'adult'", "'123456789012'")], ''],
    ['passenger ticket number with letters', 'chk_passengers_ticket_number', [CUSTOMER, SALE, passenger("'adult'", "'12345678901ab'")], ''],
    ['passenger of type "senior"', 'chk_passengers_type', [CUSTOMER, SALE, passenger("'senior'")], ''],
    ['passenger with a blank first name', 'chk_passengers_names', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { first_name: "'  '" })], ''],
    ['passenger with a blank middle name', 'chk_passengers_names', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { middle_name: "''" })], ''],
    ['passenger with gender "Q"', 'chk_passengers_gender', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { gender: "'Q'" })], ''],
    ['passenger nationality "ET"', 'chk_passengers_nationality', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { nationality: "'ET'" })], ''],
    ['passenger nationality in lower case', 'chk_passengers_nationality', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { nationality: "'eth'" })], ''],
    ['passport ciphertext without its hash', 'chk_passengers_passport_pair', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { passport_number_enc: "'v1:k1:a:b:c'" })], ''],
    ['passport hash without its ciphertext', 'chk_passengers_passport_pair', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { passport_hash: "'abc'" })], ''],
    ['plaintext stored where a ciphertext belongs', 'chk_passengers_passport_cipher', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { passport_number_enc: "'EP1234567'", passport_hash: "'abc'" })], ''],
    ['passenger version 0', 'chk_passengers_version', [CUSTOMER, SALE, passenger("'adult'", 'NULL', { version: '0' })], ''],
    ['the same passport hash twice in one sale', 'passport_hash', [CUSTOMER, SALE,
      passenger("'adult'", 'NULL', { passport_number_enc: "'v1:k1:a:b:c'", passport_hash: "'h1'" }),
      passenger("'adult'", 'NULL', { passport_number_enc: "'v1:k1:a:b:d'", passport_hash: "'h1'" })], ''],
    ['positive amount marked as refund', 'chk_payments_refund_sign', [CUSTOMER, SALE, ORIGINAL, payment('50', 'true')], ''],
    ['negative amount not marked as refund', 'chk_payments_refund_sign', [CUSTOMER, SALE, ORIGINAL, payment('-50', 'false')], ''],
    ['zero payment', 'chk_payments_refund_sign', [CUSTOMER, SALE, payment('0', 'false')], ''],
    ['payment method "crypto"', 'chk_payments_method', [CUSTOMER, SALE, payment('10', 'false', "'crypto'")], ''],
    ['payment currency "etb"', 'chk_payments_currency', [CUSTOMER, SALE, payment('10', 'false', "'CASH'", "'etb'")], ''],
    ['Telegram chat with an unknown status', 'chk_telegram_chats_status', [`INSERT INTO telegram_chats (id, chat_id, status, updated_at) VALUES (gen_random_uuid(), 1, 'weird', now())`], ''],
    ['notification with negative attempts', 'chk_notifications_attempts', [`INSERT INTO notifications (id, type, body, attempts, updated_at) VALUES (gen_random_uuid(),'THANK_YOU','b',-1, now())`], ''],
  ];

  it.each(cases)('rejects: %s', async (_name, constraint, steps) => {
    const err = await attempt(async (sql) => {
      for (const s of steps) await sql(s as string);
    });
    expect(err).not.toBeNull();
    expect(err).toContain(constraint);
  });

  // ───────── relationships ─────────
  it('refuses to delete a sale that has payments (financial rows are protected)', async () => {
    const err = await attempt(async (sql) => {
      await sql(CUSTOMER);
      await sql(SALE);
      await sql(ORIGINAL);
      await sql(`DELETE FROM sales WHERE id = '00000000-0000-4000-8000-000000000021'`);
    });
    expect(err).toContain('payments_sale_id_fkey');
  });

  it('rejects an incoming message for a customer that does not exist', async () => {
    const err = await attempt(async (sql) => {
      await sql(`INSERT INTO incoming_messages (id, chat_id, customer_id, text) VALUES (gen_random_uuid(), 1, '00000000-0000-4000-8000-0000000000ff', 'x')`);
    });
    expect(err).toContain('incoming_messages_customer_id_fkey');
  });

  it('deleting a customer removes their incoming messages (no orphans)', async () => {
    let remaining = -1;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(CUSTOMER);
        await tx.$executeRawUnsafe(`INSERT INTO incoming_messages (id, chat_id, customer_id, text) VALUES (gen_random_uuid(), 1, '00000000-0000-4000-8000-000000000001', 'x')`);
        await tx.$executeRawUnsafe(`DELETE FROM customers WHERE id = '00000000-0000-4000-8000-000000000001'`);
        remaining = ((await tx.$queryRawUnsafe(`SELECT count(*)::int n FROM incoming_messages WHERE customer_id = '00000000-0000-4000-8000-000000000001'`)) as any[])[0].n;
        throw new Rollback();
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });
    expect(remaining).toBe(0);
  });

  it('deleting a message template keeps the notifications that used it', async () => {
    let still = -1;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`INSERT INTO message_templates (id, type, name, body, updated_at) VALUES ('00000000-0000-4000-8000-0000000000a1','THANK_YOU','t','b', now())`);
        await tx.$executeRawUnsafe(`INSERT INTO notifications (id, type, body, template_id, updated_at) VALUES ('00000000-0000-4000-8000-0000000000a2','THANK_YOU','b','00000000-0000-4000-8000-0000000000a1', now())`);
        await tx.$executeRawUnsafe(`DELETE FROM message_templates WHERE id = '00000000-0000-4000-8000-0000000000a1'`);
        still = ((await tx.$queryRawUnsafe(`SELECT count(*)::int n FROM notifications WHERE id = '00000000-0000-4000-8000-0000000000a2' AND template_id IS NULL`)) as any[])[0].n;
        throw new Rollback();
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });
    expect(still).toBe(1);
  });
});
