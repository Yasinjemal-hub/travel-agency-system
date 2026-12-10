import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogQueryDto } from './dto/audit-log-query.dto';
import { diffAuditSnapshots, stringifyAuditPayload } from './utils/audit-redactor';

export interface CreateAuditEntryInput {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
  tx?: Prisma.TransactionClient | PrismaService;
}

export interface FormattedAuditLog {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  createdAt: Date;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  changedFields: string[];
  before: unknown;
  after: unknown;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records an audit log event.
   * If a Prisma transaction client (tx) is provided, the record is written
   * transactionally inside that transaction boundary.
   */
  async log(entry: CreateAuditEntryInput) {
    const client = entry.tx || this.prisma;

    const safeEntityId =
      entry.entityId && UUID_REGEX.test(entry.entityId) ? entry.entityId : null;
    const safeUserId =
      entry.userId && UUID_REGEX.test(entry.userId) ? entry.userId : null;

    const beforeString = stringifyAuditPayload(entry.before);
    const afterString = stringifyAuditPayload(entry.after);

    try {
      return await client.auditLog.create({
        data: {
          userId: safeUserId,
          action: entry.action,
          entityType: entry.entityType,
          entityId: safeEntityId,
          before: beforeString,
          after: afterString,
          ipAddress: entry.ipAddress || null,
        },
      });
    } catch (err) {
      this.logger.warn(`Failed to write audit log [${entry.action}] on [${entry.entityType}]: ${err}`);
      if (entry.tx) {
        // If part of an explicit transaction, rethrow to preserve transaction atomicity
        throw err;
      }
      return null;
    }
  }

  /**
   * Retrieves a paginated list of audit logs matching filters.
   */
  async findMany(query: AuditLogQueryDto) {
    const { page = 1, pageSize = 25, entityType, entityId, userId, action, startDate, endDate, q } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.AuditLogWhereInput = {};

    if (entityType) {
      where.entityType = { equals: entityType, mode: 'insensitive' };
    }

    if (entityId) {
      where.entityId = entityId;
    }

    if (userId) {
      where.userId = userId;
    }

    if (action) {
      where.action = { equals: action, mode: 'insensitive' };
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) {
        where.createdAt.gte = new Date(startDate);
      }
      if (endDate) {
        where.createdAt.lte = new Date(endDate);
      }
    }

    if (q) {
      where.OR = [
        { action: { contains: q, mode: 'insensitive' } },
        { entityType: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const data: FormattedAuditLog[] = rows.map((r) => this.formatLog(r));

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Retrieves a single audit log by ID with change diff.
   */
  async findOne(id: string): Promise<FormattedAuditLog> {
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    });

    if (!row) {
      throw new NotFoundException(`Audit log entry with ID ${id} not found`);
    }

    return this.formatLog(row);
  }

  /**
   * Retrieves chronological audit history for a specific entity.
   */
  async getEntityHistory(entityType: string, entityId: string): Promise<FormattedAuditLog[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entityType: { equals: entityType, mode: 'insensitive' },
        entityId,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    });

    return rows.map((r) => this.formatLog(r));
  }

  private formatLog(raw: any): FormattedAuditLog {
    const beforeParsed = this.safeParseJson(raw.before);
    const afterParsed = this.safeParseJson(raw.after);

    return {
      id: raw.id,
      userId: raw.userId,
      action: raw.action,
      entityType: raw.entityType,
      entityId: raw.entityId,
      ipAddress: raw.ipAddress,
      createdAt: raw.createdAt,
      user: raw.user || null,
      changedFields: diffAuditSnapshots(raw.before, raw.after),
      before: beforeParsed,
      after: afterParsed,
    };
  }

  private safeParseJson(value: string | null): unknown {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
}
