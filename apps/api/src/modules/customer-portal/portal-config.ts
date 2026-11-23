import { createHash } from 'crypto';

/** Minutes a personal registration link stays valid (default 30, allowed 5 minutes to 24 hours). */
export const registrationTtlMinutes = (env: NodeJS.ProcessEnv = process.env): number => {
  const n = Number(env.TELEGRAM_REGISTRATION_TTL_MINUTES);
  return Number.isFinite(n) && n >= 5 && n <= 60 * 24 ? n : 30;
};

/** Public address of the React app, used in links sent through Telegram. */
export const portalBaseUrl = (env: NodeJS.ProcessEnv = process.env): string =>
  (env.PORTAL_BASE_URL || env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');

export const registrationUrl = (token: string, env: NodeJS.ProcessEnv = process.env) => `${portalBaseUrl(env)}/register/telegram/${token}`;
export const portalLoginUrl = (env: NodeJS.ProcessEnv = process.env) => `${portalBaseUrl(env)}/portal/login`;

export const CUSTOMER_JWT_AUDIENCE = 'customer-portal';
export const CUSTOMER_JWT_ISSUER = 'travel-agency-api';

/**
 * Signing key for customer tokens. Deliberately different from the staff key, so a customer token can never verify as a
 * staff token (and vice versa) even if an audience check were ever removed. CUSTOMER_JWT_SECRET wins when set; otherwise
 * a key is derived from JWT_SECRET with a fixed label.
 */
export const customerJwtSecret = (env: NodeJS.ProcessEnv = process.env): string => {
  if (env.CUSTOMER_JWT_SECRET && env.CUSTOMER_JWT_SECRET.length >= 32) return env.CUSTOMER_JWT_SECRET;
  const base = env.JWT_SECRET;
  if (!base) throw new Error('JWT_SECRET is not configured');
  return createHash('sha256').update(`customer-portal:v1:${base}`).digest('hex');
};
