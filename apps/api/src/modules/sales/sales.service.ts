import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateSaleDto,
  RecordPaymentDto,
  IssueTicketDto,
  ChangeTicketStatusDto,
} from './dto/sale.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import {
  validateTicketTransition,
  calculatePaymentStatus,
} from './sale-status-machine';
import { TicketStatus, UserRole, Prisma } from '@prisma/client';

@Injectable()
export class SalesService {
  constructor(private prisma: PrismaService) {}

  private async generateReference(): Promise<string> {
    const year = new Date().getFullYear();
    const count = await this.prisma.sale.count();
    const sequence = (count + 1).toString().padStart(5, '0');
    return `SAL-${year}-${sequence}`;
  }

  /**
   * SAL-01: Create sale from inquiry or directly
   */
  async create(dto: CreateSaleDto, userId: string) {
    if (!dto.segments || dto.segments.length === 0) {
      throw new BadRequestException('A sale needs at least one segment (SAL-01)');
    }
    if (!dto.passengers || dto.passengers.length === 0) {
      throw new BadRequestException('A sale needs at least one passenger (SAL-01)');
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: dto.customerId },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const reference = await this.generateReference();

    return this.prisma.sale.create({
      data: {
        reference,
        customerId: dto.customerId,
        inquiryId: dto.inquiryId || null,
        pnr: dto.pnr || null,
        ticketStatus: TicketStatus.RESERVED,
        amountDue: dto.amountDue,
        serviceFee: dto.serviceFee || 0,
        currency: dto.currency || 'ETB',
        salesAgentId: userId,
        createdBy: userId,
        segments: {
          create: dto.segments.map((seg, idx) => ({
            sequence: seg.sequence || idx + 1,
            airline: seg.airline,
            flightNo: seg.flightNo,
            origin: seg.origin.toUpperCase(),
            destination: seg.destination.toUpperCase(),
            departAt: new Date(seg.departAt),
            arriveAt: new Date(seg.arriveAt),
            travelClass: seg.travelClass,
          })),
        },
        passengers: {
          create: dto.passengers.map((p) => ({
            fullName: p.fullName,
            passengerType: p.passengerType,
            passportNo: p.passportNo || null,
            ticketNumber: p.ticketNumber || null,
            customerId: customer.id,
          })),
        },
      },
      include: {
        customer: true,
        segments: true,
        passengers: true,
      },
    });
  }

  /**
   * SAL-03 & SAL-04: Record payment or refund
   */
  async recordPayment(saleId: string, dto: RecordPaymentDto, userId: string) {
    const sale = await this.findOne(saleId);

    // Negative amounts are refunds (SAL-04)
    const isRefund = dto.amount < 0 || dto.isRefund;

    const payment = await this.prisma.payment.create({
      data: {
        saleId,
        amount: dto.amount,
        currency: dto.currency || sale.currency,
        method: dto.method,
        channel: dto.channel,
        referenceNo: dto.referenceNo,
        paidAt: new Date(dto.paidAt),
        note: dto.note,
        isRefund,
        receivedBy: userId,
      },
    });

    // Recalculate totals
    const allPayments = await this.prisma.payment.findMany({ where: { saleId } });
    const totalPaid = allPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    const amountDue = Number(sale.amountDue) + Number(sale.serviceFee);

    // SAL-03: Reaching the amount due moves Payment Pending to Paid automatically
    if (
      totalPaid >= amountDue &&
      (sale.ticketStatus === TicketStatus.RESERVED ||
        sale.ticketStatus === TicketStatus.PAYMENT_PENDING)
    ) {
      await this.prisma.sale.update({
        where: { id: saleId },
        data: { ticketStatus: TicketStatus.PAID },
      });
    }

    return payment;
  }

  /**
   * SAL-07: Issue ticket
   * Requires 13-digit ticket numbers for every passenger, PNR, and issuance date
   */
  async issueTicket(saleId: string, dto: IssueTicketDto, userId: string) {
    const sale = await this.findOne(saleId);

    if (sale.passengers.length === 0) {
      throw new BadRequestException('Sale has no passengers registered');
    }

    // Validate 13-digit ticket numbers for every passenger (SAL-02, SAL-07)
    for (const passenger of sale.passengers) {
      const ticketNum = dto.passengerTickets[passenger.id];
      if (!ticketNum || !/^\d{13}$/.test(ticketNum)) {
        throw new BadRequestException(
          `Passenger ${passenger.fullName} must have a valid 13-digit ticket number (SAL-02, SAL-07)`,
        );
      }
    }

    // Update passengers with their ticket numbers
    for (const passenger of sale.passengers) {
      await this.prisma.passenger.update({
        where: { id: passenger.id },
        data: { ticketNumber: dto.passengerTickets[passenger.id] },
      });
    }

    const issuedAt = new Date(dto.issuedAt);

    // Mark sale as TICKET_ISSUED
    const updatedSale = await this.prisma.sale.update({
      where: { id: saleId },
      data: {
        pnr: dto.pnr,
        issuedAt,
        ticketStatus: TicketStatus.TICKET_ISSUED,
      },
      include: {
        customer: { include: { telegramChats: { where: { status: 'active' } } } },
        segments: { orderBy: { sequence: 'asc' } },
        passengers: true,
      },
    });

    const activeChat = updatedSale.customer.telegramChats?.[0];

    // TG-05: Queue automatic thank-you message within 1 minute
    if (activeChat && activeChat.chatId) {
      const firstSeg = updatedSale.segments[0];
      const thankYouBody =
        `Dear <b>${updatedSale.customer.fullName}</b>,\n\n` +
        `Your ticket has been issued!\n` +
        `• Airline: ${firstSeg?.airline || 'Flight'}\n` +
        `• Flight: ${firstSeg?.flightNo || ''}\n` +
        `• PNR: <b>${dto.pnr}</b>\n` +
        `• Departure: ${firstSeg?.departAt.toISOString() || ''}\n\n` +
        `Thank you for traveling with us!`;

      await this.prisma.notification.create({
        data: {
          type: 'THANK_YOU',
          customerId: updatedSale.customerId,
          chatId: activeChat.chatId!,
          body: thankYouBody,
          status: 'QUEUED',
          relatedType: 'sale',
          relatedId: saleId,
          idempotencyKey: `thankyou:${saleId}`,
          createdBy: userId,
        },
      });

      // TG-06 & SAL-07: Schedule pre-departure reminder (default 24 hours prior)
      if (firstSeg) {
        const departureTime = new Date(firstSeg.departAt).getTime();
        const reminderTime = new Date(departureTime - 24 * 60 * 60 * 1000);

        if (reminderTime > new Date()) {
          const reminderBody =
            `Reminder for <b>${updatedSale.customer.fullName}</b>:\n\n` +
            `Your flight <b>${firstSeg.flightNo}</b> to ${firstSeg.destination} departs tomorrow at ${firstSeg.departAt.toISOString()}.\n` +
            `PNR: <b>${dto.pnr}</b>\n\n` +
            `Please check in 3 hours before departure.`;

          await this.prisma.notification.create({
            data: {
              type: 'PRE_DEPARTURE_REMINDER',
              customerId: updatedSale.customerId,
              chatId: activeChat.chatId!,
              body: reminderBody,
              status: 'QUEUED',
              scheduledFor: reminderTime,
              relatedType: 'sale',
              relatedId: saleId,
              idempotencyKey: `reminder:${saleId}:24h`,
              createdBy: userId,
            },
          });
        }
      }
    }

    return {
      message: 'Ticket successfully issued. Thank you and reminder queued (SAL-07, TG-05, TG-06)',
      sale: updatedSale,
    };
  }

  /**
   * SAL-08: Reschedule or cancel pending reminders
   */
  async updateDepartureTime(saleId: string, segmentId: string, newDepartAt: string) {
    const sale = await this.findOne(saleId);
    const newDate = new Date(newDepartAt);

    await this.prisma.saleSegment.update({
      where: { id: segmentId },
      data: { departAt: newDate },
    });

    // Cancel pending reminders and re-schedule (SAL-08)
    await this.prisma.notification.updateMany({
      where: {
        relatedId: saleId,
        type: 'PRE_DEPARTURE_REMINDER',
        status: 'QUEUED',
      },
      data: { status: 'CANCELLED' },
    });

    const activeChat = sale.customer.telegramChats?.[0];
    if (activeChat && activeChat.chatId) {
      const reminderTime = new Date(newDate.getTime() - 24 * 60 * 60 * 1000);
      if (reminderTime > new Date()) {
        await this.prisma.notification.create({
          data: {
            type: 'PRE_DEPARTURE_REMINDER',
            customerId: sale.customerId,
            chatId: activeChat.chatId!,
            body: `Updated Reminder for ${sale.customer.fullName}: Your departure is rescheduled to ${newDate.toISOString()}. PNR: ${sale.pnr}`,
            status: 'QUEUED',
            scheduledFor: reminderTime,
            relatedType: 'sale',
            relatedId: saleId,
            idempotencyKey: `reminder:${saleId}:${newDate.getTime()}`,
          },
        });
      }
    }

    return { message: 'Departure time updated and reminder rescheduled (SAL-08)' };
  }

  /**
   * SAL-06: Change ticket status with state machine
   */
  async changeStatus(saleId: string, dto: ChangeTicketStatusDto) {
    const sale = await this.findOne(saleId);

    const payments = await this.prisma.payment.findMany({ where: { saleId } });
    const hasPayment = payments.length > 0;
    const hasRefund = payments.some((p) => p.isRefund || Number(p.amount) < 0);

    validateTicketTransition(sale.ticketStatus, dto.status, hasPayment, hasRefund);

    // SAL-08: If cancelling or refunding, cancel pending reminders
    if (dto.status === TicketStatus.CANCELLED || dto.status === TicketStatus.REFUNDED) {
      await this.prisma.notification.updateMany({
        where: {
          relatedId: saleId,
          type: 'PRE_DEPARTURE_REMINDER',
          status: 'QUEUED',
        },
        data: { status: 'CANCELLED' },
      });
    }

    return this.prisma.sale.update({
      where: { id: saleId },
      data: { ticketStatus: dto.status },
    });
  }

  /**
   * SAL-09: Automatically mark Travel Completed 1 day after last arrival
   */
  async runNightlyTravelCompletedJob() {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Find sales in TICKET_ISSUED status where all segments arrived before yesterday
    const candidates = await this.prisma.sale.findMany({
      where: {
        ticketStatus: TicketStatus.TICKET_ISSUED,
        segments: {
          every: {
            arriveAt: { lte: yesterday },
          },
        },
      },
    });

    for (const sale of candidates) {
      await this.prisma.sale.update({
        where: { id: sale.id },
        data: { ticketStatus: TicketStatus.TRAVEL_COMPLETED },
      });
    }

    return { completedCount: candidates.length };
  }

  /**
   * List sales with derived payment status and per-currency totals (SAL-10)
   */
  async findAll(
    query: PaginationQueryDto & {
      ticketStatus?: TicketStatus;
      customerId?: string;
    },
    currentUser: any,
  ) {
    const { page = 1, pageSize = 25, q, ticketStatus, customerId } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.SaleWhereInput = {};

    // USR-04: Sales Agent sees own sales
    if (currentUser.role === UserRole.SALES_AGENT) {
      where.salesAgentId = currentUser.id;
    }

    if (ticketStatus) where.ticketStatus = ticketStatus;
    if (customerId) where.customerId = customerId;

    if (q) {
      where.OR = [
        { reference: { contains: q, mode: 'insensitive' } },
        { pnr: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { customer: { phone: { contains: q } } },
      ];
    }

    const [sales, total] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          salesAgent: { select: { id: true, name: true } },
          segments: true,
          passengers: true,
          payments: true,
        },
      }),
      this.prisma.sale.count({ where }),
    ]);

    // Enhance each sale with derived payment calculation
    const data = sales.map((sale) => {
      const totalPaid = sale.payments.reduce((sum, p) => sum + Number(p.amount), 0);
      const totalDue = Number(sale.amountDue) + Number(sale.serviceFee);
      const paymentStatus = calculatePaymentStatus(totalDue, totalPaid);
      const balance = totalDue - totalPaid;

      return {
        ...sale,
        totalPaid,
        totalDue,
        balance,
        paymentStatus,
      };
    });

    return { data, total, page, pageSize };
  }

  async findOne(id: string) {
    const sale = await this.prisma.sale.findUnique({
      where: { id },
      include: {
        customer: {
          include: {
            telegramChats: { where: { status: 'active' } },
          },
        },
        salesAgent: { select: { id: true, name: true, email: true } },
        segments: { orderBy: { sequence: 'asc' } },
        passengers: true,
        payments: { orderBy: { paidAt: 'desc' } },
        attachments: true,
      },
    });

    if (!sale) {
      throw new NotFoundException(`Sale with ID ${id} not found`);
    }

    const totalPaid = sale.payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const totalDue = Number(sale.amountDue) + Number(sale.serviceFee);
    const paymentStatus = calculatePaymentStatus(totalDue, totalPaid);
    const balance = totalDue - totalPaid;

    return {
      ...sale,
      totalPaid,
      totalDue,
      balance,
      paymentStatus,
    };
  }
}

