import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { computeBalance, SaleBalance } from './payment-rules';

type Db = Prisma.TransactionClient | PrismaService;
const D = Prisma.Decimal;

/**
 * Balance of a sale, always calculated from the payment ledger: confirmed money only. The single implementation:
 * PaymentsService and the payment-reminder scheduler both use it, so they can never disagree about what is owed.
 */
export async function ledgerBalance(db: Db, sale: { id: string; amountDue: Prisma.Decimal.Value }): Promise<SaleBalance> {
  const [received, refunds, pending] = await Promise.all([
    db.payment.aggregate({
      where: { saleId: sale.id, isRefund: false, status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } },
      _sum: { amount: true },
    }),
    db.payment.aggregate({ where: { saleId: sale.id, isRefund: true, status: PaymentStatus.CONFIRMED }, _sum: { amount: true } }),
    db.payment.aggregate({ where: { saleId: sale.id, isRefund: false, status: PaymentStatus.PENDING }, _sum: { amount: true } }),
  ]);
  return computeBalance({
    amountDue: sale.amountDue,
    received: received._sum.amount ?? 0,
    refunded: new D(refunds._sum.amount ?? 0).neg(), // refund rows are negative
    pending: pending._sum.amount ?? 0,
  });
}
