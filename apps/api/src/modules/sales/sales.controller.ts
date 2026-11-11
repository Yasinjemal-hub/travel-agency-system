import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SalesService } from './sales.service';
import {
  CreateSaleDto,
  RecordPaymentDto,
  IssueTicketDto,
  ChangeTicketStatusDto,
} from './dto/sale.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TicketStatus } from '@prisma/client';

@ApiTags('Sales & Payments')
@Controller('sales')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'List sales with derived payment status and filters (SAL-03, SAL-10)' })
  findAll(
    @Query() query: PaginationQueryDto,
    @Query('ticketStatus') ticketStatus?: TicketStatus,
    @Query('customerId') customerId?: string,
    @CurrentUser() user?: any,
  ) {
    return this.salesService.findAll({ ...query, ticketStatus, customerId }, user);
  }

  @Post()
  @RequirePermission('SALES', 'CREATE')
  @ApiOperation({ summary: 'Create a sale directly or from an inquiry (SAL-01)' })
  create(
    @Body() dto: CreateSaleDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.salesService.create(dto, userId);
  }

  @Get(':id')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Get sale details with passengers, segments, and payments' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.salesService.findOne(id);
  }

  @Post(':id/payments')
  @RequirePermission('PAYMENTS', 'CREATE')
  @ApiOperation({ summary: 'Record payment or negative refund (SAL-03, SAL-04)' })
  recordPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.salesService.recordPayment(id, dto, userId);
  }

  @Post(':id/issue')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Issue ticket with 13-digit ticket numbers and PNR (SAL-07)' })
  issueTicket(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IssueTicketDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.salesService.issueTicket(id, dto, userId);
  }

  @Post(':id/status')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Change ticket status according to state machine (SAL-06)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeTicketStatusDto,
  ) {
    return this.salesService.changeStatus(id, dto);
  }

  @Patch(':id/segments/:segmentId')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Change departure time and reschedule pending reminders (SAL-08)' })
  updateDepartureTime(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('segmentId', ParseUUIDPipe) segmentId: string,
    @Body('departAt') departAt: string,
  ) {
    return this.salesService.updateDepartureTime(saleId, segmentId, departAt);
  }
}
