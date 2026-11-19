import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateInquiryDto,
  UpdateInquiryDto,
  AssignInquiryDto,
  ChangeInquiryStatusDto,
  CreateInquiryOptionDto,
  ConvertInquiryToSaleDto,
} from './dto/inquiry.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { validateInquiryTransition } from './inquiry-status-machine';
import { InquiryStatus, TripType, UserRole, Prisma } from '@prisma/client';

@Injectable()
export class InquiriesService {
  constructor(private prisma: PrismaService) {}

  /**
   * Generates reference number: INQ-YYYY-nnnnn
   */
  private async generateReference(): Promise<string> {
    const year = new Date().getFullYear();
    const count = await this.prisma.inquiry.count();
    const sequence = (count + 1).toString().padStart(5, '0');
    return `INQ-${year}-${sequence}`;
  }

  /**
   * INQ-01: Register inquiry with validation
   */
  async create(dto: CreateInquiryDto, userId?: string) {
    // Validation: Return date is required for return trips and must be on or after travel date
    const travelDate = new Date(dto.travelDate);
    if (dto.tripType === TripType.RETURN) {
      if (!dto.returnDate) {
        throw new BadRequestException('Return date is required for return trips (INQ-01)');
      }
      const returnDate = new Date(dto.returnDate);
      if (returnDate < travelDate) {
        throw new BadRequestException('Return date must be on or after travel date (INQ-01)');
      }
    }

    // Verify customer exists
    const customer = await this.prisma.customer.findUnique({
      where: { id: dto.customerId },
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    const reference = await this.generateReference();
    const initialStatus = dto.assignedTo ? InquiryStatus.ASSIGNED : InquiryStatus.NEW;

    return this.prisma.inquiry.create({
      data: {
        reference,
        customerId: dto.customerId,
        tripType: dto.tripType,
        origin: dto.origin.toUpperCase(),
        destination: dto.destination.toUpperCase(),
        travelDate,
        returnDate: dto.returnDate ? new Date(dto.returnDate) : null,
        adults: dto.adults,
        children: dto.children || 0,
        infants: dto.infants || 0,
        preferredAirline: dto.preferredAirline,
        travelClass: dto.travelClass,
        channel: dto.channel,
        status: initialStatus,
        assignedTo: dto.assignedTo || null,
        notes: dto.notes,
        createdBy: userId,
      },
      include: {
        customer: true,
        agent: { select: { id: true, name: true, email: true } },
      },
    });
  }

  /**
   * INQ-03: Assign or self-assign inquiry
   */
  async assign(id: string, dto: AssignInquiryDto, currentUser: any) {
    const inquiry = await this.findOne(id);
    const targetAgentId = dto.assignedTo || currentUser.id;

    // Verify agent exists
    const agent = await this.prisma.user.findUnique({ where: { id: targetAgentId } });
    if (!agent) throw new NotFoundException('Agent not found');

    validateInquiryTransition(inquiry.status, InquiryStatus.ASSIGNED, currentUser.role);

    return this.prisma.inquiry.update({
      where: { id },
      data: {
        assignedTo: targetAgentId,
        status: InquiryStatus.ASSIGNED,
      },
      include: {
        agent: { select: { id: true, name: true, email: true } },
      },
    });
  }

  /**
   * INQ-06: Change inquiry status with state machine
   */
  async changeStatus(id: string, dto: ChangeInquiryStatusDto, userRole: UserRole) {
    const inquiry = await this.findOne(id);
    validateInquiryTransition(inquiry.status, dto.status, userRole);

    return this.prisma.inquiry.update({
      where: { id },
      data: { status: dto.status },
    });
  }

  /**
   * INQ-04: Record flight option with calculated or overridden price
   */
  async addOption(inquiryId: string, dto: CreateInquiryOptionDto) {
    const inquiry = await this.findOne(inquiryId);

    const calculatedTotal =
      inquiry.adults * dto.fareAdult +
      inquiry.children * (dto.fareChild || 0) +
      inquiry.infants * (dto.fareInfant || 0);

    const finalTotalPrice =
      dto.overrideTotalPrice !== undefined ? dto.overrideTotalPrice : calculatedTotal;

    const option = await this.prisma.inquiryOption.create({
      data: {
        inquiryId,
        airline: dto.airline,
        flightNumbers: dto.flightNumbers,
        departAt: new Date(dto.departAt),
        arriveAt: new Date(dto.arriveAt),
        stops: dto.stops,
        travelClass: dto.travelClass,
        fareAdult: dto.fareAdult,
        fareChild: dto.fareChild || 0,
        fareInfant: dto.fareInfant || 0,
        totalPrice: finalTotalPrice,
        currency: dto.currency || 'ETB',
        baggage: dto.baggage,
        conditions: dto.overrideReason
          ? `${dto.conditions || ''}\n[Override: ${dto.overrideReason}]`
          : dto.conditions,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
    });

    // Automatically transition to PRICE_CONFIRMED if in progress (Table 3.2a)
    if (
      inquiry.status === InquiryStatus.IN_PROGRESS ||
      inquiry.status === InquiryStatus.ASSIGNED
    ) {
      await this.prisma.inquiry.update({
        where: { id: inquiryId },
        data: { status: InquiryStatus.PRICE_CONFIRMED },
      });
    }

    return option;
  }

  /**
   * List inquiries with filters and overdue flag (INQ-08)
   */
  async findAll(
    query: PaginationQueryDto & {
      status?: InquiryStatus;
      assignedTo?: string;
      myInquiries?: boolean;
    },
    currentUser: any,
  ) {
    const { page = 1, pageSize = 25, q, status, assignedTo, myInquiries } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.InquiryWhereInput = {};

    // USR-04: Sales Agent sees own and unassigned inquiries
    if (currentUser.role === UserRole.SALES_AGENT) {
      where.OR = [{ assignedTo: currentUser.id }, { assignedTo: null }];
    }

    if (myInquiries) {
      where.assignedTo = currentUser.id;
    } else if (assignedTo) {
      where.assignedTo = assignedTo;
    }

    if (status) {
      where.status = status;
    }

    if (q) {
      where.OR = [
        { reference: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { customer: { phone: { contains: q } } },
        { origin: { contains: q, mode: 'insensitive' } },
        { destination: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [inquiries, total] = await Promise.all([
      this.prisma.inquiry.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          agent: { select: { id: true, name: true } },
          options: true,
        },
      }),
      this.prisma.inquiry.count({ where }),
    ]);

    // INQ-08: Check overdue status (default 2 hours without response)
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const data = inquiries.map((inq) => {
      const isOverdue =
        (inq.status === InquiryStatus.NEW || inq.status === InquiryStatus.ASSIGNED) &&
        inq.createdAt < twoHoursAgo;
      return { ...inq, isOverdue };
    });

    return { data, total, page, pageSize };
  }

  async findOne(id: string) {
    const inquiry = await this.prisma.inquiry.findUnique({
      where: { id },
      include: {
        customer: {
          include: {
            telegramChats: { where: { status: 'active' } },
          },
        },
        agent: { select: { id: true, name: true, email: true } },
        options: { orderBy: { createdAt: 'asc' } },
        sale: true,
      },
    });

    if (!inquiry) {
      throw new NotFoundException(`Inquiry with ID ${id} not found`);
    }

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const isOverdue =
      (inquiry.status === InquiryStatus.NEW || inquiry.status === InquiryStatus.ASSIGNED) &&
      inquiry.createdAt < twoHoursAgo;

    return { ...inquiry, isOverdue };
  }

  /**
   * INQ-05 & INQ-09: Preview options and check Telegram link
   */
  async previewOptions(id: string) {
    const inquiry = await this.findOne(id);
    if (!inquiry.options || inquiry.options.length === 0) {
      throw new BadRequestException('Inquiry has no options recorded yet (INQ-04)');
    }

    const optionsText = inquiry.options
      .map(
        (opt, idx) =>
          `Option ${idx + 1}: ${opt.airline} (${opt.flightNumbers})\n` +
          `• Departs: ${opt.departAt.toISOString()}\n` +
          `• Price: ${opt.totalPrice} ${opt.currency}\n` +
          `• Baggage: ${opt.baggage || 'Standard'}\n` +
          `• Conditions: ${opt.conditions || 'Standard'}`,
      )
      .join('\n\n');

    const rendered =
      `Hello ${inquiry.customer.fullName},\n\n` +
      `Here are the flight options for route ${inquiry.origin} - ${inquiry.destination}:\n\n` +
      `${optionsText}\n\n` +
      `Sky Link Travel Agency`;

    const activeChat = inquiry.customer.telegramChats?.[0];
    const canSendViaTelegram = Boolean(activeChat && activeChat.chatId);

    return {
      renderedText: rendered,
      canSendViaTelegram,
      customerName: inquiry.customer.fullName,
      recipientChatId: activeChat ? activeChat.chatId!.toString() : null,
      message: canSendViaTelegram
        ? 'Customer is linked to Telegram. Ready to send.'
        : 'Customer has no linked Telegram chat. You can copy the text to send via other channels (INQ-09).',
    };
  }

  /**
   * INQ-05: Send options to Telegram
   */
  async sendOptions(id: string, userId: string) {
    const preview = await this.previewOptions(id);
    if (!preview.canSendViaTelegram || !preview.recipientChatId) {
      throw new BadRequestException(
        'Sending is blocked: the customer has no linked Telegram chat (INQ-05).',
      );
    }

    // Queue Telegram notification (TG-04)
    await this.prisma.notification.create({
      data: {
        type: 'PRICE_RESPONSE',
        customerId: (await this.findOne(id)).customerId,
        chatId: BigInt(preview.recipientChatId),
        body: preview.renderedText,
        status: 'QUEUED',
        relatedType: 'inquiry',
        relatedId: id,
        createdBy: userId,
      },
    });

    // Update status to RESPONSE_SENT
    await this.prisma.inquiry.update({
      where: { id },
      data: {
        status: InquiryStatus.RESPONSE_SENT,
        respondedAt: new Date(),
      },
    });

    return { message: 'Price options queued for Telegram delivery', preview };
  }

  /**
   * INQ-07: Convert inquiry to sale
   */
  async convertToSale(id: string, dto: ConvertInquiryToSaleDto, userId: string) {
    const inquiry = await this.findOne(id);

    const option = inquiry.options.find((o) => o.id === dto.optionId);
    if (!option) {
      throw new NotFoundException('Selected option not found in this inquiry');
    }

    // Mark option selected
    await this.prisma.inquiryOption.update({
      where: { id: dto.optionId },
      data: { selected: true },
    });

    // Generate Sale reference: SAL-YYYY-nnnnn
    const year = new Date().getFullYear();
    const count = await this.prisma.sale.count();
    const saleRef = `SAL-${year}-${(count + 1).toString().padStart(5, '0')}`;

    // Create Sale pre-filled from inquiry and option
    const sale = await this.prisma.sale.create({
      data: {
        reference: saleRef,
        customerId: inquiry.customerId,
        inquiryId: inquiry.id,
        amountDue: option.totalPrice,
        serviceFee: dto.serviceFee || 0,
        currency: dto.currency || option.currency,
        salesAgentId: inquiry.assignedTo || userId,
        createdBy: userId,
        ticketStatus: 'RESERVED',
        segments: {
          create: {
            sequence: 1,
            airline: option.airline,
            flightNo: option.flightNumbers,
            origin: inquiry.origin,
            destination: inquiry.destination,
            departAt: option.departAt,
            arriveAt: option.arriveAt,
            travelClass: option.travelClass,
          },
        },
      },
      include: { segments: true },
    });

    // Update inquiry to CONVERTED_TO_SALE (final state)
    await this.prisma.inquiry.update({
      where: { id },
      data: { status: InquiryStatus.CONVERTED_TO_SALE },
    });

    return {
      message: 'Inquiry converted to sale successfully (INQ-07)',
      sale,
    };
  }

  /**
   * INQ-02: Airport search by code or city
   */
  async searchAirports(q?: string) {
    if (!q) {
      return this.prisma.airport.findMany({ take: 20 });
    }
    return this.prisma.airport.findMany({
      where: {
        OR: [
          { iataCode: { contains: q, mode: 'insensitive' } },
          { city: { contains: q, mode: 'insensitive' } },
          { airportName: { contains: q, mode: 'insensitive' } },
        ],
      },
      take: 20,
    });
  }
}

