import { InquiryStatus, Prisma } from '@prisma/client';
import { auditTime } from '../../common/utils/audit-time';

/** Marks the RESPONSE_SENT step that a Telegram delivery made; the website uses it to show only what was sent. */
export const DELIVERED_REASON = 'Options delivered to Telegram';

/** Row lock on the inquiry. Always taken BEFORE its messages are written, as every inquiry action does, so they cannot deadlock. */
export const lockInquiryRow = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM inquiries WHERE id = ${id}::uuid FOR UPDATE`;

/**
 * Table 3.2a, "Telegram send succeeds": the customer now has the price options. Called by the delivery worker in the
 * transaction that records the message as sent, never when it is only queued: an undelivered message must leave the
 * inquiry unanswered, so that it still shows as overdue (INQ-08).
 *
 * Only PRICE_CONFIRMED moves on. In any other status somebody acted while the message was on its way (cancelled it, or took
 * it back for new options), and that decision stands. Never throws for a status: the message did go out.
 */
export async function markOptionsDelivered(tx: Prisma.TransactionClient, inquiryId: string, sentBy: string | null): Promise<void> {
  const inquiry = await tx.inquiry.findUnique({ where: { id: inquiryId }, select: { status: true, respondedAt: true } });
  if (!inquiry) return;
  const answered = inquiry.status === InquiryStatus.PRICE_CONFIRMED;
  if (!answered && inquiry.respondedAt) return;
  await tx.inquiry.update({
    where: { id: inquiryId },
    data: { respondedAt: inquiry.respondedAt ?? new Date(), ...(answered ? { status: InquiryStatus.RESPONSE_SENT } : {}) },
  });
  if (!answered) return;
  await tx.auditLog.create({
    data: {
      userId: sentBy,
      action: 'STATUS_CHANGE',
      entityType: 'inquiries',
      entityId: inquiryId,
      before: JSON.stringify({ status: InquiryStatus.PRICE_CONFIRMED }),
      after: JSON.stringify({ status: InquiryStatus.RESPONSE_SENT, reason: DELIVERED_REASON }),
      createdAt: auditTime(),
    },
  });
}
