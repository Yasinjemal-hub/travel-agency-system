/**
 * One-off: moves customer passport numbers out of plaintext.
 *
 *   1. customers.passport_no (plaintext)  ->  passport_no_enc (AES-256-GCM, bound to the row) + passport_hash (search),
 *      then blanks the plaintext. One transaction per row, resumable, idempotent.
 *   2. audit_logs: removes passport numbers that earlier versions copied into the before/after snapshots.
 *
 * Run it BETWEEN the two customer-passport migrations, once per database:
 *
 *   npm run db:encrypt-customer-passports        (needs PASSPORT_ENCRYPTION_KEY and PASSPORT_INDEX_KEY)
 *
 * The second migration refuses to drop the plaintext column while any plaintext is left, so this order cannot lose data.
 * It never prints a passport number: only counts, and customer ids for rows it could not convert.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PassportCryptoService } from '../src/common/crypto/passport-crypto.service';

const SCOPE = 'customers'; // must equal CUSTOMER_PASSPORT_SCOPE in CustomersService

/** Keys that held a customer passport in audit snapshots (passengers' masked "*****1234" values are already safe). */
const AUDIT_KEYS = new Set(['passportNo', 'passport_no']);

function scrub(json: string | null): { text: string | null; changed: boolean } {
  if (!json) return { text: json, changed: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { text: json, changed: false };
  }
  let changed = false;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, val]) => {
          if (AUDIT_KEYS.has(k) && typeof val === 'string' && val !== '[REDACTED]' && !val.startsWith('*')) {
            changed = true;
            return [k, '[REDACTED]'];
          }
          return [k, walk(val)];
        }),
      );
    }
    return v;
  };
  const out = walk(parsed);
  return { text: changed ? JSON.stringify(out) : json, changed };
}

async function main() {
  const crypto = new PassportCryptoService({ get: (n) => process.env[n] });
  const prisma = new PrismaClient();

  // ── 1. the customers table ──
  const column = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'passport_no'`;
  let encrypted = 0;
  let blanked = 0;
  const failed: string[] = [];
  if (column[0].n === 0) {
    console.log('customers.passport_no no longer exists: nothing to encrypt.');
  } else {
    // Batches of BATCH rows, one transaction each (per-row transactions would take hours on a large table).
    // A batch that fails is retried row by row, so one bad row never blocks the rest and is reported by id.
    const BATCH = 1000;
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await prisma.$queryRaw<Array<{ id: string; passport_no: string }>>`
        SELECT id, passport_no FROM customers
        WHERE passport_no IS NOT NULL AND btrim(passport_no) <> '' AND passport_no_enc IS NULL AND id > ${after}::uuid
        ORDER BY id LIMIT ${BATCH}`;
      if (!rows.length) break;
      after = rows[rows.length - 1].id;
      const convert = async (batch: typeof rows) => {
        const prepared = batch.map((r) => {
          const n = crypto.normalize(r.passport_no);
          return { id: r.id, enc: crypto.encrypt(n, r.id), hash: crypto.index(n, SCOPE) };
        });
        await prisma.$executeRaw`
          UPDATE customers c SET passport_no_enc = v.enc, passport_hash = v.hash, passport_no = NULL
          FROM unnest(${prepared.map((r) => r.id)}::uuid[], ${prepared.map((r) => r.enc)}::text[], ${prepared.map((r) => r.hash)}::text[]) AS v(id, enc, hash)
          WHERE c.id = v.id AND c.passport_no_enc IS NULL`;
        encrypted += batch.length;
      };
      try {
        await prisma.$transaction(async () => convert(rows), { timeout: 120_000 });
      } catch {
        for (const r of rows) {
          try {
            await convert([r]);
          } catch {
            failed.push(r.id);
          }
        }
      }
    }
    // rows that were encrypted by an earlier run but still carry the plaintext
    blanked = Number(await prisma.$executeRaw`UPDATE customers SET passport_no = NULL WHERE passport_no IS NOT NULL AND passport_no_enc IS NOT NULL`);
    blanked += encrypted;
    // empty strings carry no number: clear them so the column can be dropped cleanly
    await prisma.$executeRaw`UPDATE customers SET passport_no = NULL WHERE passport_no IS NOT NULL AND btrim(passport_no) = ''`;
    console.log(`customers: ${encrypted} passport number(s) encrypted, ${blanked} plaintext value(s) removed.`);
    if (failed.length) console.log(`NOT converted (left untouched, fix and re-run): ${failed.join(', ')}`);
  }

  // ── 2. the audit trail ──
  const audits = await prisma.$queryRaw<Array<{ id: string; before: string | null; after: string | null }>>`
    SELECT id, before, after FROM audit_logs WHERE before ILIKE '%passport%' OR after ILIKE '%passport%'`;
  let scrubbed = 0;
  for (const a of audits) {
    const b = scrub(a.before);
    const f = scrub(a.after);
    if (b.changed || f.changed) {
      await prisma.$executeRaw`UPDATE audit_logs SET before = ${b.text}, after = ${f.text} WHERE id = ${a.id}::uuid`;
      scrubbed++;
    }
  }
  console.log(`audit_logs: passport numbers removed from ${scrubbed} entr${scrubbed === 1 ? 'y' : 'ies'}.`);

  await prisma.$disconnect();
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
