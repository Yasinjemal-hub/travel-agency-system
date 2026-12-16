import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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

  @ApiPropertyOptional({ example: 'Ethiopian Airlines', description: 'sales-by-airline, sales-by-destination: the airline of the first flight' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  airline?: string;

  @ApiPropertyOptional({ example: 'DXB', description: 'sales-by-airline, sales-by-destination: the place the trip goes to' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  destination?: string;

  @ApiPropertyOptional({ description: 'customer-history' })
  @IsOptional()
  @IsUUID()
  customerId?: string;
}
