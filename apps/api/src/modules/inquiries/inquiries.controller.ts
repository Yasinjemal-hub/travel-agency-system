import {
  Controller,
  Delete,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { InquiriesService, InquiryActor } from './inquiries.service';
import {
  CreateInquiryDto,
  UpdateInquiryDto,
  AssignInquiryDto,
  ChangeInquiryStatusDto,
  ChooseOptionsDto,
  CreateInquiryOptionDto,
  CreateInquiryNoteDto,
  ConvertInquiryToSaleDto,
  InquiryListQueryDto,
} from './dto/inquiry.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: InquiryActor['role'] }, audit?: AuditContext): InquiryActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Every mutating route writes its own audit entries in the same transaction as the change
 * (they are the inquiry history), so the generic AuditInterceptor is skipped: it would copy whole
 * response bodies, including internal notes, into audit_logs.
 */
@ApiTags('Inquiries')
@Controller('inquiries')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class InquiriesController {
  constructor(private readonly inquiriesService: InquiriesService) {}

  @Get()
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'List / search inquiries; filter by status, agent, customer, follow-up due, overdue (INQ-03, INQ-08)' })
  findAll(@Query() query: InquiryListQueryDto, @CurrentUser() user: any) {
    return this.inquiriesService.findAll(query, actorOf(user));
  }

  @Post()
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'CREATE')
  @ApiOperation({ summary: 'Register a new inquiry for an active customer (INQ-01)' })
  create(@Body() dto: CreateInquiryDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.inquiriesService.create(dto, actorOf(user, audit));
  }

  @Get(':id')
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'Inquiry details, options, sale link; internal notes for authorised roles' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.inquiriesService.findOne(id, actorOf(user));
  }

  @Patch(':id')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Update trip details, budget or schedule a follow-up (INQ-01)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInquiryDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.update(id, dto, actorOf(user, audit));
  }

  @Patch(':id/assign')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Assign, reassign or self-assign an inquiry (INQ-03)' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignInquiryDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.assign(id, dto, actorOf(user, audit));
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Change inquiry status according to the state machine (INQ-06)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeInquiryStatusDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.changeStatus(id, dto, actorOf(user, audit));
  }

  @Post(':id/options')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Record a flight option (INQ-04)' })
  addOption(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateInquiryOptionDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.addOption(id, dto, actorOf(user, audit));
  }

  @Patch(':id/options/:optionId')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Correct a flight option (INQ-04)' })
  updateOption(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('optionId', ParseUUIDPipe) optionId: string,
    @Body() dto: CreateInquiryOptionDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.updateOption(id, optionId, dto, actorOf(user, audit));
  }

  @Delete(':id/options/:optionId')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Remove a flight option (INQ-04)' })
  removeOption(@Param('id', ParseUUIDPipe) id: string, @Param('optionId', ParseUUIDPipe) optionId: string, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.inquiriesService.removeOption(id, optionId, actorOf(user, audit));
  }

  @Post(':id/notes')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Add an internal (staff-only) note' })
  addNote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateInquiryNoteDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.addNote(id, dto, actorOf(user, audit));
  }

  @Get(':id/history')
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'Inquiry history: status changes, assignments, edits, options, notes, conversion (INQ-06)' })
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.inquiriesService.history(id, actorOf(user));
  }

  @Get(':id/preview-options')
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'Preview options message and check Telegram status (INQ-05, INQ-09)' })
  async previewOptions(@Param('id', ParseUUIDPipe) id: string, @Query() choice: ChooseOptionsDto, @CurrentUser() user: any) {
    const { outgoing: _outgoing, ...preview } = await this.inquiriesService.previewOptions(id, actorOf(user), choice.optionIds);
    return preview;
  }

  @Post(':id/send-options')
  @SkipAutoAudit()
  @HttpCode(200)
  @RequirePermission('TELEGRAM_SEND', 'EXECUTE')
  @ApiOperation({ summary: 'Send flight options to customer via Telegram (INQ-05)' })
  sendOptions(@Param('id', ParseUUIDPipe) id: string, @Body() choice: ChooseOptionsDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.inquiriesService.sendOptions(id, actorOf(user, audit), choice?.optionIds);
  }

  @Post(':id/convert')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Convert inquiry to a sale from a chosen option (INQ-07, pre-fills SAL-01)' })
  convertToSale(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertInquiryToSaleDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.inquiriesService.convertToSale(id, dto, actorOf(user, audit));
  }
}
