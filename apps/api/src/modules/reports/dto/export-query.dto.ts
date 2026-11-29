import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty } from 'class-validator';
import {
  AgentReportQueryDto,
  CustomerReportQueryDto,
  InquiryReportQueryDto,
  PaymentReportQueryDto,
  RevenueReportQueryDto,
  SalesReportQueryDto,
} from './report-query.dto';

export enum ExportFormat {
  EXCEL = 'excel',
  PDF = 'pdf',
  CSV = 'csv',
}

const formatDoc = {
  enum: ExportFormat,
  description: 'Output format: excel (.xlsx), pdf (.pdf), or csv (.csv)',
  example: ExportFormat.EXCEL,
};

export class ExportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

/*
 * One DTO per export: the report's own filters plus `format`. An export endpoint must validate its query with a
 * single class: the global ValidationPipe forbids unknown properties, so two separate @Query() DTOs reject each
 * other's fields (format-only rejected every filter the report page sends, e.g. sort, currency, interval).
 */
export class CustomerExportQueryDto extends CustomerReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

export class InquiryExportQueryDto extends InquiryReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

export class SalesExportQueryDto extends SalesReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

export class PaymentExportQueryDto extends PaymentReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

export class RevenueExportQueryDto extends RevenueReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}

export class AgentExportQueryDto extends AgentReportQueryDto {
  @ApiProperty(formatDoc)
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}
