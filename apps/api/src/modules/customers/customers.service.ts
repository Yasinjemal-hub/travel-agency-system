import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../../common/decorators/audit-context.decorator';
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

const TELEGRAM_SUMMARY = {
  select: { chatId: true, username: true, status: true, linkedAt: true },
} as const;

/** chatId is a BigInt, which JSON.stringify cannot serialize. */
function serializeChats<T extends { telegramChats?: Array<{ chatId: bigint }> }>(c: T) {
  if (!c.telegramChats) return c;
  return {
    ...c,
    telegramChats: c.telegramChats.map((t) => ({ ...t, chatId: t.chatId.toString() })),
  };
}

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  private duplicatePhone(existing: { id: string; fullName: string }, phone: string) {
    return new ConflictException({
      code: 'DUPLICATE_PHONE',
      message: `A customer with phone number ${phone} already exists (${existing.fullName})`,
      fields: { existingCustomerId: existing.id, existingCustomer: existing },
    });
  }

  private async audit(
    tx: Prisma.TransactionClient,
    ctx: AuditContext | undefined,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        userId: ctx?.userId ?? null,
        action,
        entityType: 'customers',
        entityId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: ctx?.ipAddress ?? null,
      },
    });
  }

  private isUniquePhoneViolation(err: unknown): boolean {
    return (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002' &&
      String((err.meta as any)?.target ?? '').includes('phone')
    );
  }

  /**
   * CUS-01 & CUS-02: Create customer with E.164 phone check.
   * Customer row and audit entry are written in one transaction.
   */
  async create(dto: CreateCustomerDto, audit?: AuditContext) {
    const phone = normalizePhone(dto.phone);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // CUS-02: Prevent duplicate customers by phone number
        const existing = await tx.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);

        const customer = await tx.customer.create({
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
            createdBy: audit?.userId ?? undefined,
            isActive: true,
          },
          include: { telegramChats: TELEGRAM_SUMMARY },
        });
        await this.audit(tx, audit, 'CREATE', customer.id, null, customer);
        return customer;
      });
      return serializeChats(created);
    } catch (err) {
      // Concurrent request won the race on the unique index
      if (this.isUniquePhoneViolation(err)) {
        const existing = await this.prisma.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);
      }
      throw err;
    }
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
          telegramChats: TELEGRAM_SUMMARY,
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

    return { data: data.map(serializeChats), total, page, pageSize };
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
      ...serializeChats(customer),
      telegramStatus,
    };
  }

  /**
   * CUS-01: Update customer profile (row + audit entry in one transaction)
   */
  async update(id: string, dto: UpdateCustomerDto, audit?: AuditContext) {
    const phone = dto.phone ? normalizePhone(dto.phone) : undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = await tx.customer.findUnique({ where: { id } });
        if (!before) throw new NotFoundException(`Customer with ID ${id} not found`);

        if (phone) {
          const conflict = await tx.customer.findFirst({
            where: { phone, NOT: { id } },
          });
          if (conflict) throw this.duplicatePhone(conflict, phone);
        }

        const after = await tx.customer.update({
          where: { id },
          data: {
            ...(dto.fullName && { fullName: dto.fullName }),
            ...(phone && { phone }),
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
        await this.audit(tx, audit, 'UPDATE', id, before, after);
        return after;
      });
    } catch (err) {
      if (phone && this.isUniquePhoneViolation(err)) {
        const existing = await this.prisma.customer.findUnique({ where: { phone } });
        if (existing) throw this.duplicatePhone(existing, phone);
      }
      throw err;
    }
  }

  /**
   * CUS-06: Deactivate (soft delete) or hard delete.
   * Hard delete only for ADMIN and only when the customer has no sales.
   */
  async remove(id: string, userRole: UserRole, audit?: AuditContext) {
    return this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer) throw new NotFoundException(`Customer with ID ${id} not found`);

      const salesCount = await tx.sale.count({ where: { customerId: id } });

      if (salesCount > 0 || userRole !== UserRole.ADMIN) {
        const deactivated = await tx.customer.update({
          where: { id },
          data: { isActive: false },
        });
        await this.audit(tx, audit, 'DEACTIVATE', id, customer, deactivated);
        return deactivated;
      }

      await tx.telegramChat.deleteMany({ where: { customerId: id } });
      await tx.inquiry.deleteMany({ where: { customerId: id } });
      await tx.supportCase.deleteMany({ where: { customerId: id } });
      await tx.notification.deleteMany({ where: { customerId: id } });
      const deleted = await tx.customer.delete({ where: { id } });
      await this.audit(tx, audit, 'DELETE', id, customer, null);
      return deleted;
    });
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

