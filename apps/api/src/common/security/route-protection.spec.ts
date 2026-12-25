import 'reflect-metadata';
import { randomBytes } from 'crypto';
import { Test } from '@nestjs/testing';
import { ModulesContainer } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { PermissionsGuard } from '../guards/permissions.guard';
import { PERMISSION_CHECK_KEY } from '../decorators/require-permission.decorator';
import { CustomerJwtGuard } from '../../modules/customer-portal/customer-jwt.guard';
import { TelegramBotGuard } from '../../modules/telegram-chats/telegram-bot.guard';
import { TelegramWebhookGuard } from '../../modules/integrations/telegram/telegram-webhook.controller';

/**
 * A guard against forgetting a guard. Every HTTP route in the application is listed with how it is protected, and the
 * test fails when:
 *   - a route has no authentication and is not on the reviewed PUBLIC list below, or
 *   - a route authenticated only by login has no permission requirement and is not on the reviewed SELF-SERVICE list.
 * Adding a route therefore forces a decision about who may call it.
 */

/** Reachable without a login. Each entry says what protects it instead. */
const PUBLIC: Record<string, string> = {
  'POST auth/login': 'credentials + per-IP rate limit + account lockout',
  'POST auth/refresh': 'a valid refresh token (hashed at rest) + per-IP rate limit',
  'GET health': 'no data: liveness / database ping only',
  'POST integrations/telegram/webhook': 'Telegram secret-token header (constant time); fails closed unless webhook mode is on',
  'POST telegram-chats/verify': 'bot shared secret (TelegramBotGuard); fails closed without it',
  'PATCH telegram-chats/profile': 'bot shared secret (TelegramBotGuard); fails closed without it',
  'GET register/telegram/:token': 'unguessable single-use registration token (hashed at rest, expiring) + per-IP rate limit; reveals only the Telegram display name',
  'POST register/telegram/:token': 'unguessable single-use registration token consumed atomically + per-IP rate limit + validation; Telegram identity comes from the token, never the body',
  'GET public/agency': 'agency name and phone only + per-IP rate limit',
  'GET public/airports': 'airport codes and names only + per-IP rate limit',
  'POST public/inquiries': 'per-IP and per-phone limits + validation + admin switch; never says whether a phone is known (CR-001)',
  'POST public/inquiries/track': 'unguessable link code (hashed at rest, 90 days) + per-IP rate limit; shows that one inquiry, no profile data (CR-001)',
  'POST portal/auth/login': 'customer credentials + per-IP rate limit + account lockout',
  'POST portal/auth/refresh': 'a valid customer refresh token (hashed at rest, rotated) + per-IP rate limit',
  'POST portal/auth/logout': 'the customer refresh cookie only; revokes that session',
};

/** Customer portal routes: authenticated by the CUSTOMER guard only (never the staff JwtAuthGuard); they read the caller's own rows. */
const CUSTOMER_PORTAL = new Set([
  'GET portal/me',
  'GET portal/trips',
  'PATCH portal/me',
  'PATCH portal/me/preferences',
  // Dashboard & Bookings
  'GET portal/dashboard',
  'GET portal/bookings',
  'GET portal/bookings/:id',
  'POST portal/bookings/:id/request',
  // Inquiries & Passengers & Payments
  'GET portal/inquiries',
  'GET portal/passengers',
  'GET portal/payments',
  // Notifications
  'GET portal/notifications',
  'PATCH portal/notifications/:id/read',
  // Support cases (reviewed Phase 4.8): every query is scoped by the token's customerId; internal notes filtered in the query.
  'GET portal/support-cases',
  'GET portal/support-cases/:id',
  'POST portal/support-cases',
  'POST portal/support-cases/:id/reply',
  // Conversations (reviewed Phase 4.8): list/get/send scoped by customerId; the per-conversation stream checks ownership
  // before it opens (portal-conversations.controller.spec.ts); the customer stream filters by customerId.
  'GET portal/conversations',
  'GET portal/conversations/:id',
  'GET portal/conversations/:id/stream',
  'GET portal/conversations/stream',
  'POST portal/conversations',
  'POST portal/conversations/:id/messages',
]);

/** Logged in, but no role permission: each acts only on the caller's OWN data (the id comes from the token). */
const SELF_SERVICE = new Set([
  'POST auth/logout',
  'POST auth/change-password',
  'GET auth/me',
  'GET notifications',
  'PATCH notifications/read-all',
  'GET notifications/:id',
  'PATCH notifications/:id/read',
  'DELETE notifications/:id',
  'GET notifications/preferences',
  'PATCH notifications/preferences',
  'PUT notifications/preferences',
  'POST notifications/preferences/telegram-link',
  'DELETE notifications/preferences/telegram-link',
]);

interface RouteInfo {
  key: string;
  authenticated: boolean;
  customerAuth: boolean;
  permissioned: boolean;
  otherGuards: string[];
}

const METHODS: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH', 5: 'ALL', 6: 'OPTIONS', 7: 'HEAD' };
const joinPath = (...parts: unknown[]) => parts.flat().filter((p) => typeof p === 'string' && p).map((p) => String(p).replace(/^\/|\/$/g, '')).filter(Boolean).join('/');

async function collectRoutes(): Promise<RouteInfo[]> {
  process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
  process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
  process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
  const { AppModule } = await import('../../app.module');
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({ $connect: async () => undefined, $disconnect: async () => undefined })
    .compile();

  const routes: RouteInfo[] = [];
  for (const m of mod.get(ModulesContainer).values()) {
    for (const wrapper of m.controllers.values()) {
      const cls = wrapper.metatype as Function | null;
      if (!cls) continue;
      const base = Reflect.getMetadata('path', cls);
      const classGuards: Function[] = Reflect.getMetadata('__guards__', cls) ?? [];
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const handler = (cls.prototype as any)[name];
        const method = Reflect.getMetadata('method', handler);
        if (method === undefined) continue;
        const guards: Function[] = [...classGuards, ...(Reflect.getMetadata('__guards__', handler) ?? [])];
        const paths: string[] = [].concat(Reflect.getMetadata('path', handler) ?? '');
        for (const p of paths) {
          routes.push({
            key: `${METHODS[method]} ${joinPath(base, p)}`,
            authenticated: guards.includes(JwtAuthGuard),
            customerAuth: guards.includes(CustomerJwtGuard),
            permissioned: guards.includes(PermissionsGuard) && !!Reflect.getMetadata(PERMISSION_CHECK_KEY, handler) || (guards.includes(PermissionsGuard) && !!Reflect.getMetadata(PERMISSION_CHECK_KEY, cls)),
            otherGuards: guards.filter((g) => g === TelegramBotGuard || g === TelegramWebhookGuard).map((g) => g.name),
          });
        }
      }
    }
  }
  await mod.close();
  return routes;
}

describe('every route is deliberately protected', () => {
  let routes: RouteInfo[];
  beforeAll(async () => {
    routes = await collectRoutes();
  }, 120_000);

  it('finds the application\'s routes (the check itself works)', () => {
    expect(routes.length).toBeGreaterThan(60);
    for (const key of ['POST auth/login', 'GET customers', 'POST sales/:saleId/payments', 'POST support-cases', 'GET integrations/status']) {
      expect(routes.map((r) => r.key)).toContain(key);
    }
  });

  it('no route is reachable without authentication unless it is on the reviewed public list', () => {
    const open = routes.filter((r) => !r.authenticated && !r.customerAuth).map((r) => r.key);
    const unexpected = open.filter((k) => !(k in PUBLIC));
    expect(unexpected).toEqual([]);
  });

  it('customer portal routes use only the customer guard and are on the reviewed list; staff routes never use it', () => {
    const customer = routes.filter((r) => r.customerAuth);
    expect(customer.map((r) => r.key).sort()).toEqual([...CUSTOMER_PORTAL].sort());
    for (const r of customer) expect([r.key, r.authenticated]).toEqual([r.key, false]);
  });

  it('every public route is accounted for, still exists, and (where it relies on a secret) has that guard', () => {
    const keys = new Set(routes.map((r) => r.key));
    for (const k of Object.keys(PUBLIC)) expect([k, keys.has(k)]).toEqual([k, true]);
    const hooks = routes.filter((r) => ['POST integrations/telegram/webhook', 'POST telegram-chats/verify', 'PATCH telegram-chats/profile'].includes(r.key));
    expect(hooks).toHaveLength(3);
    for (const r of hooks) expect([r.key, r.otherGuards.length]).toEqual([r.key, 1]);
  });

  it('every authenticated route also requires a role permission, unless it only touches the caller\'s own data', () => {
    const needPermission = routes.filter((r) => r.authenticated && !r.permissioned && !SELF_SERVICE.has(r.key)).map((r) => r.key);
    expect(needPermission).toEqual([]);
  });

  it('the self-service list contains no stale entries', () => {
    const keys = new Set(routes.map((r) => r.key));
    for (const k of SELF_SERVICE) expect([k, keys.has(k)]).toEqual([k, true]);
  });
});
