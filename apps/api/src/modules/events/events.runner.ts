import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { QueueService } from '../queue/queue.service';
import { DomainEventsDispatcher } from './domain-events.dispatcher';

export { connectionStringFor, queueEnabled } from '../queue/queue.service';

export const JOB_DISPATCH = 'events.dispatch';
export const JOB_PURGE = 'events.purge';

/** Registers the event-dispatch and housekeeping jobs on the shared queue. */
@Injectable()
export class EventsRunner implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly dispatcher: DomainEventsDispatcher,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(JOB_DISPATCH, () => this.queue.pollFor(async () => (await this.dispatcher.processDue()).claimed));
    await this.queue.work(JOB_PURGE, async () => {
      await this.dispatcher.purgeDone();
    });
    await this.queue.schedule(JOB_DISPATCH, '* * * * *');
    await this.queue.schedule(JOB_PURGE, '15 3 * * *');
  }
}
