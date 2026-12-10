import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AnalyticsService } from './analytics.service';
import { AnalyticsQueryDto } from './dto/analytics-query.dto';
import { AGENT_REPORT_ROLES, FINANCIAL_REPORT_ROLES, ReportRoles } from './report-roles.guard';
import { DashboardService } from './dashboard.service';
import { StandardReportQueryDto } from './dto/standard-report-query.dto';
import { FinancialCalculationService } from './financial-calculation.service';

@ApiTags('Analytics')
@Controller('analytics')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly financialCalculationService: FinancialCalculationService,
  ) {}

  @Get('dashboard')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({
    summary: 'Comprehensive dashboard metrics (general, financial, monthly sales, conversions, agent performance, pending support)',
  })
  @ApiResponse({ status: 200, description: 'Aggregated dashboard figures' })
  getDashboard(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.analyticsService.getDashboard(query, actor);
  }

  @Get('general')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'General volume statistics (customers, inquiries, sales, conversion rate)' })
  getGeneral(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.analyticsService.getGeneralStatistics({
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
      salesAgentId: actor.role === UserRole.SALES_AGENT ? actor.id : query.salesAgentId,
      currency: query.currency,
    });
  }

  @Get('financials')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Financial totals, collected payments, outstanding balances, and payment distribution' })
  getFinancials(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.financialCalculationService.getFormattedFinancialSummary({
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
      salesAgentId: actor.role === UserRole.SALES_AGENT ? actor.id : query.salesAgentId,
      currency: query.currency,
    });
  }

  @Get('monthly-sales')
  @ReportRoles(...FINANCIAL_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Monthly sales performance trends over time' })
  getMonthlySales(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.analyticsService.getMonthlyPerformance(query, actor);
  }

  @Get('inquiries-conversion')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Inquiry conversion rates and distribution by status' })
  getInquiriesConversion(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.analyticsService.getInquiryConversions(query, actor);
  }

  @Get('agent-performance')
  @ReportRoles(...AGENT_REPORT_ROLES)
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Sales agent performance (inquiries assigned, sales closed, conversion rate)' })
  getAgentPerformance(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() actor: { id: string; role: UserRole },
  ) {
    return this.analyticsService.getAgentPerformance(query, actor);
  }

  @Get('support-cases')
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Pending support cases grouped by status and priority' })
  getSupportCases(@Query() query: AnalyticsQueryDto) {
    return this.analyticsService.getPendingSupport(query);
  }
}

/** RPT-01 (SRS API: GET /dashboard). */
@ApiTags('Dashboard')
@Controller('dashboard')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @RequirePermission('REPORTS', 'READ')
  @ApiOperation({ summary: 'Dashboard cards for a date range, recent sales and sales per day, limited to what the role may see' })
  get(@Query() query: StandardReportQueryDto, @CurrentUser() actor: { id: string; role: UserRole }) {
    return this.dashboard.get(query, actor);
  }
}
