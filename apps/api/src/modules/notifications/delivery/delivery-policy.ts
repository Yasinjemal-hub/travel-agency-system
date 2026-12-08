import { ProviderError } from '../../integrations/common/provider-error';

/** Maximum attempts: a customer's receipt is worth retrying longer than a staff ping. */
export const MAX_ATTEMPTS_STAFF = 5;
/** TG-09: customer messages are retried automatically up to 3 attempts in total, with backoff; then manual retry. */
export const MAX_ATTEMPTS_CUSTOMER = 3;
/** A claim older than this is a crashed worker's: it may be taken over. */
export const STUCK_CLAIM_MS = 10 * 60_000;
const BASE_MS = 60_000;
const CAP_MS = 6 * 3_600_000;

/** Exponential backoff after the n-th failed attempt: 2, 4, 8, 16 ... minutes, capped at 6 hours, plus up to `jitter` extra. */
export function backoffWithJitter(attempt: number, random: () => number = Math.random, jitter = 0.2): number {
  const base = Math.min(2 ** Math.max(1, attempt) * BASE_MS, CAP_MS);
  return Math.round(base * (1 + jitter * random()));
}

export type RetryDecision =
  | { action: 'retry'; at: Date }
  | { action: 'fail'; reason: 'FINAL_ERROR' | 'MAX_ATTEMPTS' };

/**
 * One place decides what a failure means:
 *   PERMANENT / RECIPIENT_UNREACHABLE -> fail now (retrying cannot help)
 *   RATE_LIMITED                      -> retry when the provider says (never earlier than the normal backoff floor of 1 s)
 *   TRANSIENT                         -> exponential backoff with jitter
 * After `maxAttempts` the message is a dead letter (FAILED), kept for an operator.
 */
export function decideRetry(err: ProviderError, attempts: number, maxAttempts: number, now: Date, random: () => number = Math.random): RetryDecision {
  if (err.isFinal) return { action: 'fail', reason: 'FINAL_ERROR' };
  if (attempts >= maxAttempts) return { action: 'fail', reason: 'MAX_ATTEMPTS' };
  const wait = err.kind === 'RATE_LIMITED' && err.retryAfterMs !== undefined ? Math.max(1000, err.retryAfterMs) : backoffWithJitter(attempts, random);
  return { action: 'retry', at: new Date(now.getTime() + wait) };
}

/** Spaces out sends: at least `perKeyMs` between two sends to the same recipient and `globalMs` between any two. */
export class Throttle {
  private readonly last = new Map<string, number>();
  private lastAny = 0;

  constructor(
    private readonly perKeyMs: number,
    private readonly globalMs: number,
    private readonly clock: () => number = Date.now,
    private readonly sleeper: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Waits as long as needed, then records the send. */
  async acquire(key: string): Promise<number> {
    const now = this.clock();
    const wait = Math.max(0, (this.last.get(key) ?? 0) + this.perKeyMs - now, this.lastAny + this.globalMs - now);
    if (wait > 0) await this.sleeper(wait);
    const at = this.clock();
    this.last.set(key, at);
    this.lastAny = at;
    if (this.last.size > 5000) this.last.clear(); // bounded memory
    return wait;
  }
}

/**
 * Stops hammering a provider that is down: after `threshold` consecutive TRANSIENT failures the circuit opens for
 * `coolDownMs`; deliveries simply stay queued. Any success closes it.
 */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly threshold = 5,
    private readonly coolDownMs = 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  get isOpen() {
    return this.clock() < this.openUntil;
  }

  onSuccess() {
    this.failures = 0;
    this.openUntil = 0;
  }

  /** Only infrastructure trouble counts: a blocked recipient says nothing about the provider's health. */
  onFailure(err: ProviderError) {
    if (err.kind !== 'TRANSIENT' && err.kind !== 'RATE_LIMITED') return;
    if (++this.failures >= this.threshold) this.openUntil = this.clock() + this.coolDownMs;
  }
}
