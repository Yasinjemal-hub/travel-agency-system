import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Interactive transactions wait for a pooled connection (maxWait) and may run for a while (timeout). Prisma's defaults
    // (2 s / 5 s) turn a busy moment into "Unable to start a transaction in the given time" (P2028); background workers
    // and the API share one pool, so the limits are made explicit and a little more forgiving.
    super({ transactionOptions: { maxWait: 10_000, timeout: 30_000 } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  /** Runs on app.close() (Ctrl+C / SIGTERM via enableShutdownHooks in main.ts): release the connection pool cleanly. */
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

