import { Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { ListNotificationsQueryDto } from './dto/notification.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';

/**
 * Every authenticated user has an inbox of their own. Only administrators can look at another user's notifications
 * (read-only) or re-queue a failed external delivery. Read/archive churn is not audited.
 */
@ApiTags('Notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My notifications (filter by type, channel, delivery status, unread); administrators may pass userId' })
  list(@Query() q: ListNotificationsQueryDto, @CurrentUser() user: any) {
    return this.notifications.list(user, q);
  }

  // Declared before ':id' routes so "read-all" is never parsed as an id.
  @Patch('read-all')
  @SkipAutoAudit()
  @ApiOperation({ summary: 'Mark all of my unread notifications as read' })
  readAll(@CurrentUser() user: any) {
    return this.notifications.markAllRead(user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One notification (own, or any for administrators)' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.notifications.get(user, id);
  }

  @Patch(':id/read')
  @SkipAutoAudit()
  @ApiOperation({ summary: 'Mark one of my notifications as read' })
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.notifications.markRead(user, id);
  }

  @Delete(':id')
  @SkipAutoAudit()
  @ApiOperation({ summary: 'Archive one of my notifications (hidden from the inbox, kept for the record)' })
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.notifications.archive(user, id);
  }

  @Post(':id/retry')
  @RequirePermission('USERS_AUDIT', 'UPDATE') // administrators only
  @ApiOperation({ summary: 'Administrators: re-queue and retry a failed Telegram / e-mail notification' })
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.retry(id);
  }
}
