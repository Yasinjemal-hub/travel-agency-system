import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty } from 'class-validator';

export enum ExportFormat {
  EXCEL = 'excel',
  PDF = 'pdf',
  CSV = 'csv',
}

export class ExportQueryDto {
  @ApiProperty({
    enum: ExportFormat,
    description: 'Output format: excel (.xlsx), pdf (.pdf), or csv (.csv)',
    example: ExportFormat.EXCEL,
  })
  @IsNotEmpty()
  @IsEnum(ExportFormat)
  format: ExportFormat;
}
