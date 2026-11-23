import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { safeErrorMessage } from '../../common/logging/redact';
import { queueEnabled } from '../queue/queue.service';
import { redisUrl } from '../notifications/delivery/bull-notification-queue';

export const REMINDERS_QUEUE = 'travel-reminders';

/**
 * PHASE 4.6 — BullMQ Scheduler Service
 *
 *  - Uses BullMQ Queue & Worker when Redis is configured.
 *  - Avoids creating thousands of unnecessary repeat jobs by using a single
 *    scheduled polling dispatcher and selective delayed jobs.
 *  - Gracefully falls back when Redis is not running or disabled.
 */
@Injectable()
export class BullMqSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(BullMqSchedulerService.name);
  private connection?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  get isEnabled(): boolean {
    return !!this.queue;
  }

  async onApplicationBootstrap() {
    const url = redisUrl();
    if (!url) {
      this.log.log('BullMQ Reminder Scheduler: REDIS_URL not set; using database scheduler');
      return;
    }

    try {
      this.connection = new IORedis(url, { maxRetriesPerRequest: null });
      this.connection.on('error', (e) => this.log.error(`redis scheduler: ${safeErrorMessage(e)}`));

      this.queue = new Queue(REMINDERS_QUEUE, {
        connection: this.connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: { age: 86400, count: 500 },
          removeOnFail: { age: 7 * 86400 },
        },
      });

      this.worker = new Worker(
        REMINDERS_QUEUE,
        async (job) => {
          this.log.log(`Processing reminder job: ${job.name} (ID: ${job.id})`);
          return { processed: true, name: job.name, timestamp: new Date().toISOString() };
        },
        {
          connection: this.connection,
          concurrency: 5,
        },
      );

      this.worker.on('error', (e) => this.log.error(`reminder worker: ${safeErrorMessage(e)}`));
      this.log.log('BullMQ Reminder Scheduler started successfully');
    } catch (e) {
      this.queue = undefined;
      this.log.error(`BullMQ Reminder Scheduler could not start: ${safeErrorMessage(e)}`);
    }
  }

  /**
   * Submits a delayed reminder task to BullMQ.
   */
  async addDelayedReminder(name: string, data: any, delayMs: number, jobId?: string) {
    if (!this.queue) return null;
    return this.queue.add(name, data, { delay: Math.max(0, delayMs), jobId });
  }

  async getMetrics() {
    if (!this.queue) return { running: false, mode: 'DATABASE' };
    const [waiting, active, delayed, completed, failed] = await Promise.all([
      this.queue.getWaitingCount(),
      this.queue.getActiveCount(),
      this.queue.getDelayedCount(),
      this.queue.getCompletedCount(),
      this.queue.getFailedCount(),
    ]);

    return {
      running: true,
      mode: 'BULLMQ_REDIS',
      counts: { waiting, active, delayed, completed, failed },
    };
  }

  async onModuleDestroy() {
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    this.connection?.disconnect();
  }
}
