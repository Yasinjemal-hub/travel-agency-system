import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  MergeCustomersDto,
  CustomerFilterDto,
  normalizePhone,
} from './dto/customer.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { Prisma, UserRole } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  /**
   * CUS-01 & CUS-02: Create customer with E.164 phone check
   */
  async create(dto: CreateCustomerDto, userId?: string) {
    const phone = normalizePhone(dto.phone);

    // CUS-02: Prevent duplicate customers by phone number
    const existing = await this.prisma.customer.findUnique({
      where: { phone },
    });

    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_PHONE',
        message: `A customer with phone number ${phone} already exists (${existing.fullName})`,
        fields: { existingCustomerId: existing.id, existingCustomer: existing },
      });
    }

    return this.prisma.customer.create({
      data: {
        fullName: dto.fullName,
        phone,
        email: dto.email,
        gender: dto.gender,
        dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
        nationality: dto.nationality,
        passportNo: dto.passportNo,
        passportExpiry: dto.passportExpiry ? new Date(dto.passportExpiry) : null,
        address: dto.address,
        notes: dto.notes,
        createdBy: userId,
        isActive: true,
      },
      include: {
        telegramChats: {
          select: { chatId: true, username: true, status: true, linkedAt: true },
        },
      },
    });
  }

  /**
   * CUS-03: Search and list customers
   */
  async findAll(query: PaginationQueryDto & CustomerFilterDto) {
    const {
      page = 1,
      pageSize = 25,
      q,
      hasTelegram,
      hasUpcomingTravel,
      createdFrom,
      createdTo,
    } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.CustomerWhereInput = {};

    if (q) {
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { email: { contains: q, mode: 'insensitive' } },
        { passportNo: { contains: q, mode: 'insensitive' } },
        {
          telegramChats: {
            some: { username: { contains: q, mode: 'insensitive' } },
          },
        },
      ];
    }

    if (hasTelegram === 'true') {
      where.telegramChats = { some: { status: 'active' } };
    } else if (hasTelegram === 'false') {
      where.telegramChats = { none: {} };
    }

    if (hasUpcomingTravel === 'true') {
      where.sales = {
        some: {
          segments: {
            some: {
              departAt: { gte: new Date() },
            },
          },
        },
      };
    }

    if (createdFrom || createdTo) {
      where.createdAt = {};
      if (createdFrom) where.createdAt.gte = new Date(createdFrom);
      if (createdTo) where.createdAt.lte = new Date(createdTo);
    }

    const [data, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          telegramChats: {
            select: { chatId: true, username: true, status: true, linkedAt: true },
          },
          _count: {
            select: {
              inquiries: true,
              sales: true,
              supportCases: true,
            },
          },
        },
      }),
      this.prisma.customer.count({ where }),
    ]);

    return { data, total, page, pageSize };
  }

  /**
   * CUS-04 & CUS-05: Customer profile with tabs & link status
   */
  async findOne(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        telegramChats: {
          select: {
            id: true,
            chatId: true,
            username: true,
            firstName: true,
            status: true,
            linkedAt: true,
            linkCode: true,
            linkCodeExpiresAt: true,
          },
        },
        inquiries: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { options: true },
        },
        sales: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { segments: true, passengers: true, payments: true },
        },
        supportCases: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { category: true },
        },
        notifications: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    const linkedChat = customer.telegramChats.find((c) => c.status === 'active' && c.chatId);
    const telegramStatus = linkedChat
      ? { isLinked: true, username: linkedChat.username, chatId: linkedChat.chatId.toString() }
      : { isLinked: false };

    return {
      ...customer,
      telegramStatus,
    };
  }

  /**
   * CUS-01: Update customer profile
   */
  async update(id: string, dto: UpdateCustomerDto) {
    await this.findOne(id);

    if (dto.phone) {
      const phone = normalizePhone(dto.phone);
      const conflict = await this.prisma.customer.findFirst({
        where: { phone, NOT: { id } },
      });
      if (conflict) {
        throw new ConflictException(`Phone number ${phone} is already used by another customer`);
      }
      dto.phone = phone;
    }

    return this.prisma.customer.update({
      where: { id },
      data: {
        ...(dto.fullName && { fullName: dto.fullName }),
        ...(dto.phone && { phone: dto.phone }),
        ...(dto.email !== undefined && { email: dto.email }),
        ...(dto.gender !== undefined && { gender: dto.gender }),
        ...(dto.dateOfBirth && { dateOfBirth: new Date(dto.dateOfBirth) }),
        ...(dto.nationality !== undefined && { nationality: dto.nationality }),
        ...(dto.passportNo !== undefined && { passportNo: dto.passportNo }),
        ...(dto.passportExpiry && { passportExpiry: new Date(dto.passportExpiry) }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.notes !== undefined && { notes: dto.notes }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    });
  }

  /**
   * CUS-06: Deactivate or hard delete
   */
  async remove(id: string, userRole: UserRole) {
    const customer = await this.findOne(id);

    const salesCount = await this.prisma.sale.count({ where: { customerId: id } });

    if (salesCount > 0) {
      // Cannot hard delete when sales exist -> Soft delete / deactivate (CUS-06)
      return this.prisma.customer.update({
        where: { id },
        data: { isActive: false },
      });
    }

    // Hard delete only by Administrator when no sales exist (CUS-06)
    if (userRole !== UserRole.ADMIN) {
      // Soft-deactivate if not admin
      return this.prisma.customer.update({
        where: { id },
        data: { isActive: false },
      });
    }

    // Hard delete by Admin
    await this.prisma.telegramChat.deleteMany({ where: { customerId: id } });
    await this.prisma.inquiry.deleteMany({ where: { customerId: id } });
    await this.prisma.supportCase.deleteMany({ where: { customerId: id } });
    await this.prisma.notification.deleteMany({ where: { customerId: id } });
    return this.prisma.customer.delete({ where: { id } });
  }

  /**
   * CUS-07: Merge two duplicate customer records
   */
  async merge(dto: MergeCustomersDto) {
    if (dto.targetId === dto.sourceId) {
      throw new BadRequestException('Target and source customers must be different');
    }

    const [target, source] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: dto.targetId } }),
      this.prisma.customer.findUnique({ where: { id: dto.sourceId } }),
    ]);

    if (!target) throw new NotFoundException('Target customer not found');
    if (!source) throw new NotFoundException('Source customer not found');

    // Run merge in single transaction
    await this.prisma.$transaction(async (tx) => {
      // 1. Move all inquiries to target
      await tx.inquiry.updateMany({
        where: { customerId: source.id },
        data: { customerId: target.id },
      });

      // 2. Move all sales to target
      await tx.sale.updateMany({
        where: { customerId: source.id },
        data: { customerId: target.id },
      });

      // 3. Move all support cases to target
      await tx.supportCase.updateMany({
        where: { customerId: source.id },
        data: { customerId: target.id },
      });

      // 4. Move all notifications to target
      await tx.notification.updateMany({
        where: { customerId: source.id },
        data: { customerId: target.id },
      });

      // 5. Move telegram chats to target if target has none
      const targetChats = await tx.telegramChat.count({ where: { customerId: target.id } });
      if (targetChats === 0) {
        await tx.telegramChat.updateMany({
          where: { customerId: source.id },
          data: { customerId: target.id },
        });
      } else {
        await tx.telegramChat.deleteMany({ where: { customerId: source.id } });
      }

      // 6. Deactivate source customer
      await tx.customer.update({
        where: { id: source.id },
        data: {
          isActive: false,
          notes: `${source.notes || ''}\n[Merged into ${target.id} on ${new Date().toISOString()}]`,
        },
      });
    });

    return { message: 'Customers successfully merged', targetId: target.id };
  }

  /**
   * CUS-04: Customer timeline of all activities
   */
  async getTimeline(id: string) {
    await this.findOne(id);

    const [inquiries, sales, supportCases, notifications] = await Promise.all([
      this.prisma.inquiry.findMany({
        where: { customerId: id },
        select: { id: true, reference: true, status: true, tripType: true, origin: true, destination: true, createdAt: true },
      }),
      this.prisma.sale.findMany({
        where: { customerId: id },
        select: { id: true, reference: true, ticketStatus: true, amountDue: true, currency: true, createdAt: true },
      }),
      this.prisma.supportCase.findMany({
        where: { customerId: id },
        select: { id: true, reference: true, subject: true, status: true, priority: true, createdAt: true },
      }),
      this.prisma.notification.findMany({
        where: { customerId: id },
        select: { id: true, type: true, status: true, body: true, sentAt: true, createdAt: true },
      }),
    ]);

    const timeline = [
      ...inquiries.map((i) => ({ type: 'INQUIRY', data: i, timestamp: i.createdAt })),
      ...sales.map((s) => ({ type: 'SALE', data: s, timestamp: s.createdAt })),
      ...supportCases.map((c) => ({ type: 'SUPPORT_CASE', data: c, timestamp: c.createdAt })),
      ...notifications.map((n) => ({ type: 'NOTIFICATION', data: n, timestamp: n.sentAt || n.createdAt })),
    ];

    timeline.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    return timeline;
  }

  /**
   * CUS-05 & TG-02: Generate deep-link one-time code (valid 7 days)
   */
  async generateTelegramLinkCode(id: string) {
    const customer = await this.findOne(id);
    const linkCode = uuidv4().replace(/-/g, '').substring(0, 16);
    const linkCodeExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await this.prisma.telegramChat.create({
      data: {
        chatId: BigInt(0), // Will be set on /start
        linkCode,
        linkCodeExpiresAt,
        customerId: customer.id,
        status: 'pending',
      },
    });

    const botUsername = process.env.TELEGRAM_BOT_USERNAME || 'TravelAgencyEtBot';
    const deepLink = `https://t.me/${botUsername}?start=${linkCode}`;

    return {
      linkCode,
      deepLink,
      expiresAt: linkCodeExpiresAt,
    };
  }

  /**
   * Unlink Telegram chat
   */
  async unlinkTelegram(id: string) {
    await this.findOne(id);
    await this.prisma.telegramChat.deleteMany({
      where: { customerId: id },
    });
    return { message: 'Telegram unlinked successfully' };
  }
}

