import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';

/** GET /reports/:reportKey?from=&to=&format= (SRS API table) */
export class StandardReportQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['json', 'xlsx', 'pdf', 'csv'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'xlsx', 'pdf', 'csv'])
  format?: 'json' | 'xlsx' | 'pdf' | 'csv';

  @ApiPropertyOptional({ enum: ['day', 'week', 'month'], description: 'sales-by-airline' })
  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  interval?: 'day' | 'week' | 'month';

  @ApiPropertyOptional({ description: 'customer-history' })
  @IsOptional()
  @IsUUID()
  customerId?: string;
}
