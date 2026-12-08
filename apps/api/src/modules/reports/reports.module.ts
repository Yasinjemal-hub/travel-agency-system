import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AnalyticsController, DashboardController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { ExportService } from './export.service';
import { FinancialCalculationService } from './financial-calculation.service';
import { ReportsController } from './reports.controller';
import { DashboardService } from './dashboard.service';
import { ReportHeaderService } from './report-header.service';
import { StandardReportsService } from './standard-reports.service';
import { ReportsService } from './reports.service';

@Module({
  imports: [PrismaModule],
  controllers: [AnalyticsController, DashboardController, ReportsController],
  providers: [FinancialCalculationService, AnalyticsService, ReportsService, ExportService, StandardReportsService, DashboardService, ReportHeaderService],
  exports: [FinancialCalculationService, AnalyticsService, ReportsService, ExportService],
})
export class ReportsModule {}
