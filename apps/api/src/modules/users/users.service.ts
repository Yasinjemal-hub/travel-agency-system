import {
  Injectable,
  ConflictException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateUserDto, UpdateUserDto, ResetPasswordDto } from './dto/users.dto';
import { PaginationQueryDto, PaginatedResult } from '../../common/dto/pagination-query.dto';
import { UserRole, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuditContext } from '../../common/decorators/audit-context.decorator';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    @Optional() private auditService?: AuditService,
  ) { }

  async findAll(query: PaginationQueryDto & { role?: UserRole }) {
    const { page = 1, pageSize = 25, q, role } = query;
    const skip = (page - 1) * pageSize;

    const where: Prisma.UserWhereInput = {};
    if (role) {
      where.role = role;
    }
    if (q) {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return { data, total, page, pageSize };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  async create(dto: CreateUserDto, audit?: AuditContext) {
    // Login looks users up by the lower-cased address, so that is how they must be stored (and compared for duplicates).
    const email = dto.email.toLowerCase().trim();
    const existing = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.temporaryPassword, 12);

    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email,
        passwordHash,
        role: dto.role,
        isActive: true,
        mustChangePassword: true, // USR-02: must change on first login
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    if (this.auditService) {
      await this.auditService.log({
        userId: audit?.userId,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: user.id,
        before: null,
        after: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          isActive: user.isActive,
        },
        ipAddress: audit?.ipAddress,
      });
    }

    return user;
  }

  async update(id: string, dto: UpdateUserDto, audit?: AuditContext) {
    const current = await this.findOne(id);

    if (dto.email) {
      const emailConflict = await this.prisma.user.findFirst({
        where: { email: dto.email.toLowerCase().trim(), NOT: { id } },
      });
      if (emailConflict) {
        throw new ConflictException('Email is already taken by another user');
      }
    }

    // A deactivated user or one whose role changed must log in again: existing refresh tokens are revoked.
    if ((dto.isActive === false && current?.isActive) || (dto.role && current && dto.role !== current.role)) {
      await this.prisma.refreshToken.deleteMany({ where: { userId: id } });
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name && { name: dto.name }),
        ...(dto.email && { email: dto.email.toLowerCase().trim() }),
        ...(dto.role && { role: dto.role }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    if (this.auditService) {
      const isRoleChange = dto.role && current && dto.role !== current.role;
      const isDeactivation = dto.isActive === false && current.isActive;
      const action = isDeactivation
        ? 'USER_DEACTIVATED'
        : isRoleChange
          ? 'ROLE_CHANGED'
          : 'USER_UPDATED';

      await this.auditService.log({
        userId: audit?.userId,
        action,
        entityType: 'user',
        entityId: id,
        before: {
          name: current.name,
          email: current.email,
          role: current.role,
          isActive: current.isActive,
        },
        after: {
          name: updated.name,
          email: updated.email,
          role: updated.role,
          isActive: updated.isActive,
        },
        ipAddress: audit?.ipAddress,
      });
    }

    return updated;
  }

  async resetPassword(id: string, dto: ResetPasswordDto, audit?: AuditContext) {
    const current = await this.findOne(id);
    const passwordHash = await bcrypt.hash(dto.temporaryPassword, 12);

    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash,
        mustChangePassword: true, // USR-02
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    await this.prisma.refreshToken.deleteMany({ where: { userId: id } }); // the old password's sessions end now

    if (this.auditService) {
      await this.auditService.log({
        userId: audit?.userId,
        action: 'PASSWORD_RESET',
        entityType: 'user',
        entityId: id,
        before: { id, mustChangePassword: current.mustChangePassword },
        after: { id, mustChangePassword: true },
        ipAddress: audit?.ipAddress,
      });
    }

    return { message: 'Password reset successfully. User must change it at next login.' };
  }
}

