import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuditService } from './audit.service';
import { AuditLogQueryDto } from './dto/audit-log-query.dto';

@ApiTags('Audit Logs')
@Controller('audit-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('USERS_AUDIT', 'READ')
  @ApiOperation({
    summary: 'List system audit logs with filtering and pagination',
    description: 'Requires USERS_AUDIT:READ permission (restricted to ADMIN and MANAGER roles). Audit logs are immutable.',
  })
  @ApiResponse({ status: 200, description: 'Paginated audit log records returned successfully' })
  @ApiResponse({ status: 403, description: 'Forbidden - User lacks USERS_AUDIT permission' })
  findAll(@Query() query: AuditLogQueryDto) {
    return this.auditService.findMany(query);
  }

  @Get(':id')
  @RequirePermission('USERS_AUDIT', 'READ')
  @ApiOperation({
    summary: 'Get a single audit log entry with detailed diff',
    description: 'Returns audit metadata with parsed before and after snapshots and changed fields list.',
  })
  @ApiResponse({ status: 200, description: 'Audit log record returned successfully' })
  @ApiResponse({ status: 404, description: 'Audit log record not found' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.auditService.findOne(id);
  }

  @Get('entity/:entityType/:entityId')
  @RequirePermission('USERS_AUDIT', 'READ')
  @ApiOperation({
    summary: 'Get chronological audit timeline for a specific entity',
    description: 'Returns all lifecycle events recorded for a given entity type and ID.',
  })
  @ApiResponse({ status: 200, description: 'Audit timeline returned successfully' })
  getEntityHistory(
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ) {
    return this.auditService.getEntityHistory(entityType, entityId);
  }
}
