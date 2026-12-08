import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { CreateUserDto, UpdateUserDto, ResetPasswordDto } from './dto/users.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Users')
@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequirePermission('USERS_AUDIT', 'READ')
  @ApiOperation({ summary: 'List users with pagination and search (USR-01)' })
  findAll(
    @Query() query: PaginationQueryDto,
    @Query('role') role?: UserRole,
  ) {
    return this.usersService.findAll({ ...query, role });
  }

  @Post()
  @RequirePermission('USERS_AUDIT', 'CREATE')
  @ApiOperation({ summary: 'Create user with temporary password (USR-01, USR-02)' })
  create(@Body() dto: CreateUserDto, @AuditCtx() audit?: AuditContext) {
    return this.usersService.create(dto, audit);
  }

  @Get(':id')
  @RequirePermission('USERS_AUDIT', 'READ')
  @ApiOperation({ summary: 'Get user details by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.findOne(id);
  }

  @Patch(':id')
  @SkipAutoAudit() // the service writes the entry with before/after (SEC-05)
  @RequirePermission('USERS_AUDIT', 'UPDATE')
  @ApiOperation({ summary: 'Edit or deactivate a user (USR-01)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @AuditCtx() audit?: AuditContext,
  ) {
    return this.usersService.update(id, dto, audit);
  }

  @Post(':id/reset-password')
  @RequirePermission('USERS_AUDIT', 'UPDATE')
  @ApiOperation({ summary: 'Reset user password with temporary password (USR-02)' })
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
    @AuditCtx() audit?: AuditContext,
  ) {
    return this.usersService.resetPassword(id, dto, audit);
  }
}

