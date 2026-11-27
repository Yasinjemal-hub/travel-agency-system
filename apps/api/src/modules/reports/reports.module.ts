import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { ExportService } from './export.service';
import { FinancialCalculationService } from './financial-calculation.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [PrismaModule],
  controllers: [AnalyticsController, ReportsController],
  providers: [FinancialCalculationService, AnalyticsService, ReportsService, ExportService],
  exports: [FinancialCalculationService, AnalyticsService, ReportsService, ExportService],
})
export class ReportsModule {}
