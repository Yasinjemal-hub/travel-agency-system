import { JOB_POLICY, summarizeJobCounts } from './queue-stats';

describe('queue stats', () => {
  it('groups states per job and counts waiting = created + retry', () => {
    const out = summarizeJobCounts([
      { name: 'b.job', state: 'created', count: 2 },
      { name: 'b.job', state: 'retry', count: '1' },
      { name: 'b.job', state: 'active', count: BigInt(1) },
      { name: 'a.job', state: 'completed', count: 40 },
      { name: 'a.job', state: 'failed', count: 3 },
      { name: 'a.job', state: 'expired', count: 1 },
      { name: 'a.job', state: 'cancelled', count: 2 },
    ]);
    expect(out.map((o) => o.name)).toEqual(['a.job', 'b.job']);
    // expired (killed / timed out mid-run) is reported separately from failed (the job threw)
    expect(out[0]).toEqual({ name: 'a.job', waiting: 0, active: 0, completed: 40, failed: 3, expired: 1, cancelled: 2 });
    expect(out[1]).toEqual({ name: 'b.job', waiting: 3, active: 1, completed: 0, failed: 0, expired: 0, cancelled: 0 });
  });

  it('hides pg-boss internal queues and handles no rows', () => {
    expect(summarizeJobCounts([{ name: '__pgboss__cron', state: 'created', count: 1 }])).toEqual([]);
    expect(summarizeJobCounts([])).toEqual([]);
  });

  it('has a bounded timeout and a backoff retry policy', () => {
    expect(JOB_POLICY.expireInSeconds).toBeGreaterThan(60);
    expect(JOB_POLICY.retryLimit).toBeGreaterThan(0);
    expect(JOB_POLICY.retryBackoff).toBe(true);
  });
});
