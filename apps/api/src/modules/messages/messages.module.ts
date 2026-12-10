import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { MessageListQueryDto, PreviewBroadcastDto, SendBroadcastDto } from './messages.dto';
import { MessagesService } from './messages.service';

/** SRS "Messages" screen: Administrator and Manager only. A failed message is retried through POST /integrations/deliveries/customer/:id/retry. */
@ApiTags('Messages')
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class MessagesController {
  constructor(private readonly service: MessagesService) {}

  @Get('messages')
  @RequirePermission('INTEGRATIONS', 'READ')
  @ApiOperation({ summary: 'History of every message to customers; filter by status, type, channel, date, customer (TG-08)' })
  list(@Query() query: MessageListQueryDto) {
    return this.service.list(query);
  }

  @Get('broadcasts')
  @RequirePermission('BROADCASTS', 'EXECUTE')
  @ApiOperation({ summary: 'Broadcasts with their delivery counters' })
  broadcasts(@Query() q: PaginationQueryDto) {
    return this.service.broadcasts(q.page, q.pageSize);
  }

  @Post('broadcasts/preview')
  @HttpCode(200)
  @SkipAutoAudit() // reads only
  @RequirePermission('BROADCASTS', 'EXECUTE')
  @ApiOperation({ summary: 'Recipient count, how many have no linked chat, and a sample of the text (TG-07)' })
  preview(@Body() dto: PreviewBroadcastDto) {
    return this.service.preview(dto);
  }

  @Post('broadcasts')
  @SkipAutoAudit() // the service writes BROADCAST_SENT in the same transaction
  @RequirePermission('BROADCASTS', 'EXECUTE')
  @ApiOperation({ summary: 'Queue a broadcast after confirming the recipient count (TG-07)' })
  send(@Body() dto: SendBroadcastDto, @CurrentUser() user: { id: string }, @AuditCtx() audit: AuditContext) {
    return this.service.send(dto, { id: user.id, ipAddress: audit.ipAddress });
  }

  @Get('broadcasts/:id')
  @RequirePermission('BROADCASTS', 'EXECUTE')
  @ApiOperation({ summary: 'One broadcast with its delivery counters' })
  broadcast(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.broadcast(id);
  }
}

@Module({ controllers: [MessagesController], providers: [MessagesService] })
export class MessagesModule {}
