/**
 * Runs before EVERY test file (jest "setupFiles"), before any application module is loaded.
 *
 * Tests must never use real credentials or real services. The developer's apps/api/.env holds a real Telegram bot token,
 * real SMTP credentials, real encryption keys and the development DATABASE_URL; @nestjs/config (ConfigModule.forRoot)
 * and Prisma both read that file, but neither overwrites a variable that is already set. So every sensitive variable is
 * set here, explicitly, to a harmless test value, which wins over the .env file AND over anything inherited from the shell.
 *
 * - Telegram and e-mail are OFF unless a test builds its own (fake) configuration.
 * - Encryption keys and the JWT secret are random per test run.
 * - DATABASE_URL points at the disposable test database (BENCH_DATABASE_URL) when one is given, otherwise at an address
 *   where no database can answer: a test can never reach the development database by accident.
 */
import { randomBytes } from 'crypto';

const NO_DATABASE = 'postgresql://no-database-in-tests@127.0.0.1:1/none';

export const TEST_ENV: Readonly<Record<string, string>> = Object.freeze({
  // Telegram: no real bot
  TELEGRAM_MODE: 'off',
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_WEBHOOK_SECRET: '',
  TELEGRAM_WEBHOOK_URL: '',
  TELEGRAM_BOT_USERNAME: 'TestBot',
  // E-mail: no real mail server (EMAIL_* and the older SMTP_* names)
  EMAIL_PROVIDER: 'off',
  EMAIL_DELIVERY_MODE: '',
  EMAIL_ALLOWED_RECIPIENTS: '',
  EMAIL_HOST: '',
  EMAIL_PORT: '',
  EMAIL_SECURE: '',
  EMAIL_USERNAME: '',
  EMAIL_PASSWORD: '',
  EMAIL_FROM: '',
  EMAIL_FROM_NAME: '',
  SMTP_HOST: '',
  SMTP_PORT: '',
  SMTP_SECURE: '',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  SMTP_FROM: '',
  // Customer portal: closed, as in production by default; a test that covers it opens it itself
  CUSTOMER_PORTAL_ENABLED: 'false',
  // Secrets: random per run, never the developer's
  JWT_SECRET: randomBytes(32).toString('hex'),
  PASSPORT_ENCRYPTION_KEY_ID: 'test',
  PASSPORT_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSPORT_INDEX_KEY: randomBytes(32).toString('base64'),
  // Database: the disposable test database, or nothing at all
  DATABASE_URL: process.env.BENCH_DATABASE_URL || NO_DATABASE,
});

for (const [key, value] of Object.entries(TEST_ENV)) process.env[key] = value;
