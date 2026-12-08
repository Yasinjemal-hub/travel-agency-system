/*
 * Walkthrough helper: issues one Telegram registration link token in the ISOLATED walkthrough database, the same way
 * the bot's /start does (only the sha-256 hash is stored). Run with cwd = apps/api (for @prisma/client and .env).
 *   E2E_DB_NAME   database name to use (default travel_agency_bench_p48); refused if it equals the .env database.
 *   E2E_DATABASE_URL   full URL of that database instead (another server); its name must contain "bench" or "tmp".
 *   argv[2]       a tag used for the Telegram first/last name and username.
 * Prints the raw token on stdout.
 */
const fs = require('node:fs');
const crypto = require('node:crypto');
const dotenv = require('dotenv');
const { PrismaClient } = require('@prisma/client');

const devUrl = new URL(process.env.E2E_DATABASE_URL || dotenv.parse(fs.readFileSync('.env')).DATABASE_URL);
if (process.env.E2E_DATABASE_URL && !/bench|tmp/i.test(devUrl.pathname)) {
  console.error('Refusing: the E2E_DATABASE_URL database name must contain "bench" or "tmp"');
  process.exit(2);
}
const dbName = process.env.E2E_DATABASE_URL ? devUrl.pathname.slice(1) : process.env.E2E_DB_NAME || 'travel_agency_bench_p48';
if (!process.env.E2E_DATABASE_URL && dbName === devUrl.pathname.replace(/^\//, '')) {
  console.error(`Refusing: ${dbName} is the development database from .env`);
  process.exit(2);
}
const url = new URL(devUrl.toString());
url.pathname = '/' + dbName;

const tag = process.argv[2] || 'walkthrough';
const token = crypto.randomBytes(32).toString('base64url');
const tokenHash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
const tgId = BigInt(9_000_000_000 + Math.floor(Math.random() * 999_999_999));

const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });
prisma.telegramRegistrationToken
  .create({ data: { tokenHash, telegramUserId: tgId, chatId: tgId, username: `${tag}_tg`, firstName: 'Portal', lastName: tag, expiresAt: new Date(Date.now() + 30 * 60_000) } })
  .then(() => process.stdout.write(token))
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
