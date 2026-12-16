import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CasePriority, CaseStatus, NotificationStatus, PaymentStatus, Prisma, TicketStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { COUNTED_PAYMENTS_WHERE, computeBalance, money } from '../payments/payment-rules';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { auditTime } from '../../common/utils/audit-time';
import { PassportCryptoService, maskPassport } from '../../common/crypto/passport-crypto.service';
import { CreatePortalCaseReplyDto, CreatePortalSupportCaseDto } from './dto/support-portal.dto';
import { PortalProfileDto } from './dto/register.dto';
import { loginEmailColumns, rethrowEmailTaken } from '../customers/customer-login-email';
import { BookingChangeRequestDto } from './dto/portal-requests.dto';

const DEFAULT_CATEGORY = 'General';

/** What the customer still owes on one booking, worked out exactly as staff see it. Pass only the payments that count as money received. */
function bookingBalance(amountDue: Prisma.Decimal, counted: { amount: Prisma.Decimal; isRefund: boolean }[]) {
  const sum = (refunds: boolean) => counted.filter((p) => p.isRefund === refunds).reduce((t, p) => t.add(p.amount.abs()), new Prisma.Decimal(0));
  const b = computeBalance({ amountDue, received: sum(false), refunded: sum(true), pending: 0 });
  // The portal has always called a part payment PARTIAL; the other names are the same as for staff.
  const paymentStatus = b.paymentStatus === 'PARTIALLY_PAID' ? ('PARTIAL' as const) : b.paymentStatus;
  return { totalPaid: money(b.netPaid), outstandingBalance: money(b.outstanding), paymentStatus };
}

/**
 * Data and actions for the signed-in customer in the customer portal.
 * EVERY query is strictly scoped by the customerId from the verified session token.
 * Internal notes, staff private fields, and raw passport numbers are never leaked to customers.
 */
@Injectable()
export class PortalDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
    private readonly crypto: PassportCryptoService,
  ) {}

  private safeMaskPassport(enc: string | null | undefined, rowId: string): string | null {
    if (!enc) return null;
    try {
      const raw = this.crypto.decrypt(enc, rowId);
      return maskPassport(raw);
    } catch {
      return '******';
    }
  }

  // ───────────────────────── Profile & Preferences ─────────────────────────

  async profile(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        nationality: true,
        address: true,
        registeredAt: true,
        emailOptOut: true,
        assignedAgent: {
          select: { id: true, name: true, role: true },
        },
        telegramChats: {
          where: { isVerified: true },
          select: { username: true, firstName: true, lastName: true, linkedAt: true, isActive: true },
          take: 1,
        },
      },
    });
    if (!c) throw new NotFoundException('Profile not found');
    const { telegramChats, emailOptOut, assignedAgent, ...rest } = c;
    return {
      ...rest,
      assignedAgent: assignedAgent ?? null,
      emailNotifications: !emailOptOut,
      telegram: telegramChats[0] ?? null,
    };
  }

  /** The customer changes their own email and address; staff see it in the customer's history. */
  async updateProfile(customerId: string, dto: PortalProfileDto) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const before = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { email: true, address: true, passwordHash: true } });
        const changes: Prisma.CustomerUpdateInput = {};
        if (dto.address !== undefined && (dto.address || null) !== before.address) changes.address = dto.address || null;
        if (dto.email && dto.email !== before.email) {
          if (!dto.currentPassword || !before.passwordHash || !(await bcrypt.compare(dto.currentPassword, before.passwordHash))) {
            throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Enter your current password to change your email' });
          }
          Object.assign(changes, await loginEmailColumns(tx, customerId, dto.email));
        }
        if (!Object.keys(changes).length) return;
        const after = await tx.customer.update({ where: { id: customerId }, data: changes, select: { email: true, address: true } });
        await tx.auditLog.create({
          data: { action: 'UPDATE', entityType: 'customers', entityId: customerId, before: JSON.stringify({ email: before.email, address: before.address }), after: JSON.stringify(after) },
        });
      });
    } catch (e) {
      rethrowEmailTaken(e);
      throw e;
    }
    return this.profile(customerId);
  }

  /** The customer's own e-mail preference. Takes effect immediately. */
  async setEmailNotifications(customerId: string, enabled: boolean) {
    await this.prisma.customer.update({ where: { id: customerId }, data: { emailOptOut: !enabled } });
    return { emailNotifications: enabled };
  }

  // ───────────────────────── Dashboard Overview ─────────────────────────

  async dashboard(customerId: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        assignedAgent: {
          select: { id: true, name: true, role: true },
        },
      },
    });
    if (!customer) throw new NotFoundException('Customer profile not found');

    const sales = await this.prisma.sale.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        reference: true,
        pnr: true,
        ticketStatus: true,
        amountDue: true,
        currency: true,
        paymentDueDate: true,
        saleDate: true,
        createdAt: true,
        segments: {
          orderBy: { sequence: 'asc' },
          select: {
            airline: true,
            flightNo: true,
            origin: true,
            destination: true,
            departAt: true,
            arriveAt: true,
            travelClass: true,
          },
        },
        passengers: { select: { firstName: true, lastName: true } },
        payments: {
          where: COUNTED_PAYMENTS_WHERE,
          select: { id: true, amount: true, currency: true, isRefund: true, paidAt: true },
        },
        salesAgent: { select: { id: true, name: true, role: true } },
      },
    });

    // Monetary & booking aggregation
    let activeTripsCount = 0;
    let completedTripsCount = 0;

    const pendingPaymentBookings: Array<{
      id: string;
      reference: string;
      currency: string;
      amountDue: string;
      totalPaid: string;
      balance: string;
      dueDate: string | null;
      destination: string;
    }> = [];

    const now = new Date();
    let nextUpcomingTrip: any = null;
    let earliestDepartureTime: number | null = null;

    for (const s of sales) {
      const isCancelled = s.ticketStatus === TicketStatus.CANCELLED;
      const isCompleted = s.ticketStatus === TicketStatus.TRAVEL_COMPLETED;
      const ACTIVE_STATUSES: readonly TicketStatus[] = [
        TicketStatus.RESERVED,
        TicketStatus.PAYMENT_PENDING,
        TicketStatus.PAID,
        TicketStatus.TICKET_ISSUED,
      ];
      const isActive = (ACTIVE_STATUSES as readonly string[]).includes(s.ticketStatus);

      if (isActive) activeTripsCount++;
      if (isCompleted) completedTripsCount++;

      // Compute payments
      const paid = s.payments.reduce((acc, p) => {
        const val = Number(p.amount);
        return p.isRefund ? acc - Math.abs(val) : acc + Math.abs(val);
      }, 0);

      const due = Number(s.amountDue);
      const balance = Math.max(0, due - paid);

      if (!isCancelled) {
        if (balance > 0) {
          const firstSeg = s.segments[0];
          pendingPaymentBookings.push({
            id: s.id,
            reference: s.reference,
            currency: s.currency,
            amountDue: due.toFixed(2),
            totalPaid: paid.toFixed(2),
            balance: balance.toFixed(2),
            dueDate: s.paymentDueDate ? s.paymentDueDate.toISOString().slice(0, 10) : null,
            destination: firstSeg ? `${firstSeg.origin} → ${firstSeg.destination}` : 'Flight Booking',
          });
        }
      }

      // Check upcoming trip
      if (isActive && s.segments.length > 0) {
        const firstDep = new Date(s.segments[0].departAt).getTime();
        if (firstDep >= now.getTime() - 24 * 3600 * 1000) {
          if (earliestDepartureTime === null || firstDep < earliestDepartureTime) {
            earliestDepartureTime = firstDep;
            nextUpcomingTrip = {
              id: s.id,
              reference: s.reference,
              pnr: s.pnr,
              ticketStatus: s.ticketStatus,
              currency: s.currency,
              amountDue: s.amountDue.toString(),
              firstSegment: s.segments[0],
              lastSegment: s.segments[s.segments.length - 1],
              segmentsCount: s.segments.length,
              passengersCount: s.passengers.length,
              departAt: s.segments[0].departAt,
              passengers: s.passengers.map((p) => `${p.firstName} ${p.lastName}`),
            };
          }
        }
      }
    }

    // Support & inquiries counts
    const [inquiriesCount, openSupportCases, unreadMessages] = await Promise.all([
      this.prisma.inquiry.count({ where: { customerId } }),
      this.prisma.supportCase.count({ where: { customerId, status: { not: CaseStatus.CLOSED } } }),
      this.prisma.message.count({
        where: {
          conversation: { customerId },
          senderUserId: { not: null },
          readAt: null,
        },
      }),
    ]);

    // Recent activity stream (latest 6 events)
    const recentActivity: Array<{
      id: string;
      type: 'BOOKING' | 'PAYMENT' | 'SUPPORT' | 'INQUIRY';
      title: string;
      description: string;
      timestamp: Date;
      status?: string;
      link: string;
    }> = [];

    // Add recent sales
    for (const s of sales.slice(0, 3)) {
      const dest = s.segments[0] ? `${s.segments[0].origin} → ${s.segments[0].destination}` : s.reference;
      recentActivity.push({
        id: `sale-${s.id}`,
        type: 'BOOKING',
        title: `Trip Booked: ${dest}`,
        description: `Booking reference ${s.reference} is currently ${s.ticketStatus}`,
        timestamp: s.createdAt,
        status: s.ticketStatus,
        link: `/portal/bookings/${s.id}`,
      });
    }

    // Add recent payments
    const recentPayments = await this.prisma.payment.findMany({
      where: { sale: { customerId } },
      orderBy: { paidAt: 'desc' },
      take: 3,
      select: {
        id: true,
        paymentReference: true,
        amount: true,
        currency: true,
        method: true,
        status: true,
        paidAt: true,
        isRefund: true,
        sale: { select: { id: true, reference: true } },
      },
    });

    for (const p of recentPayments) {
      recentActivity.push({
        id: `pay-${p.id}`,
        type: 'PAYMENT',
        title: p.isRefund ? `Refund Issued: ${p.amount.abs()} ${p.currency}` : `Payment Received: ${p.amount} ${p.currency}`,
        description: `Ref: ${p.paymentReference} for ${p.sale.reference} via ${p.method}`,
        timestamp: p.paidAt,
        status: p.status,
        link: `/portal/payments`,
      });
    }

    // Add recent support cases
    const recentCases = await this.prisma.supportCase.findMany({
      where: { customerId },
      orderBy: { updatedAt: 'desc' },
      take: 2,
      select: { id: true, reference: true, subject: true, status: true, updatedAt: true },
    });

    for (const c of recentCases) {
      recentActivity.push({
        id: `sup-${c.id}`,
        type: 'SUPPORT',
        title: `Support Ticket: ${c.subject}`,
        description: `Case ${c.reference} is ${c.status}`,
        timestamp: c.updatedAt,
        status: c.status,
        link: `/portal/support`,
      });
    }

    recentActivity.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    // The customer's own agent; otherwise the agent handling their next trip, otherwise their latest booking's agent.
    const upcomingId: string | undefined = (nextUpcomingTrip as { id?: string } | null)?.id;
    const handlingAgent =
      customer.assignedAgent ??
      sales.find((s) => s.id === upcomingId)?.salesAgent ??
      sales.find((s) => s.salesAgent)?.salesAgent ??
      null;

    return {
      customer: {
        id: customer.id,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
      },
      assignedAgent: handlingAgent,
      stats: {
        totalBookings: sales.length,
        activeTrips: activeTripsCount,
        completedTrips: completedTripsCount,
        inquiriesCount,
        openSupportCases,
        unreadMessages,
      },
      upcomingTrip: nextUpcomingTrip,
      pendingPayments: pendingPaymentBookings,
      recentActivity: recentActivity.slice(0, 8),
    };
  }

  // ───────────────────────── Trips & Bookings ─────────────────────────

  async trips(customerId: string) {
    return this.bookings(customerId);
  }

  async bookings(customerId: string) {
    const sales = await this.prisma.sale.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        reference: true,
        pnr: true,
        ticketStatus: true,
        amountDue: true,
        currency: true,
        paymentDueDate: true,
        saleDate: true,
        issuedAt: true,
        cancelledAt: true,
        salesAgent: { select: { id: true, name: true } },
        segments: {
          orderBy: { sequence: 'asc' },
          select: {
            sequence: true,
            airline: true,
            flightNo: true,
            origin: true,
            destination: true,
            departAt: true,
            arriveAt: true,
            travelClass: true,
          },
        },
        passengers: {
          select: { id: true, firstName: true, lastName: true, ticketNumber: true },
        },
        payments: {
          where: COUNTED_PAYMENTS_WHERE,
          select: { amount: true, isRefund: true },
        },
      },
    });

    return sales.map((s) => {
      const balance = bookingBalance(s.amountDue, s.payments);

      return {
        id: s.id,
        reference: s.reference,
        pnr: s.pnr,
        ticketStatus: s.ticketStatus,
        saleDate: s.saleDate,
        paymentDueDate: s.paymentDueDate,
        amountDue: s.amountDue.toString(),
        currency: s.currency,
        ...balance,
        issuedAt: s.issuedAt,
        cancelledAt: s.cancelledAt,
        salesAgent: s.salesAgent ?? null,
        segments: s.segments,
        passengers: s.passengers.map((p) => ({
          id: p.id,
          name: `${p.firstName} ${p.lastName}`,
          ticketNumber: p.ticketNumber,
        })),
      };
    });
  }

  async bookingDetail(customerId: string, saleId: string) {
    const s = await this.prisma.sale.findFirst({
      where: { id: saleId, customerId },
      include: {
        segments: { orderBy: { sequence: 'asc' } },
        passengers: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            passengerType: true,
            gender: true,
            nationality: true,
            ticketNumber: true,
            passportNumberEnc: true,
          },
        },
        payments: {
          orderBy: { paidAt: 'desc' },
          select: {
            id: true,
            paymentReference: true,
            amount: true,
            currency: true,
            method: true,
            status: true,
            paidAt: true,
            isRefund: true,
          },
        },
        salesAgent: { select: { id: true, name: true } },
        supportCases: {
          select: { id: true, reference: true, subject: true, status: true, priority: true, createdAt: true },
        },
      },
    });

    if (!s) throw new NotFoundException('Booking not found');

    const balance = bookingBalance(
      s.amountDue,
      s.payments.filter((p) => p.status === PaymentStatus.CONFIRMED || (!p.isRefund && p.status === PaymentStatus.REFUNDED)), // COUNTED_PAYMENTS_WHERE
    );

    // Mask sensitive passport numbers
    const safePassengers = s.passengers.map((p) => ({
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      fullName: `${p.firstName} ${p.lastName}`,
      passengerType: p.passengerType,
      gender: p.gender,
      nationality: p.nationality,
      ticketNumber: p.ticketNumber,
      passportMasked: this.safeMaskPassport(p.passportNumberEnc, p.id),
    }));

    return {
      id: s.id,
      reference: s.reference,
      pnr: s.pnr,
      ticketStatus: s.ticketStatus,
      saleDate: s.saleDate,
      paymentDueDate: s.paymentDueDate,
      subtotal: s.subtotal.toString(),
      serviceFee: s.serviceFee.toString(),
      taxAmount: s.taxAmount.toString(),
      discount: s.discount.toString(),
      amountDue: s.amountDue.toString(),
      currency: s.currency,
      ...balance,
      issuedAt: s.issuedAt,
      cancelledAt: s.cancelledAt,
      salesAgent: s.salesAgent ?? null,
      segments: s.segments,
      passengers: safePassengers,
      payments: s.payments.map((p) => ({
        ...p,
        amount: p.amount.toString(),
      })),
      supportCases: s.supportCases,
    };
  }

  async requestBookingChange(customerId: string, saleId: string, dto: BookingChangeRequestDto) {
    const sale = await this.prisma.sale.findFirst({
      where: { id: saleId, customerId },
      select: { id: true, reference: true, ticketStatus: true },
    });
    if (!sale) throw new NotFoundException('Booking not found');

    const subject = `[${dto.type}] Request for Booking ${sale.reference}`;
    return this.createSupportCase(customerId, {
      subject,
      description: `Request Type: ${dto.type}\nBooking Reference: ${sale.reference}\nCurrent Status: ${sale.ticketStatus}\n\nClient Message:\n${dto.reason}`,
      saleId: sale.id,
      priority: dto.type === 'CANCELLATION' ? CasePriority.HIGH : CasePriority.MEDIUM,
    });
  }

  // ───────────────────────── Inquiries ─────────────────────────

  async inquiries(customerId: string) {
    const items = await this.prisma.inquiry.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      include: {
        agent: { select: { id: true, name: true } },
        options: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            airline: true,
            flightNumbers: true,
            departAt: true,
            arriveAt: true,
            stops: true,
            travelClass: true,
            totalPrice: true,
            currency: true,
            conditions: true,
            selected: true,
          },
        },
      },
    });

    // Notes and budget are the agent's working data; prices are shown once they were sent to the customer.
    return items.map((inq) => ({
      id: inq.id,
      reference: inq.reference,
      tripType: inq.tripType,
      origin: inq.origin,
      destination: inq.destination,
      travelDate: inq.travelDate,
      returnDate: inq.returnDate,
      adults: inq.adults,
      children: inq.children,
      infants: inq.infants,
      preferredAirline: inq.preferredAirline,
      travelClass: inq.travelClass,
      status: inq.status,
      assignedAgent: inq.agent ?? null,
      options: (inq.respondedAt ? inq.options : []).map((opt) => ({
        ...opt,
        totalPrice: opt.totalPrice.toString(),
      })),
      createdAt: inq.createdAt,
    }));
  }

  // ───────────────────────── Saved Passengers ─────────────────────────

  async passengers(customerId: string) {
    const list = await this.prisma.passenger.findMany({
      where: {
        OR: [{ customerId }, { sale: { customerId } }],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        fullName: true,
        passengerType: true,
        dateOfBirth: true,
        gender: true,
        nationality: true,
        passportExpiryDate: true,
        passportNumberEnc: true,
        createdAt: true,
        sale: { select: { reference: true } },
      },
    });

    // Deduplicate by normalized fullName + dateOfBirth
    const seen = new Set<string>();
    const uniquePassengers: any[] = [];

    for (const p of list) {
      const key = `${p.fullName.toLowerCase().trim()}_${p.dateOfBirth?.toISOString().slice(0, 10) ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      uniquePassengers.push({
        id: p.id,
        fullName: p.fullName,
        firstName: p.firstName,
        lastName: p.lastName,
        passengerType: p.passengerType,
        dateOfBirth: p.dateOfBirth,
        gender: p.gender,
        nationality: p.nationality,
        passportExpiryDate: p.passportExpiryDate,
        passportMasked: this.safeMaskPassport(p.passportNumberEnc, p.id),
        lastBookingReference: p.sale?.reference ?? null,
        createdAt: p.createdAt,
      });
    }

    return uniquePassengers;
  }

  // ───────────────────────── Payments Ledger ─────────────────────────

  async payments(customerId: string) {
    const [payments, sales] = await Promise.all([
      this.prisma.payment.findMany({
        where: { sale: { customerId } },
        orderBy: { paidAt: 'desc' },
        select: {
          id: true,
          paymentReference: true,
          amount: true,
          currency: true,
          method: true,
          status: true,
          channel: true,
          paidAt: true,
          isRefund: true,
          sale: { select: { id: true, reference: true } },
        },
      }),
      this.prisma.sale.findMany({
        where: { customerId, ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] } },
        select: { amountDue: true, currency: true, payments: { select: { amount: true, isRefund: true, status: true } } },
      }),
    ]);

    // Currencies are never added together (SAL-10).
    const zero = () => new Prisma.Decimal(0);
    const totals = new Map<string, { amountDue: Prisma.Decimal; paid: Prisma.Decimal; pending: Prisma.Decimal; outstanding: Prisma.Decimal }>();
    for (const s of sales) {
      const sum = (test: (p: (typeof s.payments)[number]) => boolean) => s.payments.filter(test).reduce((t, p) => t.add(p.amount), zero());
      const b = computeBalance({
        amountDue: s.amountDue,
        received: sum((p) => !p.isRefund && (p.status === PaymentStatus.CONFIRMED || p.status === PaymentStatus.REFUNDED)),
        refunded: sum((p) => p.isRefund && p.status === PaymentStatus.CONFIRMED).neg(),
        pending: sum((p) => !p.isRefund && p.status === PaymentStatus.PENDING),
      });
      const t = totals.get(s.currency) ?? { amountDue: zero(), paid: zero(), pending: zero(), outstanding: zero() };
      totals.set(s.currency, { amountDue: t.amountDue.add(b.amountDue), paid: t.paid.add(b.netPaid), pending: t.pending.add(b.pending), outstanding: t.outstanding.add(b.outstanding) });
    }

    return {
      totals: [...totals]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, t]) => ({ currency, amountDue: money(t.amountDue), paid: money(t.paid), pending: money(t.pending), outstanding: money(t.outstanding) })),
      payments: payments.map(({ sale, amount, ...p }) => ({ ...p, amount: amount.toString(), booking: sale })),
    };
  }

  // ───────────────────────── Notifications ─────────────────────────

  async notifications(customerId: string) {
    const list = await this.prisma.notification.findMany({
      where: {
        customerId,
        AND: [
          { OR: [{ scheduledFor: null }, { scheduledFor: { lte: new Date() } }] }, // a reminder for later is not news yet
          { OR: [{ relatedType: null }, { relatedType: { not: 'messages' } }] }, // chat replies are shown in the conversation
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        type: true,
        channel: true,
        subject: true,
        body: true,
        status: true,
        sentAt: true,
        createdAt: true,
      },
    });

    return list.map((n) => ({
      id: n.id,
      type: n.type,
      channel: n.channel,
      title: n.subject ?? 'Notification',
      message: n.body,
      status: n.status,
      timestamp: n.sentAt ?? n.createdAt,
      isRead: n.status === NotificationStatus.SENT,
    }));
  }

  async markNotificationRead(_customerId: string, notificationId: string) {
    return { success: true, notificationId };
  }

  // ───────────────────────── Support Cases (Customer Portal) ─────────────────────────

  async listSupportCases(customerId: string) {
    const cases = await this.prisma.supportCase.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        reference: true,
        subject: true,
        status: true,
        priority: true,
        createdAt: true,
        resolvedAt: true,
        category: { select: { id: true, name: true } },
        sale: { select: { id: true, reference: true } },
      },
    });

    return cases.map((c) => ({
      id: c.id,
      caseNumber: c.reference,
      subject: c.subject,
      status: c.status,
      priority: c.priority,
      category: c.category.name,
      bookingReference: c.sale?.reference ?? null,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
    }));
  }

  async getSupportCase(customerId: string, caseId: string) {
    const c = await this.prisma.supportCase.findFirst({
      where: { id: caseId, customerId },
      select: {
        id: true,
        reference: true,
        subject: true,
        description: true,
        status: true,
        priority: true,
        resolution: true,
        createdAt: true,
        resolvedAt: true,
        category: { select: { id: true, name: true } },
        sale: { select: { id: true, reference: true } },
        comments: {
          where: { isInternal: false },
          select: {
            id: true,
            body: true,
            createdAt: true,
            isInternal: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!c) throw new NotFoundException('Support case not found');

    return {
      id: c.id,
      caseNumber: c.reference,
      subject: c.subject,
      description: c.description,
      status: c.status,
      priority: c.priority,
      category: c.category.name,
      bookingReference: c.sale?.reference ?? null,
      resolution: c.resolution,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
      messages: c.comments.map((cm) => ({
        id: cm.id,
        body: cm.body,
        createdAt: cm.createdAt,
      })),
    };
  }

  async createSupportCase(customerId: string, dto: CreatePortalSupportCaseDto) {
    return this.prisma.$transaction(async (tx) => {
      let category = dto.categoryId
        ? await tx.supportCategory.findUnique({ where: { id: dto.categoryId } })
        : await tx.supportCategory.findFirst({ where: { isActive: true } });

      if (!category) {
        // Fallback create default category if missing
        category = await tx.supportCategory.create({
          data: { name: DEFAULT_CATEGORY, isActive: true },
        });
      }

      if (dto.saleId) {
        const sale = await tx.sale.findUnique({ where: { id: dto.saleId }, select: { id: true, customerId: true } });
        if (!sale || sale.customerId !== customerId) {
          throw new BadRequestException('Linked booking does not belong to your account');
        }
      }

      const reference = await this.references.next('SUP', tx);
      const created = await tx.supportCase.create({
        data: {
          reference,
          customerId,
          saleId: dto.saleId ?? null,
          categoryId: category.id,
          priority: dto.priority ?? CasePriority.MEDIUM,
          subject: dto.subject,
          description: dto.description,
          channel: 'portal',
          status: CaseStatus.OPEN,
          assignedTo: null,
          createdBy: null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: null,
          action: 'CUSTOMER_PORTAL_CASE_OPENED',
          entityType: 'support_cases',
          entityId: created.id,
          before: null,
          after: JSON.stringify({
            reference: created.reference,
            subject: created.subject,
            priority: created.priority,
            customerId,
          }),
          createdAt: auditTime(),
        },
      });

      await recordEvent(tx, {
        type: EVENT.SUPPORT_CASE_CREATED,
        aggregateType: 'support_cases',
        aggregateId: created.id,
        actorId: null,
        dedupeKey: `support_case.created:${created.id}`,
        payload: {
          caseId: created.id,
          caseNumber: created.reference,
          customerId: created.customerId,
          subject: created.subject,
          priority: created.priority,
          createdBy: null,
          assignedTo: null,
        },
      });

      return {
        id: created.id,
        caseNumber: created.reference,
        subject: created.subject,
        status: created.status,
        priority: created.priority,
        createdAt: created.createdAt,
      };
    });
  }

  async addCaseReply(customerId: string, caseId: string, dto: CreatePortalCaseReplyDto) {
    return this.prisma.$transaction(async (tx) => {
      const caseRow = await tx.supportCase.findFirst({
        where: { id: caseId, customerId },
      });
      if (!caseRow) throw new NotFoundException('Support case not found');
      if (caseRow.status === CaseStatus.CLOSED) {
        throw new BadRequestException('Cannot reply to a closed support case');
      }

      const comment = await tx.caseComment.create({
        data: {
          caseId,
          body: dto.body,
          isInternal: false,
          createdBy: null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: null,
          action: 'CUSTOMER_PORTAL_REPLY',
          entityType: 'support_cases',
          entityId: caseId,
          before: null,
          after: JSON.stringify({ commentId: comment.id, customerId }),
          createdAt: auditTime(),
        },
      });

      await recordEvent(tx, {
        type: EVENT.SUPPORT_CASE_RESPONSE_ADDED,
        aggregateType: 'support_cases',
        aggregateId: caseId,
        actorId: null,
        dedupeKey: `support_case.response:${comment.id}`,
        payload: {
          caseId: caseRow.id,
          caseNumber: caseRow.reference,
          customerId: caseRow.customerId,
          subject: caseRow.subject,
          priority: caseRow.priority,
          createdBy: caseRow.createdBy,
          assignedTo: caseRow.assignedTo,
          commentId: comment.id,
          response: comment.body,
          authorId: null,
          isCustomerReply: true,
        },
      });

      return {
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
      };
    });
  }
}
