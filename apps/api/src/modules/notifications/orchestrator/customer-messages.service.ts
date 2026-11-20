import { Injectable } from '@nestjs/common';
import { NotificationStatus, Prisma } from '@prisma/client';
import { currentCorrelationId } from '../../../common/correlation/correlation';
import { PrismaService } from '../../../prisma/prisma.service';
import { CustomerMessageDraft } from '../../events/customer-messages.rules';

export type EnqueueResult = 'QUEUED' | 'SKIPPED' | 'DUPLICATE';

/**
 * Writes a message for a CUSTOMER into the existing customer outbound queue (`notifications`). It never sends:
 * the delivery worker does, later, outside any business transaction.
 *
 *  - no linked, verified, active Telegram chat  -> the row is stored as SKIPPED with a reason (visible, never silent)
 *  - the same idempotency key again             -> dropped by the unique index (no duplicate message)
 */
@Injectable()
export class CustomerMessagesService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(tx: Prisma.TransactionClient | PrismaService, draft: CustomerMessageDraft, eventId?: string): Promise<EnqueueResult> {
    const chat = await tx.telegramChat.findFirst({
      where: { customerId: draft.customerId, isVerified: true, isActive: true, status: 'active', chatId: { not: null } },
      select: { chatId: true },
      orderBy: { linkedAt: 'desc' },
    });

    const { count } = await tx.notification.createMany({
      data: [
        {
          type: draft.type,
          customerId: draft.customerId,
          chatId: chat?.chatId ?? null,
          body: draft.body,
          status: chat ? NotificationStatus.QUEUED : NotificationStatus.SKIPPED,
          error: chat ? null : 'NO_LINKED_CHAT',
          failureKind: chat ? null : 'NO_LINKED_CHAT',
          relatedType: draft.relatedType,
          relatedId: draft.relatedId,
          idempotencyKey: draft.idempotencyKey,
          createdBy: draft.createdBy,
          correlationId: currentCorrelationId() ?? null,
        },
      ],
      skipDuplicates: true,
    });
    void eventId;
    if (count === 0) return 'DUPLICATE';
    return chat ? 'QUEUED' : 'SKIPPED';
  }
}
