/** One row of `SELECT name, state, count(*) FROM pgboss.job GROUP BY name, state`. */
export interface JobStateRow {
  name: string;
  state: string;
  count: number | bigint | string;
}

export interface QueueCounts {
  name: string;
  /** created + retry: waiting to be picked up */
  waiting: number;
  active: number;
  completed: number;
  /** The job ran and threw. */
  failed: number;
  /** The job started and never finished within its timeout (typically the process was restarted or killed mid-run). */
  expired: number;
  cancelled: number;
}

/** Internal pg-boss bookkeeping queues are not ours and are hidden from the operations view. */
const INTERNAL = /^__pgboss__/;

/** Turns pg-boss state rows into one counter object per job name, sorted by name. Pure: unit-tested without a database. */
export function summarizeJobCounts(rows: JobStateRow[]): QueueCounts[] {
  const byName = new Map<string, QueueCounts>();
  for (const r of rows) {
    if (INTERNAL.test(r.name)) continue;
    const c = byName.get(r.name) ?? { name: r.name, waiting: 0, active: 0, completed: 0, failed: 0, expired: 0, cancelled: 0 };
    const n = Number(r.count);
    switch (r.state) {
      case 'created':
      case 'retry':
        c.waiting += n;
        break;
      case 'active':
        c.active += n;
        break;
      case 'completed':
        c.completed += n;
        break;
      case 'failed':
        c.failed += n;
        break;
      case 'cancelled':
        c.cancelled += n;
        break;
      case 'expired':
        c.expired += n;
        break;
    }
    byName.set(r.name, c);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Job timeout and retry policy applied to every scheduled job. The polling workers run ~50 s, so 5 minutes is generous. */
export const JOB_POLICY = { expireInSeconds: 300, retryLimit: 2, retryDelay: 30, retryBackoff: true } as const;
