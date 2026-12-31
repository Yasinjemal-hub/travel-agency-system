import { Controller, Get, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Res, ServiceUnavailableException, StreamableFile, UseGuards, forwardRef } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import { hasPermission } from '../../../common/constants/permissions.matrix';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { contentDisposition, detectMime } from '../../attachments/file-type';
import type { StaffActor } from '../../conversations/conversation-access';
import { ConversationsService } from '../../conversations/conversations.service';
import { asProviderError } from '../common/provider-error';
import { TelegramProvider } from './telegram.provider';

const NOT_FOUND = () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });

/** Decided by the content, never by what the sender's phone claimed. Anything else can only be downloaded, not shown. */
const typeOf = (content: Buffer) => detectMime(content) ?? (content.subarray(0, 4).toString('latin1') === 'OggS' ? 'audio/ogg' : 'application/octet-stream');

/** Files people sent to the bot. They stay with Telegram: a copy on our disk would not survive a new deployment. */
@Injectable()
export class TelegramFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramProvider,
    @Inject(forwardRef(() => ConversationsService)) private readonly conversations: ConversationsService,
  ) {}

  async open(id: string, actor: StaffActor): Promise<{ fileName: string; type: string; content: Buffer }> {
    const file = await this.prisma.telegramFile.findUnique({ where: { id }, select: { fileId: true, fileName: true, message: { select: { conversationId: true } }, incoming: { select: { customerId: true } } } });
    if (!file) throw NOT_FOUND();
    // As visible as the place it is shown in: its chat, the customer's history, or the list of new contacts.
    if (file.message) {
      if (!hasPermission(actor.role, 'CONVERSATIONS', 'READ')) throw NOT_FOUND();
      await this.conversations.assertCanSee(actor, file.message.conversationId);
    } else if (!hasPermission(actor.role, 'CUSTOMERS', file.incoming.customerId ? 'READ' : 'CREATE')) throw NOT_FOUND();

    if (!this.telegram.api) throw new ServiceUnavailableException({ code: 'TELEGRAM_OFF', message: 'Telegram is not connected, so the file cannot be opened' });
    try {
      const content = await this.telegram.api.downloadFile(file.fileId);
      return { fileName: file.fileName, type: typeOf(content), content };
    } catch (e) {
      if (asProviderError(e).kind === 'PERMANENT') throw new NotFoundException({ code: 'FILE_UNAVAILABLE', message: 'Telegram no longer has this file. Ask the customer to send it again.' });
      throw new ServiceUnavailableException({ code: 'TELEGRAM_UNREACHABLE', message: 'Telegram did not answer. Please try again in a moment.' });
    }
  }
}

@ApiTags('Telegram')
@Controller('telegram-files')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class TelegramFilesController {
  constructor(private readonly files: TelegramFilesService) {}

  // Every staff role may read customers, so this only requires a staff login; the service applies the rules of the chat.
  @Get(':id')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'A photo or file a customer sent to the bot; only for people who may see the chat it came in' })
  async open(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @Res({ passthrough: true }) res: Response) {
    const f = await this.files.open(id, { id: user.id, role: user.role });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(f.content, { type: f.type, disposition: contentDisposition(f.fileName), length: f.content.length });
  }
}
