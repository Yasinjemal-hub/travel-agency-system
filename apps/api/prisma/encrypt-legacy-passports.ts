/**
 * One-off: encrypts plaintext passport numbers left in passengers.passport_no, then blanks them.
 * Run between the two passenger migrations, only if the second one refuses to drop the column:
 *
 *   npm run db:encrypt-passports        (needs PASSPORT_ENCRYPTION_KEY and PASSPORT_INDEX_KEY)
 *
 * Idempotent, one transaction per row, never prints a passport number. Rows it cannot convert
 * (invalid number, duplicate passport in one sale) are listed by passenger id and left untouched.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PassportCryptoService } from '../src/common/crypto/passport-crypto.service';

const PASSPORT = /^[A-Z0-9]{5,20}$/;

async function main() {
  const crypto = new PassportCryptoService({ get: (n) => process.env[n] });
  const prisma = new PrismaClient();
  const column = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'passengers' AND column_name = 'passport_no'`;
  if (column[0].n === 0) {
    console.log('passengers.passport_no no longer exists: nothing to encrypt.');
    await prisma.$disconnect();
    return;
  }
  const rows = await prisma.$queryRaw<Array<{ id: string; sale_id: string; passport_no: string }>>`
    SELECT id, sale_id, passport_no FROM passengers WHERE passport_no IS NOT NULL ORDER BY created_at`;

  let done = 0;
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const row of rows) {
    const number = crypto.normalize(row.passport_no);
    if (!PASSPORT.test(number)) {
      skipped.push({ id: row.id, reason: 'not a valid passport number (5-20 letters/digits)' });
      continue;
    }
    try {
      await prisma.$executeRaw`
        UPDATE passengers
        SET passport_number_enc = ${crypto.encrypt(number, row.id)}, passport_hash = ${crypto.index(number, row.sale_id)}, passport_no = NULL
        WHERE id = ${row.id}::uuid AND passport_no IS NOT NULL`;
      done++;
    } catch (e: any) {
      skipped.push({ id: row.id, reason: /uq_passengers_sale_passport|unique/i.test(String(e.message)) ? 'same passport already on another passenger of this sale' : 'database error' });
    }
  }
  console.log(`Encrypted ${done} of ${rows.length} passport number(s).`);
  for (const s of skipped) console.log(`  skipped passenger ${s.id}: ${s.reason}`);
  await prisma.$disconnect();
  if (skipped.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error('Failed:', e instanceof Error ? e.message : 'unknown error');
  process.exit(1);
});
