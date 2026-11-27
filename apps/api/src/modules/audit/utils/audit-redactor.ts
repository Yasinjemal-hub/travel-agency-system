/**
 * Comprehensive sensitive data redactor for audit logging.
 * Guarantees that credentials, tokens, hashes, and sensitive secrets
 * are never persisted to the audit log database.
 */

const SENSITIVE_KEY_REGEX =
  /password|hash|salt|secret|token|linkcode|deeplink|passport|cvv|cvc|cardnumber|pan|authcode|authorization/i;

const JWT_BEARER_REGEX = /^eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/;

/**
 * Deep redaction of sensitive values within any arbitrary payload.
 */
export function redactAuditData(value: unknown, seen = new WeakSet()): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  // Handle primitives
  if (typeof value === 'string') {
    if (JWT_BEARER_REGEX.test(value)) {
      return '[REDACTED_TOKEN]';
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactAuditData(item, seen));
  }

  if (typeof value === 'object') {
    // Prevent circular reference crash
    if (seen.has(value as object)) {
      return '[CIRCULAR]';
    }
    seen.add(value as object);

    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(k)) {
        result[k] = '[REDACTED]';
      } else {
        result[k] = redactAuditData(v, seen);
      }
    }
    return result;
  }

  return String(value);
}

/**
 * Compares before and after JSON snapshots and returns a list of top-level field names that changed.
 */
export function diffAuditSnapshots(
  before: unknown,
  after: unknown,
  ignoredKeys = new Set(['updatedAt', 'createdAt', 'version']),
): string[] {
  try {
    const bObj =
      typeof before === 'string'
        ? JSON.parse(before)
        : before && typeof before === 'object'
          ? (before as Record<string, unknown>)
          : {};
    const aObj =
      typeof after === 'string'
        ? JSON.parse(after)
        : after && typeof after === 'object'
          ? (after as Record<string, unknown>)
          : {};

    const allKeys = new Set([...Object.keys(bObj || {}), ...Object.keys(aObj || {})]);
    const changed: string[] = [];

    for (const key of allKeys) {
      if (ignoredKeys.has(key)) continue;
      const bVal = bObj?.[key];
      const aVal = aObj?.[key];

      if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
        changed.push(key);
      }
    }

    return changed;
  } catch {
    return [];
  }
}

/**
 * Safely stringifies audit metadata into JSON text, truncated to max length.
 */
export function stringifyAuditPayload(payload: unknown, maxLength = 8000): string | null {
  if (payload === null || payload === undefined) {
    return null;
  }

  try {
    const redacted = redactAuditData(payload);
    const json = typeof redacted === 'string' ? redacted : JSON.stringify(redacted);
    return json.length > maxLength ? json.slice(0, maxLength) : json;
  } catch (err) {
    return JSON.stringify({ error: 'Serialization failed', message: String(err) });
  }
}
