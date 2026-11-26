import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import {
  AgentReportQueryDto,
  CustomerReportQueryDto,
  InquiryReportQueryDto,
  PaymentReportQueryDto,
  RevenueReportQueryDto,
  SalesReportQueryDto,
} from './dto/report-query.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('customers')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Customer acquisition and spending report' })
  @ApiResponse({ status: 200, description: 'Paginated customer report with spending totals' })
  getCustomerReport(@Query() query: CustomerReportQueryDto) {
    return this.reportsService.getCustomerReport(query);
  }

  @Get('inquiries')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Inquiries pipeline and status distribution report' })
  @ApiResponse({ status: 200, description: 'Paginated inquiries report with status summaries' })
  getInquiryReport(
    @Query() query: InquiryReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getInquiryReport(query, actor);
  }

  @Get('sales')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Sales ledger report with pricing breakdown and ticket status' })
  @ApiResponse({ status: 200, description: 'Paginated sales report with currency totals' })
  getSalesReport(
    @Query() query: SalesReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getSalesReport(query, actor);
  }

  @Get('payments')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Payment transactions, methods, and refund reconciliation report' })
  @ApiResponse({ status: 200, description: 'Paginated payments report with gross and net collected totals' })
  getPaymentReport(
    @Query() query: PaymentReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getPaymentReport(query, actor);
  }

  @Get('revenue')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Revenue performance trends grouped by day or month' })
  @ApiResponse({ status: 200, description: 'Interval revenue breakdown (booked vs. collected vs. refunded)' })
  getRevenueReport(
    @Query() query: RevenueReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getRevenueReport(query, actor);
  }

  @Get('agents')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Sales agent performance report with conversion rates and revenue' })
  @ApiResponse({ status: 200, description: 'Paginated agent performance report' })
  getAgentPerformanceReport(
    @Query() query: AgentReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getAgentPerformanceReport(query, actor);
  }
}
