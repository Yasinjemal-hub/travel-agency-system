import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  IsBoolean,
  IsUUID,
  IsIn,
  MaxLength,
  IsInt,
  Min,
  Max,
  registerDecorator,
  ValidationOptions,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

/**
 * Normalizes a phone number to E.164 (+251...). Ethiopian local forms are recognised by their exact
 * length so that other countries' numbers typed without "+" are not rewritten as Ethiopian ones
 * (971501234567 must become +971501234567, not +251971501234567).
 *
 *   0911223344 / 911223344 / 0711223344   -> +251911223344 / +251711223344
 *   +251 0911 223 344, 2510911223344      -> +251911223344   (stray trunk "0" after the country code)
 *   00251911223344                        -> +251911223344   ("00" international prefix)
 *   251911223344, 971501234567            -> +251911223344, +971501234567
 *
 * Non-strings are returned untouched so validation can report them as a 400.
 */
export function normalizePhone(phone: string): string {
  if (!phone || typeof phone !== 'string') return phone;
  let c = phone.replace(/[\s\-().]/g, '');
  if (/^0[79]\d{8}$/.test(c)) return '+251' + c.slice(1); // 09xxxxxxxx / 07xxxxxxxx
  if (/^[79]\d{8}$/.test(c)) return '+251' + c; // 9xxxxxxxx / 7xxxxxxxx
  if (/^\+?2510[79]\d{8}$/.test(c)) return '+251' + c.replace(/^\+?2510/, ''); // +251 0911...
  if (c.startsWith('00')) c = '+' + c.slice(2);
  if (!c.startsWith('+')) c = '+' + c;
  return c;
}

/** Trims surrounding whitespace so "   " is not a valid name and "  a@b.c " is a valid email. */
export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * True for a REAL calendar date written YYYY-MM-DD (optionally followed by a time). JavaScript would
 * silently turn "2026-02-31" into 3 March, which would store a wrong birth date.
 */
export function isRealCalendarDate(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
  return !Number.isNaN(new Date(v).getTime());
}

/** Validates a real calendar date; `notFuture` additionally rejects dates after now (e.g. date of birth). */
export function IsCalendarDate(opts: { notFuture?: boolean } = {}, validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isCalendarDate',
      target: object.constructor,
      propertyName,
      options: {
        message: opts.notFuture
          ? `${propertyName} must be a real date (YYYY-MM-DD) that is not in the future`
          : `${propertyName} must be a real calendar date (YYYY-MM-DD)`,
        ...validationOptions,
      },
      validator: {
        validate: (value: unknown) =>
          isRealCalendarDate(value) && (!opts.notFuture || new Date(value as string).getTime() <= Date.now()),
      },
    });
}

export class CreateCustomerDto {
  @ApiProperty({ example: 'Abebe Bikila', maxLength: 255 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Full name is required (CUS-01)' })
  @MaxLength(255)
  fullName!: string;

  @ApiProperty({ example: '+251911223344' })
  @IsString()
  @IsNotEmpty({ message: 'Phone number is required (CUS-01)' })
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'Phone number must be valid in E.164 format (e.g. +251911223344) (CUS-02)',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone!: string;

  @ApiPropertyOptional({ example: 'abebe@example.com', maxLength: 255 })
  @IsOptional()
  @Transform(trim)
  @IsEmail({}, { message: 'Invalid email address' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ example: 'Male', maxLength: 10 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(10)
  gender?: string;

  @ApiPropertyOptional({ example: '1990-05-15' })
  @IsOptional()
  @IsCalendarDate({ notFuture: true })
  dateOfBirth?: string;

  @ApiPropertyOptional({ example: 'Ethiopian', maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  nationality?: string;

  @ApiPropertyOptional({ example: 'EP1234567', maxLength: 50 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? (value.includes('*') ? undefined : value.trim()) : value)) // the API returns it masked ("*****4567"); echoing that back means "unchanged"
  @IsString()
  @MaxLength(50)
  passportNo?: string;

  @ApiPropertyOptional({ example: '2030-05-15' })
  @IsOptional()
  @IsCalendarDate()
  passportExpiry?: string;

  @ApiPropertyOptional({ example: 'Bole Sub-City, Addis Ababa', maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  address?: string;

  @ApiPropertyOptional({ example: 'Frequent traveler to Dubai', maxLength: 5000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateCustomerDto {
  @ApiPropertyOptional({ example: 'Abebe Bikila', maxLength: 255 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Full name cannot be empty' })
  @MaxLength(255)
  fullName?: string;

  @ApiPropertyOptional({ example: '+251911223344' })
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'Phone must be in E.164 format' })
  @Transform(({ value }) => normalizePhone(value))
  phone?: string;

  @ApiPropertyOptional({ maxLength: 255, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsEmail({}, { message: 'Invalid email address' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ maxLength: 10, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(10)
  gender?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsCalendarDate({ notFuture: true })
  dateOfBirth?: string;

  @ApiPropertyOptional({ maxLength: 100, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  nationality?: string;

  @ApiPropertyOptional({ maxLength: 50, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? (value.includes('*') ? undefined : value.trim()) : value)) // the API returns it masked ("*****4567"); echoing that back means "unchanged"
  @IsString()
  @MaxLength(50)
  passportNo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsCalendarDate()
  passportExpiry?: string;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  address?: string;

  @ApiPropertyOptional({ maxLength: 5000, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(strictBoolean) // the string "false" must not be coerced to true
  @IsBoolean()
  isActive?: boolean;
}

/**
 * The global pipe uses implicit type conversion, which turns the STRING "false" into boolean true
 * (any non-empty string is truthy). A deactivate request must never become an activate request,
 * so booleans bypass the conversion and are validated exactly as sent.
 */
export function strictBoolean({ obj, key }: { obj: Record<string, unknown>; key: string }) {
  return obj[key];
}

/** Body of PATCH /customers/:id/status */
export class UpdateCustomerStatusDto {
  @ApiProperty({ example: false, description: 'true = reactivate, false = deactivate (history is kept)' })
  @Transform(strictBoolean)
  @IsBoolean({ message: 'isActive must be true or false' })
  isActive!: boolean;
}

export class TelegramLinkCodeDto {
  @ApiPropertyOptional({ description: 'The Telegram contact to send the link to. Default: the one who shared the phone number of this customer' })
  @IsOptional()
  @IsUUID()
  contactId?: string;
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

  @ApiPropertyOptional({ description: 'Country / nationality contains this text (case-insensitive)', maxLength: 100 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  nationality?: string;

  @ApiPropertyOptional({
    enum: ['VIP', 'REGULAR'],
    description: 'Derived, not stored: VIP = at least CUSTOMER_VIP_MIN_SALES sales (default 3); everyone else is REGULAR',
  })
  @IsOptional()
  @IsIn(['VIP', 'REGULAR'])
  customerType?: string;

  @ApiPropertyOptional({ description: 'Created on/after (ISO date or datetime)' })
  @IsOptional()
  @IsCalendarDate()
  createdFrom?: string;

  @ApiPropertyOptional({ description: 'Created on/before; a date-only value includes that whole day' })
  @IsOptional()
  @IsCalendarDate()
  createdTo?: string;

  @ApiPropertyOptional({ description: 'Account agent: a staff user id, "me" or "unassigned"' })
  @IsOptional()
  @ValidateIf((o) => o.assignedAgentId !== 'me' && o.assignedAgentId !== 'unassigned')
  @IsUUID('all', { message: 'assignedAgentId must be a user ID, "me" or "unassigned"' })
  assignedAgentId?: string;
}

/** Roles that can be a customer's account agent. */
export const CUSTOMER_AGENT_ROLES = ['SALES_AGENT', 'SUPPORT_AGENT', 'MANAGER'] as const;

export class AssignCustomerAgentDto {
  @ApiPropertyOptional({
    description:
      'Staff user to assign; null to unassign. Omit to assign yourself. Admins and managers may assign any active sales agent, support agent or manager; agents may only claim an unassigned customer or release their own.',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((o) => o.assignedAgentId !== null)
  @IsUUID('all', { message: 'assignedAgentId must be a user ID or null' })
  assignedAgentId?: string | null;
}

export class SendCustomerEmailDto {
  @ApiProperty({ example: 'Your trip to Dubai', maxLength: 150 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Subject is required' })
  @MaxLength(150)
  subject!: string;

  @ApiProperty({ example: 'Dear customer, your ticket is ready...', maxLength: 1500 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Message is required' })
  @MaxLength(1500)
  message!: string;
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
  @IsCalendarDate()
  before?: string;
}
