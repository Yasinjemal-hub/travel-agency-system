import {
  IsIn,
  IsEnum,
  IsNotEmpty,
  IsString,
  IsBoolean,
  IsOptional,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';

export class CreateTemplateDto {
  @ApiProperty({ enum: NotificationType, example: NotificationType.PRICE_RESPONSE })
  @IsEnum(NotificationType)
  type!: NotificationType;

  @ApiProperty({ example: 'Flight Options Response' })
  @IsString()
  @IsNotEmpty({ message: 'Template name is required' })
  name!: string;

  @ApiProperty({
    example: 'Hello {customer_name}, here are options for {route}:\n{options}\nContact {agency_phone}',
  })
  @IsString()
  @IsNotEmpty({ message: 'Template body is required' })
  body!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 'HTML', enum: ['HTML', 'TEXT'] })
  @IsOptional()
  @IsIn(['HTML', 'TEXT'])
  parseMode?: string;
}

export class UpdateTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  body?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: ['HTML', 'TEXT'] })
  @IsOptional()
  @IsIn(['HTML', 'TEXT'])
  parseMode?: string;
}

export class PreviewTemplateDto {
  @ApiPropertyOptional({ example: 'Hello {customer_name}, departure on {departure_date}' })
  @IsOptional()
  @IsString()
  customBody?: string;

  @ApiPropertyOptional({ description: 'Optional sample record values' })
  @IsOptional()
  sampleData?: Record<string, string>;
}

