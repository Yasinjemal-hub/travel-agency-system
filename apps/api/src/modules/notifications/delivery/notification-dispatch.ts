/** The seam between the notification engine and the asynchronous delivery queue (BullMQ in production, a fake in tests). */
export const NOTIFICATION_DISPATCH = Symbol('NOTIFICATION_DISPATCH');

export interface NotificationDispatch {
  /** False when no queue is configured: the engine then delivers directly from its polling worker. */
  readonly enabled: boolean;
  /**
   * Submits one notification for delivery. Idempotent per (notification, attempt): submitting the same attempt twice
   * leaves a single job, so the relay can safely re-submit after a crash or a lost job.
   */
  enqueue(notificationId: string, attemptNo: number): Promise<void>;
}

/** Used when Redis is not configured. */
export const NO_DISPATCH: NotificationDispatch = { enabled: false, enqueue: async () => undefined };
