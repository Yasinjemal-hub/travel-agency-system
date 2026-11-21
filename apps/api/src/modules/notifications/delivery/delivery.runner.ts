import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { QueueService } from '../../queue/queue.service';
import { NotificationsService } from '../notifications.service';
import { CustomerDeliveryService } from './customer-delivery.service';

export const JOB_DELIVERY = 'delivery.process';

/**
 * Runs both outbound queues on the shared queue: customer messages (Telegram) and the external copies of staff
 * notifications (Telegram / e-mail). In-app notifications need no worker: they are visible the moment they are written.
 */
@Injectable()
export class DeliveryRunner implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly customers: CustomerDeliveryService,
    private readonly staff: NotificationsService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(JOB_DELIVERY, () => this.queue.pollFor(() => this.step(), 50, 3));
    await this.queue.schedule(JOB_DELIVERY, '* * * * *');
  }

  /** One pass over both queues; returns how many messages were handled (an idle pass makes the loop wait). */
  async step(): Promise<number> {
    const c = await this.customers.processDue();
    // Queue mode (Redis): the relay only submits due rows and the BullMQ worker sends them. Otherwise send directly.
    if (this.staff.queueMode) {
      const q = await this.staff.enqueueDue();
      return c.claimed + q.queued;
    }
    const s = await this.staff.processDue();
    return c.claimed + s.attempted;
  }
}
