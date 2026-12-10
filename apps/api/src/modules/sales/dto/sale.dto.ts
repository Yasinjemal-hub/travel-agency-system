import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  IsNumber,
  IsInt,
  IsArray,
  IsIn,
  IsEnum,
  ValidateNested,
  ArrayMinSize,
  ArrayMaxSize,
  IsDateString,
  Matches,
  MaxLength,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TicketStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { IsCalendarDate, trim } from '../../customers/dto/customer.dto';
import { PassengerInputDto } from '../../passengers/dto/passenger.dto';

const upperTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const MAX_MONEY = 9_999_999_999.99;
const IATA = /^[A-Z]{3}$/;
const CURRENCY = /^[A-Z]{3}$/;
/** Airline record locator */
const PNR = /^[A-Z0-9]{5,8}$/;

/**
 * NOTE: there is deliberately no total / taxAmount / amountDue field anywhere. The server computes
 * them; a client that sends one gets 400 (forbidNonWhitelisted), never a silently-ignored value.
 */

export class SaleSegmentDto {
  @ApiProperty({ example: 'Ethiopian Airlines' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  airline!: string;

  @ApiProperty({ example: 'ET 600' })
  @Transform(upperTrim)
  @Matches(/^[A-Z0-9]{2}\s?\d{1,4}[A-Z]?$/, { message: 'flightNo must look like "ET 600" or "ET600"' })
  flightNo!: string;

  @ApiProperty({ example: 'ADD' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin!: string;

  @ApiProperty({ example: 'DXB' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination!: string;

  @ApiProperty({ example: '2026-12-01T08:00:00Z' })
  @IsDateString({ strict: true })
  departAt!: string;

  @ApiProperty({ example: '2026-12-01T13:30:00Z' })
  @IsDateString({ strict: true })
  arriveAt!: string;

  @ApiProperty({ example: 'Economy' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  travelClass!: string;
}

/** Price inputs shared by create, update and inquiry conversion. */
class SalePriceFields {
  @ApiPropertyOptional({ example: 500, description: 'Agency service fee' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  serviceFee?: number;

  @ApiPropertyOptional({ example: 250, description: 'Discount amount; requires discountReason' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  discount?: number;

  @ApiPropertyOptional({ example: 'Loyal customer' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  discountReason?: string;

  @ApiPropertyOptional({ example: 15, description: 'Tax percent (0-100) on subtotal + service fee - discount' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(100)
  taxRate?: number;
}

/**
 * POST /sales. Two forms:
 *  - direct sale:   customerId + subtotal + currency + segments (+ passengers)
 *  - from inquiry:  inquiryId + optionId (price, currency and segment come from the option, INQ-07)
 */
export class CreateSaleDto extends SalePriceFields {
  @ApiPropertyOptional({ description: 'Customer UUID (required for a direct sale; must match the inquiry otherwise)' })
  @ValidateIf((o) => !o.inquiryId || o.customerId !== undefined)
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Source inquiry: converts it (INQ-07)' })
  @IsOptional()
  @IsUUID()
  inquiryId?: string;

  @ApiPropertyOptional({ description: 'Chosen option of the inquiry (required with inquiryId)' })
  @ValidateIf((o) => !!o.inquiryId)
  @IsUUID()
  optionId?: string;

  @ApiPropertyOptional({ description: 'Owning sales agent (Manager/Admin only; defaults to you)' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional({ example: '2026-11-19', description: 'Defaults to today (East Africa Time); not in the future' })
  @IsOptional()
  @IsCalendarDate()
  saleDate?: string;

  @ApiPropertyOptional({ example: '2026-12-15', description: 'Payment due date. Overdue-payment reminders start the day after (1, 4 and 7 days later). Not before the sale date.' })
  @IsOptional()
  @IsCalendarDate()
  paymentDueDate?: string;

  @ApiPropertyOptional({ example: 'AB12CD' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(PNR, { message: 'pnr must be 5-8 letters or digits' })
  pnr?: string;

  @ApiPropertyOptional({ example: 50000, description: 'Ticket price for all passengers (direct sale only)' })
  @ValidateIf((o) => !o.inquiryId || o.subtotal !== undefined)
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  subtotal?: number;

  @ApiPropertyOptional({ example: 'ETB', default: 'ETB' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO currency code' })
  currency?: string;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ type: [SaleSegmentDto], description: 'Travel service details: at least one segment (SAL-01)' })
  @ValidateIf((o) => !o.inquiryId || o.segments !== undefined)
  @IsArray()
  @ArrayMinSize(1, { message: 'A sale needs at least one segment (SAL-01)' })
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => SaleSegmentDto)
  segments?: SaleSegmentDto[];

  @ApiPropertyOptional({ type: [PassengerInputDto], description: 'Defaults to the customer as the only (adult) passenger. More can be added with POST /sales/:saleId/passengers' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(99)
  @ValidateNested({ each: true })
  @Type(() => PassengerInputDto)
  passengers?: PassengerInputDto[];
}

/** PATCH /sales/:id. `version` must be the version you read; send null to clear notes, pnr or discount. */
/** SAL-08: the airline (or the customer) moved the flights of a sale that is already paid or ticketed. Prices do not change. */
export class RescheduleSaleDto {
  @ApiProperty({ example: 1, description: 'Version of the sale this change is based on (optimistic locking)' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the flights change' })
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ type: [SaleSegmentDto], description: 'All segments, in travel order' })
  @IsArray()
  @ArrayMinSize(1, { message: 'A sale needs at least one segment (SAL-01)' })
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => SaleSegmentDto)
  segments!: SaleSegmentDto[];
}

export class UpdateSaleDto extends SalePriceFields {
  @ApiProperty({ example: 1, description: 'Version of the sale this change is based on (optimistic locking)' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(PNR, { message: 'pnr must be 5-8 letters or digits' })
  pnr?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsCalendarDate()
  saleDate?: string;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-15', description: 'Payment due date, or null to remove it. Not before the sale date.' })
  @IsOptional()
  @ValidateIf((o) => o.paymentDueDate !== null)
  @IsCalendarDate()
  paymentDueDate?: string | null;

  @ApiPropertyOptional({ description: 'Reassign the sale (Manager/Admin only)' })
  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  subtotal?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO currency code' })
  currency?: string;

  @ApiPropertyOptional({ type: [SaleSegmentDto], description: 'Replaces all segments' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'A sale needs at least one segment (SAL-01)' })
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => SaleSegmentDto)
  segments?: SaleSegmentDto[];
}

export class ChangeSaleStatusDto {
  @ApiProperty({ enum: TicketStatus })
  @IsEnum(TicketStatus)
  status!: TicketStatus;

  @ApiProperty({ example: 1, description: 'Version of the sale this change is based on' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ example: 'Customer changed plans', description: 'Required when cancelling' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason?: string;
}

/** One passenger's e-ticket number (13 digits, as the database CHECK chk_passengers_ticket_number requires). */
export class PassengerTicketDto {
  @ApiProperty({ description: 'Passenger on this sale' })
  @IsUUID()
  passengerId!: string;

  @ApiProperty({ example: '0711234567890', description: '13-digit e-ticket number' })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '') : value))
  @Matches(/^[0-9]{13}$/, { message: 'ticketNumber must be 13 digits' })
  ticketNumber!: string;
}

/**
 * POST /sales/:id/issue-tickets (SAL-07): the evidence that moves a Paid sale to Ticket Issued.
 * Ticket Issued is never set through PATCH /sales/:id/status; this is the only way in.
 */
export class IssueTicketsDto {
  @ApiProperty({ example: 3, description: 'Version of the sale this change is based on' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({ type: [PassengerTicketDto], description: 'A ticket number for every passenger on the sale' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PassengerTicketDto)
  tickets!: PassengerTicketDto[];

  @ApiPropertyOptional({ example: '2026-11-28T09:30:00Z', description: 'When the tickets were issued (default: now)' })
  @IsOptional()
  @IsDateString()
  issuedAt?: string;
}

export const SALE_SORT_FIELDS = ['createdAt', 'saleDate', 'amountDue', 'updatedAt'] as const;
export type SaleSortField = (typeof SALE_SORT_FIELDS)[number];

export class SaleListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'saleDate:desc' })
  @IsOptional()
  @Matches(new RegExp(`^(${SALE_SORT_FIELDS.join('|')})(:(asc|desc))?$`), {
    message: `sort must be one of ${SALE_SORT_FIELDS.join(', ')}, optionally followed by :asc or :desc`,
  })
  sort?: string;

  @ApiPropertyOptional({ enum: TicketStatus })
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Agent UUID or "me"' })
  @IsOptional()
  @ValidateIf((o) => o.salesAgentId !== 'me')
  @IsUUID('all', { message: 'salesAgentId must be a user ID or "me"' })
  salesAgentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  inquiryId?: string;

  @ApiPropertyOptional({ example: 'ETB' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY)
  currency?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsCalendarDate()
  saleDateFrom?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsCalendarDate()
  saleDateTo?: string;

  @ApiPropertyOptional({ description: 'Tickets issued on or after this day (Addis Ababa)' })
  @IsOptional()
  @IsCalendarDate()
  issuedFrom?: string;

  @ApiPropertyOptional({ description: 'Tickets issued on or before this day (Addis Ababa)' })
  @IsOptional()
  @IsCalendarDate()
  issuedTo?: string;

  @ApiPropertyOptional({ enum: ['true'], description: 'Only sales that are paid, ticketed or travelled' })
  @IsOptional()
  @IsIn(['true'])
  confirmed?: 'true';
}
