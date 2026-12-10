import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { InquiryStatus, PaymentStatus, TicketStatus } from '@prisma/client';

export class BaseReportQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 25;

  @ApiPropertyOptional({ description: 'Filter start date (inclusive, YYYY-MM-DD or ISO string)' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Filter end date (inclusive, YYYY-MM-DD or ISO string)' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Search term for textual fields' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ description: 'Sort field and direction, e.g. createdAt:desc or amountDue:asc' })
  @IsOptional()
  @IsString()
  sort?: string;
}

export class CustomerReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ description: 'Filter by customer status: active | inactive' })
  @IsOptional()
  @IsString()
  status?: string;
}

export class InquiryReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ enum: InquiryStatus, description: 'Filter by inquiry status' })
  @IsOptional()
  @IsEnum(InquiryStatus)
  status?: InquiryStatus;

  @ApiPropertyOptional({ description: 'Filter by assigned sales agent UUID' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;
}

export class SalesReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ enum: TicketStatus, description: 'Filter by ticket status' })
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @ApiPropertyOptional({ description: 'Filter by sales agent UUID' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({ description: 'Filter by currency, e.g. ETB, USD' })
  @IsOptional()
  @IsString()
  currency?: string;
}

export class PaymentReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ description: 'Filter by sales agent UUID' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({ enum: PaymentStatus, description: 'Filter by payment status' })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ description: 'Filter by payment method: CASH, BANK_TRANSFER, MOBILE_MONEY, CARD, OTHER' })
  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @ApiPropertyOptional({ description: 'Filter by currency, e.g. ETB, USD' })
  @IsOptional()
  @IsString()
  currency?: string;
}

export class RevenueReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ description: 'Filter by sales agent UUID' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({ description: 'Filter by currency, e.g. ETB, USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ default: 'month', enum: ['day', 'month'], description: 'Grouping interval' })
  @IsOptional()
  @IsString()
  interval?: 'day' | 'month' = 'month';
}

export class AgentReportQueryDto extends BaseReportQueryDto {
  @ApiPropertyOptional({ description: 'Filter by specific sales agent UUID' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({ description: 'Filter by currency, e.g. ETB, USD' })
  @IsOptional()
  @IsString()
  currency?: string;
}
