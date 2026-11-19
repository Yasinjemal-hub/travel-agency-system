import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  IsDateString,
  IsBoolean,
  IsUUID,
  IsIn,
  MaxLength,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

/**
 * Normalizes phone number to E.164 format (+251...)
 */
export function normalizePhone(phone: string): string {
  if (!phone) return phone;
  let cleaned = phone.replace(/[\s\-\(\)]/g, '');
  if (cleaned.startsWith('09') || cleaned.startsWith('07')) {
    cleaned = '+251' + cleaned.substring(1);
  } else if (cleaned.startsWith('9') || cleaned.startsWith('7')) {
    cleaned = '+251' + cleaned;
  } else if (!cleaned.startsWith('+')) {
    cleaned = '+' + cleaned;
  }
  return cleaned;
}

export class CreateCustomerDto {
  @ApiProperty({ example: 'Abebe Bikila' })
  @IsString()
  @IsNotEmpty({ message: 'Full name is required (CUS-01)' })
  fullName!: string;

  @ApiProperty({ example: '+251911223344' })
  @IsString()
  @IsNotEmpty({ message: 'Phone number is required (CUS-01)' })
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'Phone number must be valid in E.164 format (e.g. +251911223344) (CUS-02)',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone!: string;

  @ApiPropertyOptional({ example: 'abebe@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'Invalid email address' })
  email?: string;

  @ApiPropertyOptional({ example: 'Male' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ example: '1990-05-15' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({ example: 'Ethiopian' })
  @IsOptional()
  @IsString()
  nationality?: string;

  @ApiPropertyOptional({ example: 'EP1234567' })
  @IsOptional()
  @IsString()
  passportNo?: string;

  @ApiPropertyOptional({ example: '2030-05-15' })
  @IsOptional()
  @IsDateString()
  passportExpiry?: string;

  @ApiPropertyOptional({ example: 'Bole Sub-City, Addis Ababa' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: 'Frequent traveler to Dubai' })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateCustomerDto {
  @ApiPropertyOptional({ example: 'Abebe Bikila' })
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiPropertyOptional({ example: '+251911223344' })
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'Phone must be in E.164 format' })
  @Transform(({ value }) => normalizePhone(value))
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nationality?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  passportNo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  passportExpiry?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class MergeCustomersDto {
  @ApiProperty({ description: 'Customer ID to keep (target)' })
  @IsUUID()
  @IsNotEmpty()
  targetId!: string;

  @ApiProperty({ description: 'Customer ID to merge and remove (source)' })
  @IsUUID()
  @IsNotEmpty()
  sourceId!: string;
}

/** Columns customers can be sorted by. Anything else is rejected (never interpolated). */
export const CUSTOMER_SORT_FIELDS = ['createdAt', 'updatedAt', 'fullName', 'email', 'phone'] as const;
export type CustomerSortField = (typeof CUSTOMER_SORT_FIELDS)[number];
export const CUSTOMER_SORT_PATTERN = new RegExp(`^(${CUSTOMER_SORT_FIELDS.join('|')})(:(asc|desc))?$`);

/** Single query DTO: pagination + filters (global pipe forbids unknown props). */
export class CustomerFilterDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Partial match on name, phone, email, passport number or Telegram username',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description: `field[:asc|desc]; field is one of ${CUSTOMER_SORT_FIELDS.join(', ')}. Default createdAt:desc`,
    example: 'fullName:asc',
  })
  @IsOptional()
  @IsString()
  @Matches(CUSTOMER_SORT_PATTERN, {
    message: `sort must be one of: ${CUSTOMER_SORT_FIELDS.join(', ')} optionally suffixed with :asc or :desc`,
  })
  sort?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Has an active Telegram link' })
  @IsOptional()
  @IsIn(['true', 'false'])
  hasTelegram?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Has a flight segment departing in the future' })
  @IsOptional()
  @IsIn(['true', 'false'])
  hasUpcomingTravel?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'true = active customers only, false = deactivated only (CUS-06)' })
  @IsOptional()
  @IsIn(['true', 'false'])
  isActive?: string;

  @ApiPropertyOptional({ description: 'Created on/after (ISO date or datetime)' })
  @IsOptional()
  @IsDateString()
  createdFrom?: string;

  @ApiPropertyOptional({ description: 'Created on/before; a date-only value includes that whole day' })
  @IsOptional()
  @IsDateString()
  createdTo?: string;
}


/** Cursor pagination for per-customer history feeds (newest first). */
export class HistoryQueryDto {
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;

  @ApiPropertyOptional({ description: "Only items older than this ISO timestamp (the previous page's nextBefore)" })
  @IsOptional()
  @IsDateString()
  before?: string;
}
