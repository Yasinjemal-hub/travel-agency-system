import {
  IsIn,
  IsNotEmpty,
  IsString,
  IsBoolean,
  IsOptional,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';
import { PLACEHOLDERS_BY_TYPE } from '../template-render';

/** Types whose messages are written from a template; the others have a fixed text. */
const TEMPLATE_TYPES = Object.keys(PLACEHOLDERS_BY_TYPE);
/** Leaves room for the filled-in values: Telegram accepts 4096 characters, and a longer result falls back to plain text. */
const MAX_BODY = 3500;
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
/** May be left out, but null is not a value. */
const ifSent = () => ValidateIf((_o, v) => v !== undefined);

export class CreateTemplateDto {
  @ApiProperty({ enum: TEMPLATE_TYPES, example: NotificationType.PRICE_RESPONSE })
  @IsIn(TEMPLATE_TYPES, { message: 'This message type has no template' })
  type!: NotificationType;

  @ApiProperty({ example: 'Flight Options Response' })
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Template name is required' })
  @MaxLength(255, { message: 'The name can be up to 255 characters' })
  name!: string;

  @ApiProperty({
    example: 'Hello {customer_name}, here are options for {route}:\n{options}\nContact {agency_phone}',
  })
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Template text is required' })
  @MaxLength(MAX_BODY, { message: `The text can be up to ${MAX_BODY} characters` })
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
  @ifSent()
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Template name is required' })
  @MaxLength(255, { message: 'The name can be up to 255 characters' })
  name?: string;

  @ApiPropertyOptional()
  @ifSent()
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Template text is required' })
  @MaxLength(MAX_BODY, { message: `The text can be up to ${MAX_BODY} characters` })
  body?: string;

  @ApiPropertyOptional()
  @ifSent()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: ['HTML', 'TEXT'] })
  @ifSent()
  @IsIn(['HTML', 'TEXT'])
  parseMode?: string;
}

export class PreviewTemplateDto {
  @ApiPropertyOptional({ enum: TEMPLATE_TYPES, description: 'For a template that is not saved yet' })
  @IsOptional()
  @IsIn(TEMPLATE_TYPES, { message: 'This message type has no template' })
  type?: NotificationType;

  @ApiPropertyOptional({ example: 'Hello {customer_name}, departure on {departure_date}' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_BODY, { message: `The text can be up to ${MAX_BODY} characters` })
  customBody?: string;

  @ApiPropertyOptional({ enum: ['HTML', 'TEXT'], description: 'The mode being edited; the saved one when left out' })
  @IsOptional()
  @IsIn(['HTML', 'TEXT'])
  parseMode?: string;

  @ApiPropertyOptional({ description: 'Optional sample record values' })
  @IsOptional()
  sampleData?: Record<string, string>;
}

