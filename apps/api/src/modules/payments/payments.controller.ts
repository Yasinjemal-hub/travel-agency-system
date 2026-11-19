import { Controller, Get, Post, Patch, Param, Body, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PaymentsService, PaymentsActor } from './payments.service';
import { ChangePaymentStatusDto, CreatePaymentDto, PaymentFilterDto, PaymentListQueryDto, RefundPaymentDto } from './dto/payment.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: PaymentsActor['role'] }, audit?: AuditContext): PaymentsActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Permissions follow SRS Table 3.8a for "Payments and refunds":
 *   record = CREATE (Admin, Sales Agent on own sales, Finance); confirm / fail / cancel / refund = UPDATE
 *   (Admin, Finance); read = READ (everyone, agents see own sales only).
 * Every mutating route writes its own audit entry in the same transaction as the money movement, so the
 * generic AuditInterceptor is skipped (it would only duplicate it).
 */
@ApiTags('Payments')
@Controller('sales/:saleId/payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class SalePaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @SkipAutoAudit()
  @RequirePermission('PAYMENTS', 'CREATE')
  @ApiOperation({ summary: 'Record a (partial or full) payment against a sale; it starts PENDING until Finance confirms it' })
  record(
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: CreatePaymentDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.payments.record(saleId, dto, actorOf(user, audit));
  }

  @Get()
  @RequirePermission('PAYMENTS', 'READ')
  @ApiOperation({ summary: 'Payment history of a sale with its calculated balance (confirmed payments only)' })
  list(@Param('saleId', ParseUUIDPipe) saleId: string, @Query() filter: PaymentFilterDto, @CurrentUser() user: any) {
    return this.payments.listForSale(saleId, filter, actorOf(user));
  }
}

@ApiTags('Payments')
@Controller('payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('PAYMENTS', 'READ')
  @ApiOperation({ summary: 'Filter / search / paginate payments' })
  findAll(@Query() query: PaymentListQueryDto, @CurrentUser() user: any) {
    return this.payments.findAll(query, actorOf(user));
  }

  @Get(':id')
  @RequirePermission('PAYMENTS', 'READ')
  @ApiOperation({ summary: 'Payment details with its refunds, sale balance and audit trail' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.payments.findOne(id, actorOf(user));
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('PAYMENTS', 'UPDATE')
  @ApiOperation({ summary: 'Confirm, fail or cancel a PENDING payment (confirmed payments are never edited: refund them)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangePaymentStatusDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.payments.changeStatus(id, dto, actorOf(user, audit));
  }

  @Post(':id/refund')
  @SkipAutoAudit()
  @RequirePermission('PAYMENTS', 'UPDATE')
  @ApiOperation({ summary: 'Refund (all or part of) a CONFIRMED payment with a new negative entry; the original is preserved' })
  refund(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundPaymentDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.payments.refund(id, dto, actorOf(user, audit));
  }
}
