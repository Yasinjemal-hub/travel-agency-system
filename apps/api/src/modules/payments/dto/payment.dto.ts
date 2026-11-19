import { IsString, IsOptional, IsUUID, IsNumber, IsInt, IsIn, IsEnum, IsDateString, Matches, MaxLength, MinLength, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentStatus } from '@prisma/client';
import { IsCalendarDate, trim } from '../../customers/dto/customer.dto';
import { ALL_PAYMENT_METHODS, MANUAL_STATUS_TARGETS } from '../payment-rules';

const upperTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const MAX_MONEY = 9_999_999_999.99;
const METHOD_MESSAGE = `method must be one of ${ALL_PAYMENT_METHODS.join(', ')}`;

/**
 * NOTE: there is deliberately no outstanding / balance / total field. The server calculates every
 * balance from confirmed payments; a client that sends one gets 400 (forbidNonWhitelisted).
 */

export class CreatePaymentDto {
  @ApiProperty({ example: 15000.5, description: 'Positive, at most 2 decimals' })
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'amount must be a number with at most 2 decimal places' })
  @Min(0.01, { message: 'amount must be greater than zero' })
  @Max(MAX_MONEY)
  amount!: number;

  @ApiPropertyOptional({ example: 'ETB', description: 'Must equal the sale currency; defaults to it' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency?: string;

  @ApiProperty({ enum: ALL_PAYMENT_METHODS })
  @Transform(upperTrim)
  @IsIn(ALL_PAYMENT_METHODS, { message: METHOD_MESSAGE })
  method!: string;

  @ApiPropertyOptional({ description: 'Bank / mobile-money / card transaction reference; unique per transaction' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  transactionReference?: string;

  @ApiPropertyOptional({ description: 'Bank name or channel' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  channel?: string;

  @ApiPropertyOptional({ description: 'When the money was received; defaults to now, never in the future' })
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ChangePaymentStatusDto {
  @ApiProperty({ enum: MANUAL_STATUS_TARGETS, description: 'REFUNDED is not set here: use POST /payments/:id/refund' })
  @Transform(upperTrim)
  @IsEnum(PaymentStatus)
  status!: PaymentStatus;

  @ApiPropertyOptional({ description: 'Required for FAILED and CANCELLED' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RefundPaymentDto {
  @ApiProperty({ example: 5000, description: 'Positive amount to hand back; at most what is left of the payment' })
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'amount must be a number with at most 2 decimal places' })
  @Min(0.01, { message: 'amount must be greater than zero' })
  @Max(MAX_MONEY)
  amount!: number;

  @ApiProperty({ description: 'Why the money is returned; kept in the audit trail' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'reason must be at least 3 characters' })
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ enum: ALL_PAYMENT_METHODS, description: 'How the money goes back; defaults to the original method' })
  @IsOptional()
  @Transform(upperTrim)
  @IsIn(ALL_PAYMENT_METHODS, { message: METHOD_MESSAGE })
  method?: string;

  @ApiPropertyOptional({ description: 'Reference of the refund transaction' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  transactionReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  channel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export const PAYMENT_SORT_FIELDS = ['paidAt', 'createdAt', 'amount', 'paymentReference'] as const;
export type PaymentSortField = (typeof PAYMENT_SORT_FIELDS)[number];

/** Filters shared by GET /payments and GET /sales/:saleId/payments. */
export class PaymentFilterDto {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @Transform(upperTrim)
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: ALL_PAYMENT_METHODS })
  @IsOptional()
  @Transform(upperTrim)
  @IsIn(ALL_PAYMENT_METHODS, { message: METHOD_MESSAGE })
  method?: string;

  @ApiPropertyOptional({ example: 'ETB' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ description: 'true = refund entries only, false = payments only' })
  @IsOptional()
  @IsIn(['true', 'false']) // a string on purpose: implicit conversion would turn "false" into true
  isRefund?: string;

  @ApiPropertyOptional({ description: 'User who recorded the payment, or "me"' })
  @IsOptional()
  @Matches(/^(me|[0-9a-fA-F-]{36})$/, { message: 'receivedBy must be a user ID or "me"' })
  receivedBy?: string;

  @ApiPropertyOptional({ description: 'Exact transaction reference' })
  @IsOptional()
  @Transform(upperTrim)
  @IsString()
  @MaxLength(100)
  transactionReference?: string;

  @ApiPropertyOptional({ example: '2026-11-01', description: 'paidAt from (East Africa day)' })
  @IsOptional()
  @IsCalendarDate()
  paidFrom?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'paidAt to, inclusive (East Africa day)' })
  @IsOptional()
  @IsCalendarDate()
  paidTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Min(0)
  minAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Min(0)
  maxAmount?: number;
}

export class PaymentListQueryDto extends PaymentFilterDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;

  @ApiPropertyOptional({ description: 'Searches payment reference, transaction reference and sale reference' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'paidAt:desc' })
  @IsOptional()
  @Matches(new RegExp(`^(${PAYMENT_SORT_FIELDS.join('|')})(:(asc|desc))?$`), {
    message: `sort must be one of ${PAYMENT_SORT_FIELDS.join(', ')}, optionally followed by :asc or :desc`,
  })
  sort?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  saleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;
}
