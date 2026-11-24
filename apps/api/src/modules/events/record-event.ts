import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { currentCorrelationId } from '../../common/correlation/correlation';
import { EventPayloads, EventType } from './event-types';

export interface RecordEventInput<T extends EventType> {
  type: T;
  aggregateType: string;
  aggregateId: string;
  actorId?: string | null;
  payload: T extends keyof EventPayloads ? EventPayloads[T] : any;
  /**
   * Identifies this occurrence. Pass a stable key for something that can happen once (`payment.confirmed:<id>`):
   * recording it twice then stores one event. Omit it for something that can repeat (a case assigned, resolved,
   * reopened, resolved again): each occurrence gets its own key.
   */
  dedupeKey?: string;
}

/**
 * Writes a domain event. Call it with the transaction client of the change it describes: if that transaction
 * rolls back the event disappears with it, and if it commits the event is guaranteed to exist. It never talks to
 * a network service; delivery happens later in the dispatcher.
 */
export async function recordEvent<T extends EventType>(
  tx: Prisma.TransactionClient | PrismaService,
  event: RecordEventInput<T>,
): Promise<void> {
  await tx.domainEvent.createMany({
    data: [
      {
        type: event.type,
        dedupeKey: event.dedupeKey ?? `${event.type}:${event.aggregateId}:${randomUUID()}`,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        actorId: event.actorId ?? null,
        correlationId: currentCorrelationId() ?? null,
        payload: event.payload as unknown as Prisma.InputJsonValue,
      },
    ],
    skipDuplicates: true,
  });
}
