import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { safeErrorMessage } from '../../../common/logging/redact';
import { queueEnabled } from '../../queue/queue.service';
import { NotificationsService } from '../notifications.service';
import { NotificationDispatch } from './notification-dispatch';

export const NOTIFICATION_QUEUE = 'notification-delivery';

/** Redis is optional: without REDIS_URL (or under tests / QUEUE_ENABLED=false) the engine delivers directly instead. */
export function redisUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  return queueEnabled(env) && env.REDIS_URL ? env.REDIS_URL : null;
}

/** The job id for one attempt of one notification. BullMQ ids may not contain ":", and a repeated id is ignored. */
export const jobIdFor = (notificationId: string, attemptNo: number) => `${notificationId}_${attemptNo}`;

/**
 * Asynchronous delivery on BullMQ (Redis). The database row is the source of truth and the outbox: this only moves
 * work. BullMQ does not retry on its own (attempts: 1); retries, backoff and the attempt history stay in the database
 * so there is one policy, visible on the notification itself.
 */
@Injectable()
export class BullNotificationQueue implements NotificationDispatch, OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(BullNotificationQueue.name);
  private connection?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  // Looked up lazily: NotificationsService itself depends on this queue (to submit work), so a constructor dependency would be circular.
  constructor(private readonly moduleRef: ModuleRef) {}

  get enabled() {
    return !!this.queue;
  }

  async onApplicationBootstrap() {
    const url = redisUrl();
    if (!url) {
      this.log.log('Notification queue: REDIS_URL not set, delivering directly from the database');
      return;
    }
    try {
      this.connection = new IORedis(url, { maxRetriesPerRequest: null }); // required by BullMQ workers
      this.connection.on('error', (e) => this.log.error(`redis: ${safeErrorMessage(e)}`));
      this.queue = new Queue(NOTIFICATION_QUEUE, {
        connection: this.connection,
        defaultJobOptions: { attempts: 1, removeOnComplete: { age: 3600, count: 1000 }, removeOnFail: { age: 7 * 24 * 3600 } },
      });
      this.worker = new Worker(NOTIFICATION_QUEUE, (job) => this.moduleRef.get(NotificationsService, { strict: false }).deliverQueued(job.data.id).then(() => undefined), {
        connection: this.connection,
        concurrency: 5,
        limiter: { max: 25, duration: 1000 }, // stays under the provider rate limits
      });
      this.worker.on('error', (e) => this.log.error(`worker: ${safeErrorMessage(e)}`));
      this.log.log('Notification queue started (BullMQ)');
    } catch (e) {
      this.queue = undefined;
      this.log.error(`Notification queue could not start, falling back to direct delivery: ${safeErrorMessage(e)}`);
    }
  }

  /** Only the notification id travels through Redis: no title, message or recipient data. */
  async enqueue(notificationId: string, attemptNo: number) {
    if (!this.queue) throw new Error('queue not running');
    await this.queue.add('deliver', { id: notificationId }, { jobId: jobIdFor(notificationId, attemptNo) });
  }

  async onModuleDestroy() {
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    this.connection?.disconnect();
  }
}
