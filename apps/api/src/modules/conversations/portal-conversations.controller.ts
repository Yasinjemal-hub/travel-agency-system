import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { CustomerJwtGuard } from '../customer-portal/customer-jwt.guard';
import { ConversationEventsService } from './conversation-events.service';
import { ConversationsService } from './conversations.service';
import {
  CreateCustomerConversationDto,
  SendMessageDto,
} from './dto/conversation.dto';

const customerIdOf = (req: Request): string => (req.user as { customerId: string }).customerId;

@ApiExcludeController()
@Controller('portal/conversations')
@UseGuards(CustomerJwtGuard)
export class PortalConversationsController {
  constructor(
    private readonly service: ConversationsService,
    private readonly events: ConversationEventsService,
  ) {}

  @Post()
  @SkipAutoAudit()
  @HttpCode(HttpStatus.CREATED)
  create(@Req() req: Request, @Body() dto: CreateCustomerConversationDto) {
    return this.service.createCustomerConversation(customerIdOf(req), dto);
  }

  @Get()
  list(@Req() req: Request) {
    return this.service.listCustomerConversations(customerIdOf(req));
  }

  @Get('stream')
  @Sse()
  streamAll(@Req() req: Request): Observable<MessageEvent> {
    return this.events.streamForCustomer(customerIdOf(req));
  }

  @Get(':id')
  findOne(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getCustomerConversation(customerIdOf(req), id);
  }

  @Get(':id/stream')
  @Sse()
  async streamConversation(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string): Promise<Observable<MessageEvent>> {
    // Ownership first (404 for a foreign or unknown conversation): the stream carries message text and names.
    // Nest awaits this before opening the event stream, so a refusal is an ordinary HTTP error.
    await this.service.assertCustomerOwnsConversation(customerIdOf(req), id);
    return this.events.streamForConversation(id);
  }

  @Post(':id/messages')
  @SkipAutoAudit()
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.service.sendCustomerMessage(customerIdOf(req), id, dto);
  }
}
