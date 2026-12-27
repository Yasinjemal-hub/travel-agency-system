import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import {
  AgentExportQueryDto,
  CustomerExportQueryDto,
  InquiryExportQueryDto,
  PaymentExportQueryDto,
  RevenueExportQueryDto,
  SalesExportQueryDto,
} from './dto/export-query.dto';
import {
  AgentReportQueryDto,
  CustomerReportQueryDto,
  InquiryReportQueryDto,
  PaymentReportQueryDto,
  RevenueReportQueryDto,
  SalesReportQueryDto,
} from './dto/report-query.dto';
import { ExportService } from './export.service';
import { AGENT_REPORT_ROLES, FINANCIAL_REPORT_ROLES, ReportRoles } from './report-roles.guard';
import { ReportsService } from './reports.service';
import { StandardReportQueryDto } from './dto/standard-report-query.dto';
import { StandardReportsService } from './standard-reports.service';

@ApiTags('Reports')
@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly exportService: ExportService,
    private readonly standardReports: StandardReportsService,
  ) {}

  // ───────────────────────── 1. Customers ─────────────────────────

  @Get('customers')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Customer acquisition and spending report' })
  @ApiResponse({ status: 200, description: 'Paginated customer report with spending totals' })
  getCustomerReport(
    @Query() query: CustomerReportQueryDto,
    @CurrentUser() actor?: { id: string; role: UserRole },
  ) {
    return this.reportsService.getCustomerReport(query, actor);
  }

  @Get('customers/export')
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export customer report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportCustomers(
    @Query() query: CustomerExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportCustomers(query, query.format, actor, res);
  }

  // ───────────────────────── 2. Inquiries ─────────────────────────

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

  @Get('inquiries/export')
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export inquiries report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportInquiries(
    @Query() query: InquiryExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportInquiries(query, query.format, actor, res);
  }

  // ───────────────────────── 3. Sales ─────────────────────────

  @Get('sales')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Sales ledger report with pricing breakdown and ticket status' })
  @ApiResponse({ status: 200, description: 'Paginated sales report with currency totals' })
  getSalesReport(
    @Query() query: SalesReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getSalesReport(query, actor);
  }

  @Get('sales/export')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export sales report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportSales(
    @Query() query: SalesExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportSales(query, query.format, actor, res);
  }

  // ───────────────────────── 4. Payments ─────────────────────────

  @Get('payments')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Payment transactions, methods, and refund reconciliation report' })
  @ApiResponse({ status: 200, description: 'Paginated payments report with gross and net collected totals' })
  getPaymentReport(
    @Query() query: PaymentReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getPaymentReport(query, actor);
  }

  @Get('payments/export')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export payments report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportPayments(
    @Query() query: PaymentExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportPayments(query, query.format, actor, res);
  }

  // ───────────────────────── 5. Revenue ─────────────────────────

  @Get('revenue')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Revenue performance trends grouped by day or month' })
  @ApiResponse({ status: 200, description: 'Interval revenue breakdown (booked vs. collected vs. refunded)' })
  getRevenueReport(
    @Query() query: RevenueReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getRevenueReport(query, actor);
  }

  @Get('revenue/export')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export revenue report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportRevenue(
    @Query() query: RevenueExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportRevenue(query, query.format, actor, res);
  }

  // ───────────────────────── 6. Agent Performance ─────────────────────────

  @Get('agents')
  @ReportRoles(...AGENT_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Sales agent performance report with conversion rates and revenue' })
  @ApiResponse({ status: 200, description: 'Paginated agent performance report' })
  getAgentPerformanceReport(
    @Query() query: AgentReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.reportsService.getAgentPerformanceReport(query, actor);
  }

  @Get('agents/export')
  @ReportRoles(...AGENT_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'report-export', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Export agent performance report as Excel (.xlsx), PDF (.pdf), or CSV (.csv)' })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'text/csv',
  )
  exportAgents(
    @Query() query: AgentExportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res() res: Response,
  ) {
    return this.exportService.exportAgents(query, query.format, actor, res);
  }

  // ───────────────────────── 7. SRS standard reports ─────────────────────────

  // Declared last: the named routes above must match first.
  @Get(':reportKey')
  @RequirePermission('REPORTS', 'READ')
  @RateLimit({ scope: 'standard-report', limit: 60, windowSeconds: 60 })
  @ApiOperation({ summary: 'RPT-02, 04-09: inquiry-summary, sales-by-airline, sales-by-destination, customer-history, upcoming-departures, pending-payments, payment-receipts, cancelled-refunded, support-performance. format=json (screen), xlsx, pdf or csv' })
  async standardReport(
    @Param('reportKey') key: string,
    @Query() query: StandardReportQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole; name?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.standardReports.build(key, query, actor);
    if (!query.format || query.format === 'json') return report;
    await this.exportService.exportStandard(report, query.format, actor, res);
  }
}
