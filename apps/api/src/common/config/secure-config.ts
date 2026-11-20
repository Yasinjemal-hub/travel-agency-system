/**
 * Startup checks for settings that, if weak, quietly make the whole system insecure. Pure (takes the environment as a
 * map), so it is unit-tested. In production a problem STOPS the boot; elsewhere it is only reported.
 */
export type Env = Record<string, string | undefined>;

/** Values people leave in from examples and tutorials. */
const PLACEHOLDER = /(change[-_ ]?me|replace[-_ ]?(me|in)|supersecret|your[-_ ]?(secret|key)|example|default|password|secret[-_ ]?key|todo|xxxx|1234567)/i;

export interface ConfigProblem {
  setting: string;
  problem: string;
}

/** Distinct characters: "aaaaaaaa..." and "abababab..." are long but guessable. */
const distinctChars = (s: string) => new Set(s).size;

export function checkSecureConfig(env: Env): ConfigProblem[] {
  const problems: ConfigProblem[] = [];
  const add = (setting: string, problem: string) => problems.push({ setting, problem });

  const jwt = env.JWT_SECRET ?? '';
  if (!jwt) add('JWT_SECRET', 'is not set');
  else {
    if (jwt.length < 32) add('JWT_SECRET', 'must be at least 32 characters (use 64 random bytes)');
    else if (distinctChars(jwt) < 10) add('JWT_SECRET', 'is too repetitive to be random');
    if (PLACEHOLDER.test(jwt)) add('JWT_SECRET', 'looks like a placeholder from an example; generate a random one');
  }

  const db = env.DATABASE_URL ?? '';
  if (!db) add('DATABASE_URL', 'is not set');
  else {
    try {
      const u = new URL(db);
      const pw = decodeURIComponent(u.password);
      if (!pw) add('DATABASE_URL', 'has no database password');
      else if (/^(postgres|password|admin|root|postgrespassword|123456|changeme)$/i.test(pw) || pw.length < 12) add('DATABASE_URL', 'uses a weak database password (at least 12 characters, not a default)');
    } catch {
      add('DATABASE_URL', 'is not a valid connection URL');
    }
  }

  const front = env.FRONTEND_URL ?? '';
  if (!/^https:\/\//i.test(front)) add('FRONTEND_URL', 'must be an https:// address in production (cookies are marked Secure and CORS is limited to it)');

  const expiry = env.JWT_ACCESS_EXPIRY ?? '15m';
  const m = /^(\d+)(m|h|d)$/.exec(expiry);
  if (m) {
    const minutes = Number(m[1]) * (m[2] === 'm' ? 1 : m[2] === 'h' ? 60 : 1440);
    if (minutes > 60) add('JWT_ACCESS_EXPIRY', 'is longer than 1 hour: access tokens cannot be revoked, keep them short');
  }

  return problems;
}

/** Throws in production when anything above is wrong; returns the problems otherwise (to be logged). */
export function assertSecureConfig(env: Env): ConfigProblem[] {
  const problems = checkSecureConfig(env);
  if (env.NODE_ENV === 'production' && problems.length) {
    throw new Error(`Refusing to start: insecure configuration:\n - ${problems.map((p) => `${p.setting} ${p.problem}`).join('\n - ')}`);
  }
  return problems;
}

/**
 * TRUST_PROXY tells Express how many reverse proxies sit in front of the API, so request.ip is the real client and not the
 * proxy (the rate limiter and the audit log both depend on it). A number of hops, or a comma list of trusted addresses.
 * Never "true": that would let any client spoof its address with a header.
 */
export function parseTrustProxy(value: string | undefined): number | string[] | false {
  if (!value || value === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (value.toLowerCase() === 'true') throw new Error('TRUST_PROXY=true trusts every client-supplied address: use a number of proxy hops or a list of proxy IPs');
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}
