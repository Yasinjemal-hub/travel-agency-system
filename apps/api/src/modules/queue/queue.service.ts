import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import PgBoss = require('pg-boss');
import { withCorrelation } from '../../common/correlation/correlation';
import { safeErrorMessage } from '../../common/logging/redact';
import { JOB_POLICY } from './queue-stats';

/** pg-boss keeps its own tables in a `pgboss` schema; the Prisma `?schema=` option is not a connection parameter. */
export function connectionStringFor(databaseUrl: string): string {
  const u = new URL(databaseUrl);
  u.search = '';
  return u.toString();
}

/** Off under Jest, in test mode, when QUEUE_ENABLED=false, or without a database (specs drive the workers directly). */
export function queueEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.QUEUE_ENABLED !== 'false' && env.NODE_ENV !== 'test' && !!env.DATABASE_URL && !env.JEST_WORKER_ID;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The ONE owner of the pg-boss instance (same PostgreSQL, no Redis). Every background job in the system is registered
 * through it: events dispatch, delivery, inbound webhooks, scheduler.
 *
 * Pattern used by the polling workers: a job is scheduled every minute and, once started, keeps polling for ~50 s, so
 * latency is seconds while the cron doubles as a watchdog. pg-boss gives a scheduled job to one worker at a time, and
 * every claim in the workers uses FOR UPDATE SKIP LOCKED, so running several API instances is safe.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly log = new Logger(QueueService.name);
  private boss?: PgBoss;
  private starting?: Promise<boolean>;
  private stopping = false;
  private readonly registered = new Set<string>();

  get isStopping() {
    return this.stopping;
  }

  /** Starts pg-boss once. Resolves false (and logs) when disabled or when it cannot start: the API keeps serving. */
  start(): Promise<boolean> {
    if (!this.starting) this.starting = this.doStart();
    return this.starting;
  }

  private async doStart(): Promise<boolean> {
    if (!queueEnabled()) {
      this.log.log('Background queue disabled (QUEUE_ENABLED=false, test run or no DATABASE_URL)');
      return false;
    }
    try {
      const boss = new PgBoss({ connectionString: connectionStringFor(process.env.DATABASE_URL!), application_name: 'travel-agency-queue' });
      boss.on('error', (e) => this.log.error(`pg-boss: ${safeErrorMessage(e)}`));
      await boss.start();
      this.boss = boss;
      this.log.log('Background queue started (pg-boss)');
      return true;
    } catch (e) {
      // Work stays safely in the database tables and is processed once the queue is back.
      this.log.error(`Background queue could not start: ${safeErrorMessage(e)}`);
      return false;
    }
  }

  /** Registers a worker. The handler runs with its own correlation ID, and its errors are logged, never thrown into pg-boss. */
  async work(name: string, handler: () => Promise<void>): Promise<void> {
    if (!(await this.start()) || !this.boss) return;
    this.registered.add(name);
    await this.boss.work(name, () =>
      withCorrelation(async () => {
        try {
          await handler();
        } catch (e) {
          this.log.error(`job ${name} failed: ${safeErrorMessage(e)}`);
          throw e; // lets pg-boss record the failure
        }
      }),
    );
  }

  /** Schedules a recurring job with the shared timeout + exponential-backoff retry policy. */
  async schedule(name: string, cron: string): Promise<void> {
    if (!(await this.start()) || !this.boss) return;
    this.registered.add(name);
    await this.boss.schedule(name, cron, {}, { ...JOB_POLICY });
  }

  /** Whether the queue is running, and which jobs this process has registered (for the health view). */
  health() {
    return { enabled: queueEnabled(), running: !!this.boss && !this.stopping, stopping: this.stopping, jobs: [...this.registered].sort() };
  }

  /**
   * Starts one extra run of a registered job now (the safe "retry" for a failed run: every worker is idempotent and
   * claims its rows with SKIP LOCKED, so an extra run can never double-process). Unknown names are refused, and a
   * 60 s singleton window stops repeated clicks from piling up runs. Returns the job id, or null when nothing was queued.
   */
  async runNow(name: string): Promise<string | null> {
    if (!this.registered.has(name) || !this.boss) return null;
    return this.boss.send(name, {}, { singletonSeconds: 60, ...JOB_POLICY });
  }

  /**
   * Keeps calling `step` for up to `seconds`. `step` returns how many items it handled; an idle step waits
   * `idleSeconds` before the next poll. Stops promptly on shutdown.
   */
  async pollFor(step: () => Promise<number>, seconds = 50, idleSeconds = 5): Promise<void> {
    const until = Date.now() + seconds * 1000;
    while (!this.stopping && Date.now() < until) {
      const handled = await step();
      if (!handled) await sleep(idleSeconds * 1000);
    }
  }

  async onModuleDestroy() {
    this.stopping = true;
    await this.boss?.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  }
}
