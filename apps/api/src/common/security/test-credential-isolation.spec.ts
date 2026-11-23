import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { loadIntegrationsConfig } from '../../modules/integrations/common/integrations.config';

/**
 * Tests never run with real credentials (test/jest-env.setup.ts). This proves it against the developer's actual
 * apps/api/.env when one exists: no secret from it reaches the test process, even through ConfigModule (which is how
 * the full application loads .env). Values are only compared, never printed.
 */
const SENSITIVE = [
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'EMAIL_PASSWORD', 'SMTP_PASSWORD', 'EMAIL_USERNAME', 'SMTP_USER',
  'EMAIL_HOST', 'SMTP_HOST', 'EMAIL_ALLOWED_RECIPIENTS', 'JWT_SECRET', 'PASSPORT_ENCRYPTION_KEY', 'PASSPORT_INDEX_KEY', 'DATABASE_URL',
];
const envFile = join(__dirname, '..', '..', '..', '.env');
const real: Record<string, string> = existsSync(envFile) ? parse(readFileSync(envFile)) : {};
const leaked = (get: (k: string) => string | undefined) =>
  SENSITIVE.filter((k) => !!real[k] && get(k) === real[k]); // names only: a value is never put in an assertion message

describe('tests never use real credentials', () => {
  it('no sensitive value from apps/api/.env is present in the test process', () => {
    expect(leaked((k) => process.env[k])).toEqual([]);
  });

  it('booting ConfigModule the way the app does (it reads .env) still yields only the safe test values', async () => {
    const mod = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true })] }).compile();
    const config = mod.get(ConfigService);
    expect(leaked((k) => config.get<string>(k))).toEqual([]);
    expect(leaked((k) => process.env[k])).toEqual([]);
    await mod.close();
  });

  it('Telegram and e-mail are off by default under test; the development database is unreachable', () => {
    const cfg = loadIntegrationsConfig(process.env);
    expect(cfg.telegram.enabled).toBe(false);
    expect(cfg.smtp.enabled).toBe(false);
    expect(process.env.DATABASE_URL).toBe(process.env.BENCH_DATABASE_URL || 'postgresql://no-database-in-tests@127.0.0.1:1/none');
  });
});
