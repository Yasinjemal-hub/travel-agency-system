import { Injectable, OnModuleInit, INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    // Interactive transactions wait for a pooled connection (maxWait) and may run for a while (timeout). Prisma's defaults
    // (2 s / 5 s) turn a busy moment into "Unable to start a transaction in the given time" (P2028); background workers
    // and the API share one pool, so the limits are made explicit and a little more forgiving.
    super({ transactionOptions: { maxWait: 10_000, timeout: 30_000 } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async enableShutdownHooks(app: INestApplication) {
    process.on('beforeExit', async () => {
      await app.close();
    });
  }
}

