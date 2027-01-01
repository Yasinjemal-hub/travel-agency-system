import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CustomersService } from './customers.service';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  MergeCustomersDto,
  CustomerFilterDto,
  HistoryQueryDto,
  UpdateCustomerStatusDto,
  AssignCustomerAgentDto,
  SendCustomerEmailDto,
  TelegramLinkCodeDto,
} from './dto/customer.dto';
import { CustomerEmailService } from './customer-email.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Customers')
@Controller('customers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class CustomersController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly customerEmail: CustomerEmailService,
  ) {}

  @Get()
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'List and search customers (CUS-03)' })
  findAll(@Query() query: CustomerFilterDto, @CurrentUser() user: { id: string; role: UserRole }) {
    return this.customersService.findAll(query, user);
  }

  @Patch(':id/assign-agent')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({
    summary:
      'Assign, reassign or release the account agent. Admin/Manager: anyone (or null to unassign). Sales/Support agent: claim an unassigned customer for themselves, or release their own.',
  })
  assignAgent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignCustomerAgentDto,
    @CurrentUser() user: { id: string; role: UserRole },
    @AuditCtx() audit: AuditContext,
  ) {
    return this.customersService.assignAgent(id, dto, user, audit);
  }

  @Post(':id/email')
  @SkipAutoAudit()
  @RateLimit({ scope: 'customer-email', limit: 10, windowSeconds: 60 })
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({
    summary:
      'E-mail the customer. Admin/Manager: any customer; Sales/Support agent: only customers assigned to them. Queued through the customer e-mail queue, shown in the timeline and audited.',
  })
  sendEmail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendCustomerEmailDto,
    @CurrentUser() user: { id: string; role: UserRole },
    @AuditCtx() audit: AuditContext,
  ) {
    return this.customerEmail.send(id, dto, user, audit);
  }

  @Post()
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'CREATE')
  @ApiOperation({ summary: 'Create new customer profile (CUS-01, CUS-02)' })
  async create(@Body() dto: CreateCustomerDto, @AuditCtx() audit: AuditContext, @CurrentUser('role') role: UserRole) {
    return this.customersService.forRole(await this.customersService.create(dto, audit), role);
  }

  @Get(':id')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Get customer profile with tabs and status (CUS-04, CUS-05). Passport data is only for roles that sell (SEC-09): masked, or in full with ?revealPassport=true, which is audited' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { role: UserRole },
    @AuditCtx() audit: AuditContext,
    @Query('revealPassport') revealPassport?: string,
  ) {
    return this.customersService.findOne(id, user, audit, revealPassport === 'true');
  }

  @Patch(':id')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Update customer profile or deactivate (CUS-01, CUS-06)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
    @AuditCtx() audit: AuditContext,
    @CurrentUser('role') role: UserRole,
  ) {
    return this.customersService.forRole(await this.customersService.update(id, dto, audit), role);
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Activate or deactivate a customer; history is kept (CUS-06)' })
  async setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerStatusDto,
    @AuditCtx() audit: AuditContext,
    @CurrentUser('role') role: UserRole,
  ) {
    return this.customersService.forRole(await this.customersService.setStatus(id, dto.isActive, audit), role);
  }

  @Delete(':id')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'DELETE')
  @ApiOperation({ summary: 'Deactivate or hard delete customer (CUS-06)' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('role') role: UserRole,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.customersService.remove(id, role, audit);
  }

  // `/history` is the documented name; `/timeline` is kept because the portal already uses it.
  @Get([':id/history', ':id/timeline'])
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Customer history / activity timeline, newest first (CUS-04)' })
  getTimeline(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: HistoryQueryDto,
    @CurrentUser('role') role: UserRole,
  ) {
    return this.customersService.getTimeline(id, query, role);
  }

  @Get(':id/telegram-messages')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Telegram messages exchanged with the customer, newest first (CUS-05)' })
  getTelegramMessages(@Param('id', ParseUUIDPipe) id: string, @Query() query: HistoryQueryDto) {
    return this.customersService.getTelegramMessages(id, query);
  }

  @Get(':id/travel-history')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Upcoming and past trips from the customer sales (CUS-04)' })
  getTravelHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.getTravelHistory(id);
  }

  @Post(':id/telegram-link-code')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Generate Telegram 7-day deep-link code and send it to the customer if they wrote to the bot (CUS-05, TG-02)' })
  generateTelegramLinkCode(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TelegramLinkCodeDto, @AuditCtx() audit: AuditContext) {
    return this.customersService.generateTelegramLinkCode(id, audit, dto?.contactId);
  }

  @Delete(':id/telegram-link')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Unlink Telegram chat from customer' })
  unlinkTelegram(@Param('id', ParseUUIDPipe) id: string, @AuditCtx() audit: AuditContext) {
    return this.customersService.unlinkTelegram(id, audit);
  }

  @Post('merge')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Merge two duplicate customer records (CUS-07)' })
  merge(@Body() dto: MergeCustomersDto, @CurrentUser('role') role: UserRole, @AuditCtx() audit: AuditContext) {
    return this.customersService.merge(dto, role, audit);
  }
}

