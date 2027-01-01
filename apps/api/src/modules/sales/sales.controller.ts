import { Controller, Get, Post, Patch, Param, Body, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SalesService, SalesActor } from './sales.service';
import { CreateSaleDto, UpdateSaleDto, ChangeSaleStatusDto, IssueTicketsDto, RescheduleSaleDto, SaleListQueryDto } from './dto/sale.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: SalesActor['role'] }, audit?: AuditContext): SalesActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Every mutating route writes its own audit entry in the same transaction as the change (that is
 * the sale history), so the generic AuditInterceptor is skipped: it would copy whole response
 * bodies, including passenger passport numbers, into audit_logs.
 */
@ApiTags('Sales')
@Controller('sales')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'List / search sales; filter by customer, agent, status, currency, date (SAL-10)' })
  findAll(@Query() query: SaleListQueryDto, @CurrentUser() user: any) {
    return this.salesService.findAll(query, actorOf(user));
  }

  @Post()
  @SkipAutoAudit()
  @RequirePermission('SALES', 'CREATE')
  @ApiOperation({ summary: 'Create a sale directly, or convert an inquiry when inquiryId is given (SAL-01, INQ-07)' })
  create(@Body() dto: CreateSaleDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.salesService.create(dto, actorOf(user, audit));
  }

  @Get(':id')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Sale details with customer, agent, segments, passengers, source inquiry' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.salesService.findOne(id, actorOf(user));
  }

  @Patch(':id')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Update permitted sale information (price only before payment/issue)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSaleDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.salesService.update(id, dto, actorOf(user, audit));
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Change ticket status according to Table 3.3a; cancel with a reason (SAL-06)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeSaleStatusDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.salesService.changeStatus(id, dto, actorOf(user, audit));
  }

  @Post(':id/issue-tickets')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Issue tickets on a Paid sale: a ticket number per passenger and the issue date (SAL-07)' })
  issueTickets(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IssueTicketsDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.salesService.issueTickets(id, dto, actorOf(user, audit));
  }

  @Post(':id/reschedule')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Change the flights of a paid or ticketed sale; its departure reminders move with them (SAL-08)' })
  reschedule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleSaleDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.salesService.reschedule(id, dto, actorOf(user, audit));
  }

  @Get(':id/payment-details')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'The message with the amount to pay and the bank accounts, as the customer will read it (CR-004)' })
  paymentDetails(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.salesService.paymentDetails(id, actorOf(user));
  }

  @Post(':id/payment-details')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Send the payment details to the customer on Telegram (CR-004)' })
  sendPaymentDetails(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.salesService.sendPaymentDetails(id, actorOf(user, audit));
  }

  @Get(':id/reminders')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Departure reminders of a sale with their send time and status (SAL-07, SAL-08)' })
  reminders(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.salesService.reminders(id, actorOf(user));
  }

  @Get(':id/history')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Sale history: creation, edits with before/after, reassignment, status changes' })
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.salesService.history(id, actorOf(user));
  }
}
