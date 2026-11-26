import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';

export class AnalyticsQueryDto {
  @ApiPropertyOptional({
    description: 'Filter start date (inclusive, YYYY-MM-DD or ISO string)',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Filter end date (inclusive, YYYY-MM-DD or ISO string)',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Filter by sales agent UUID (Admins/Managers only; agents are scoped to themselves)',
  })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({
    description: 'Filter by currency code (e.g. ETB, USD)',
    example: 'ETB',
  })
  @IsOptional()
  @IsString()
  currency?: string;
}
