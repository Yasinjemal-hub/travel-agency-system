import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { ConversationEventsService } from './conversation-events.service';
import { ConversationAccessGuard } from './conversation-access.guard';
import type { StaffActor } from './conversation-access';
import { ConversationsService } from './conversations.service';
import {
  AssignConversationDto,
  ChangeConversationStatusDto,
  ConversationListQueryDto,
  LinkSupportCaseDto,
  SendMessageDto,
} from './dto/conversation.dto';

const actorOf = (user: any): StaffActor => ({
  id: user.id,
  role: user.role,
});

@ApiTags('Conversations (Agent Inbox)')
@Controller('conversations')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class ConversationsController {
  constructor(
    private readonly service: ConversationsService,
    private readonly events: ConversationEventsService,
  ) {}

  @Get()
  @RequirePermission('CONVERSATIONS', 'READ')
  @ApiOperation({ summary: 'List customer conversations for agent inbox with filters' })
  findAll(@Query() query: ConversationListQueryDto, @CurrentUser() user: any) {
    return this.service.listAgentConversations(actorOf(user), query);
  }

  @Get('stats')
  @RequirePermission('CONVERSATIONS', 'READ')
  @ApiOperation({ summary: 'Inbox statistics (open count, pending count, unread, assigned to me)' })
  getStats(@CurrentUser() user: any) {
    return this.service.getInboxStats(actorOf(user));
  }

  @Get('inbox/stream')
  @RequirePermission('CONVERSATIONS', 'READ')
  @Sse()
  @ApiOperation({ summary: 'Stream inbox-wide conversation events (real-time notifications)' })
  streamInbox(@CurrentUser() user: any): Observable<MessageEvent> {
    return this.events.streamForStaff(actorOf(user));
  }

  @Get(':id')
  @RequirePermission('CONVERSATIONS', 'READ')
  @ApiOperation({ summary: 'Conversation details with customer history, linked bookings/support, and messages' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.getAgentConversation(actorOf(user), id);
  }

  @Get(':id/stream')
  @UseGuards(ConversationAccessGuard)
  @RequirePermission('CONVERSATIONS', 'READ')
  @Sse()
  @ApiOperation({ summary: 'Stream real-time messages and updates for a specific conversation' })
  streamConversation(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any): Observable<MessageEvent> {
    return this.events.streamForConversation(id, actorOf(user));
  }

  @Post(':id/messages')
  @SkipAutoAudit()
  @RequirePermission('CONVERSATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Send agent reply to customer (portal + linked Telegram)' })
  reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: any,
  ) {
    return this.service.sendAgentReply(actorOf(user), id, dto);
  }

  @Patch(':id/assign')
  @SkipAutoAudit()
  @RequirePermission('CONVERSATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Assign conversation to staff agent or unassign' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignConversationDto,
    @CurrentUser() user: any,
  ) {
    return this.service.assignConversation(actorOf(user), id, dto);
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('CONVERSATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Change conversation status (OPEN, PENDING, RESOLVED, CLOSED)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeConversationStatusDto,
    @CurrentUser() user: any,
  ) {
    return this.service.changeStatus(actorOf(user), id, dto.status);
  }

  @Post(':id/link-support')
  @SkipAutoAudit()
  @RequirePermission('CONVERSATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Link conversation to an existing support case' })
  linkSupport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkSupportCaseDto,
    @CurrentUser() user: any,
  ) {
    return this.service.linkSupportCase(actorOf(user), id, dto.supportCaseId);
  }
}
