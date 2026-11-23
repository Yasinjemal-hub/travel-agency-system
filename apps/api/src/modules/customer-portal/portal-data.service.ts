import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Read-only data for the signed-in customer. EVERY query is scoped by the customerId taken from the verified token;
 * no route accepts a customer id from the client, and fields staff keep private (notes, discounts, passports, agent)
 * are never selected.
 */
@Injectable()
export class PortalDataService {
  constructor(private readonly prisma: PrismaService) {}

  async profile(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true, fullName: true, email: true, phone: true, nationality: true, registeredAt: true, emailOptOut: true,
        telegramChats: { where: { isVerified: true }, select: { username: true, firstName: true, lastName: true, linkedAt: true, isActive: true }, take: 1 },
      },
    });
    if (!c) throw new NotFoundException('Profile not found');
    const { telegramChats, emailOptOut, ...rest } = c;
    return { ...rest, emailNotifications: !emailOptOut, telegram: telegramChats[0] ?? null };
  }

  /** The customer's own e-mail preference. Takes effect immediately, including for messages already queued (checked again at send time). */
  async setEmailNotifications(customerId: string, enabled: boolean) {
    await this.prisma.customer.update({ where: { id: customerId }, data: { emailOptOut: !enabled } });
    return { emailNotifications: enabled };
  }

  async trips(customerId: string) {
    const sales = await this.prisma.sale.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, reference: true, pnr: true, ticketStatus: true, amountDue: true, currency: true, paymentDueDate: true, saleDate: true,
        segments: { orderBy: { sequence: 'asc' }, select: { airline: true, flightNo: true, origin: true, destination: true, departAt: true, arriveAt: true, travelClass: true } },
        passengers: { select: { firstName: true, lastName: true } },
      },
    });
    return sales.map((s) => ({ ...s, amountDue: s.amountDue.toString() }));
  }
}
