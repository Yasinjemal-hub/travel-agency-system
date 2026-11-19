import { PrismaClient } from '@prisma/client';

/**
 * Test cleanup ONLY. The payments table is append-only (trigger payments_guard refuses DELETE), with a
 * transaction-local escape hatch for disposable test databases: SET LOCAL app.allow_payment_delete = 'on'.
 * Refund rows go first because they reference the payments they reverse (ON DELETE RESTRICT).
 */
export async function purgePayments(prisma: PrismaClient, saleIds: string[]) {
  if (!saleIds.length) return;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.allow_payment_delete', 'on', true)`;
    await tx.payment.deleteMany({ where: { saleId: { in: saleIds }, isRefund: true } });
    await tx.payment.deleteMany({ where: { saleId: { in: saleIds } } });
  });
}
