import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { ConversationsService } from './conversations.service';
import { SendToCustomerDto } from './dto/conversation.dto';

/** SRS 5.2 "POST /notifications/send (single)", table 3.8a "Send Telegram to one customer": everyone but finance. */
@ApiTags('Conversations (Agent Inbox)')
@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class TelegramSendController {
  constructor(private readonly conversations: ConversationsService) {}

  @Post('send')
  @SkipAutoAudit() // the service writes its own entry, without the text
  @RequirePermission('TELEGRAM_SEND', 'EXECUTE')
  @ApiOperation({ summary: 'Send a Telegram message to one customer; it opens (or continues) a chat, so the answer reaches the sender' })
  send(@Body() dto: SendToCustomerDto, @CurrentUser() user: any) {
    return this.conversations.sendToCustomer({ id: user.id, role: user.role }, dto);
  }
}
