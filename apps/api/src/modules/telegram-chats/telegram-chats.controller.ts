import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ChatActor, TelegramChatsService } from './telegram-chats.service';
import { ChangeTelegramChatStatusDto, LinkTelegramDto, UpdateTelegramProfileDto, VerifyTelegramDto } from './dto/telegram-chat.dto';
import { TelegramContactsService } from './telegram-contacts.service';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { TelegramBotGuard } from './telegram-bot.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: ChatActor['role'] }, audit?: AuditContext): ChatActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Staff routes use the CUSTOMERS permissions (link/unlink/status = UPDATE, read = READ).
 * Every mutation writes its own audit entry in the same transaction, so the generic interceptor is skipped
 * (it would also copy the one-time token from the response into the audit log).
 */
@ApiTags('Telegram chats')
@Controller('telegram-chats')
export class TelegramChatsController {
  constructor(
    private readonly chats: TelegramChatsService,
    private readonly contacts: TelegramContactsService,
  ) {}

  /** For the roles that register customers (finance only reads them). */
  @Get('contacts')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @RequirePermission('CUSTOMERS', 'CREATE')
  @ApiOperation({ summary: 'People who wrote to the bot and are not linked to a customer yet, with their latest messages (CR-002)' })
  newContacts(@Query() query: PaginationQueryDto, @CurrentUser() user: any) {
    return this.contacts.list(query, user.role);
  }

  @Post('link')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Issue a one-time, expiring deep-link token for a customer (ownership is proven later by the bot)' })
  link(@Body() dto: LinkTelegramDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.chats.link(dto.customerId, actorOf(user, audit));
  }

  /** Called by the Telegram bot service only, never by staff or browsers. */
  @Post('verify')
  @UseGuards(TelegramBotGuard)
  @SkipAutoAudit()
  @ApiHeader({ name: 'x-telegram-bot-secret', required: true })
  @ApiOperation({ summary: 'Bot: consume the token and bind the verified Telegram identity to the customer' })
  verify(@Body() dto: VerifyTelegramDto, @AuditCtx() audit: AuditContext) {
    return this.chats.verify(dto, { id: null, ipAddress: audit.ipAddress });
  }

  @Patch('profile')
  @UseGuards(TelegramBotGuard)
  @SkipAutoAudit()
  @ApiHeader({ name: 'x-telegram-bot-secret', required: true })
  @ApiOperation({ summary: 'Bot: refresh username / name of a verified Telegram account' })
  profile(@Body() dto: UpdateTelegramProfileDto, @AuditCtx() audit: AuditContext) {
    return this.chats.updateProfile(dto, { id: null, ipAddress: audit.ipAddress });
  }

  @Get('customer/:customerId')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: "A customer's Telegram chat (identifiers masked unless administrator)" })
  forCustomer(@Param('customerId', ParseUUIDPipe) customerId: string, @CurrentUser() user: any) {
    return this.chats.getForCustomer(customerId, user.role);
  }

  @Patch(':id/status')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Activate / deactivate a verified chat' })
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeTelegramChatStatusDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.chats.setStatus(id, dto, actorOf(user, audit));
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @ApiBearerAuth()
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Unlink a Telegram account (or revoke a pending link)' })
  unlink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.chats.unlink(id, actorOf(user, audit));
  }
}
