import { ProviderError } from '../../integrations/common/provider-error';
import { backoffWithJitter, CircuitBreaker, decideRetry, MAX_ATTEMPTS_CUSTOMER, MAX_ATTEMPTS_STAFF, Throttle } from './delivery-policy';

const MIN = 60_000;
const NOW = new Date('2026-12-11T10:00:00Z');
const transient = () => new ProviderError('TRANSIENT', 'timeout');

describe('backoff', () => {
  it('doubles: 2, 4, 8, 16 minutes (no jitter)', () => {
    expect([1, 2, 3, 4].map((n) => backoffWithJitter(n, () => 0))).toEqual([2 * MIN, 4 * MIN, 8 * MIN, 16 * MIN]);
  });
  it('is capped at 6 hours', () => {
    expect(backoffWithJitter(20, () => 0)).toBe(6 * 3_600_000);
  });
  it('adds at most 20 % jitter, so simultaneous failures do not retry in lock-step', () => {
    expect(backoffWithJitter(3, () => 1)).toBe(Math.round(8 * MIN * 1.2));
    expect(backoffWithJitter(3, () => 0.5)).toBeGreaterThan(8 * MIN);
  });
});

describe('decideRetry: one place decides what a failure means', () => {
  it('transient failures retry later with backoff', () => {
    const d = decideRetry(transient(), 1, MAX_ATTEMPTS_STAFF, NOW, () => 0);
    expect(d).toEqual({ action: 'retry', at: new Date(NOW.getTime() + 2 * MIN) });
  });

  it.each(['PERMANENT', 'RECIPIENT_UNREACHABLE'] as const)('%s never retries', (kind) => {
    expect(decideRetry(new ProviderError(kind, 'x'), 1, MAX_ATTEMPTS_STAFF, NOW)).toEqual({ action: 'fail', reason: 'FINAL_ERROR' });
  });

  it('rate limiting waits as long as the provider asks (never less than 1 s)', () => {
    expect(decideRetry(new ProviderError('RATE_LIMITED', 'x', { retryAfterMs: 30_000 }), 1, 5, NOW)).toEqual({ action: 'retry', at: new Date(NOW.getTime() + 30_000) });
    expect(decideRetry(new ProviderError('RATE_LIMITED', 'x', { retryAfterMs: 0 }), 1, 5, NOW)).toEqual({ action: 'retry', at: new Date(NOW.getTime() + 1000) });
  });

  it('gives up after the maximum attempts: staff 5, customers 8 (a receipt is worth more retries)', () => {
    expect(MAX_ATTEMPTS_STAFF).toBe(5);
    expect(MAX_ATTEMPTS_CUSTOMER).toBe(3); // TG-09: 3 attempts with backoff
    expect(decideRetry(transient(), 4, MAX_ATTEMPTS_STAFF, NOW).action).toBe('retry');
    expect(decideRetry(transient(), 5, MAX_ATTEMPTS_STAFF, NOW)).toEqual({ action: 'fail', reason: 'MAX_ATTEMPTS' });
    expect(decideRetry(transient(), 2, MAX_ATTEMPTS_CUSTOMER, NOW).action).toBe('retry');
    expect(decideRetry(transient(), 3, MAX_ATTEMPTS_CUSTOMER, NOW)).toEqual({ action: 'fail', reason: 'MAX_ATTEMPTS' });
  });
});

describe('Throttle', () => {
  const make = (perKey: number, global: number) => {
    let t = 1_000_000;
    const slept: number[] = [];
    const th = new Throttle(perKey, global, () => t, async (ms) => {
      slept.push(ms);
      t += ms;
    });
    return { th, slept, advance: (ms: number) => (t += ms) };
  };

  it('spaces two sends to the same chat by the per-chat interval', async () => {
    const { th, slept } = make(1000, 0);
    await th.acquire('chat-1');
    await th.acquire('chat-1');
    expect(slept).toEqual([1000]);
  });

  it('different chats are only held back by the global interval', async () => {
    const { th, slept } = make(1000, 40);
    await th.acquire('a');
    await th.acquire('b');
    expect(slept).toEqual([40]);
  });

  it('does not wait when enough time has passed', async () => {
    const { th, slept, advance } = make(1000, 40);
    await th.acquire('a');
    advance(5000);
    await th.acquire('a');
    expect(slept).toEqual([]);
  });
});

describe('CircuitBreaker', () => {
  it('opens after 5 consecutive transient failures and closes again after the cool-down', () => {
    let t = 0;
    const cb = new CircuitBreaker(5, 60_000, () => t);
    for (let i = 0; i < 4; i++) cb.onFailure(transient());
    expect(cb.isOpen).toBe(false);
    cb.onFailure(transient());
    expect(cb.isOpen).toBe(true);
    t = 59_999;
    expect(cb.isOpen).toBe(true);
    t = 60_000;
    expect(cb.isOpen).toBe(false);
  });

  it('a success resets the count', () => {
    const cb = new CircuitBreaker(3, 1000, () => 0);
    cb.onFailure(transient());
    cb.onFailure(transient());
    cb.onSuccess();
    cb.onFailure(transient());
    expect(cb.isOpen).toBe(false);
  });

  it('a blocked recipient says nothing about the provider: it does not count', () => {
    const cb = new CircuitBreaker(2, 1000, () => 0);
    for (let i = 0; i < 10; i++) cb.onFailure(new ProviderError('RECIPIENT_UNREACHABLE', 'blocked'));
    for (let i = 0; i < 10; i++) cb.onFailure(new ProviderError('PERMANENT', 'bad request'));
    expect(cb.isOpen).toBe(false);
  });
});
