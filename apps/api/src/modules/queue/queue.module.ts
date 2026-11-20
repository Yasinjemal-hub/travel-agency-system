import { Global, Module } from '@nestjs/common';
import { QueueService } from './queue.service';

/** Global because every worker-owning module needs the single queue; it imports nothing, so it can never form a cycle. */
@Global()
@Module({ providers: [QueueService], exports: [QueueService] })
export class QueueModule {}
