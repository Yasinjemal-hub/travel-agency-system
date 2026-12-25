import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  Min,
  Max,
  IsDateString,
  IsUUID,
  IsNumber,
  IsIn,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TripType, TravelClass, InquiryStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { IsCalendarDate, trim } from '../../customers/dto/customer.dto';

const upperTrim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

const IATA = /^[A-Z]{3}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
/** decimal(12,2) */
const MAX_MONEY = 9_999_999_999.99;
/** Generous upper bound per passenger type; group bookings beyond this are handled offline. */
const MAX_PER_TYPE = 99;

export const CHANNELS = ['walk-in', 'phone', 'telegram', 'email', 'website', 'other'] as const;

/** INQ-01: one planned flight of a multi-city trip. */
export class TripLegDto {
  @ApiProperty({ example: 'DXB' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin!: string;

  @ApiProperty({ example: 'BKK' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination!: string;

  @ApiProperty({ example: '2026-12-08', description: 'Planned day (YYYY-MM-DD)' })
  @IsCalendarDate()
  date!: string;
}

export class CreateInquiryDto {
  @ApiProperty({ description: 'Existing, active customer ID' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ enum: TripType, example: TripType.RETURN })
  @IsEnum(TripType)
  tripType!: TripType;

  @ApiProperty({ example: 'ADD', description: 'Origin 3-letter IATA code' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin!: string;

  @ApiProperty({ example: 'DXB', description: 'Destination 3-letter IATA code' })
  @Transform(upperTrim)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination!: string;

  @ApiProperty({ example: '2026-12-01', description: 'Departure date (YYYY-MM-DD)' })
  @IsCalendarDate()
  travelDate!: string;

  @ApiPropertyOptional({ example: '2026-12-15', description: 'Required for RETURN trips' })
  @IsOptional()
  @IsCalendarDate()
  returnDate?: string;

  @ApiPropertyOptional({ type: [TripLegDto], description: 'MULTI_CITY only: every planned flight in order. The first one sets origin, destination and travelDate' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2, { message: 'A multi-city trip needs at least two flights (INQ-01)' })
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => TripLegDto)
  legs?: TripLegDto[];

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1, { message: 'Inquiry must have at least 1 adult (INQ-01)' })
  @Max(MAX_PER_TYPE)
  adults: number = 1;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PER_TYPE)
  children: number = 0;

  @ApiPropertyOptional({ example: 0, description: 'At most one infant per adult' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PER_TYPE)
  infants: number = 0;

  @ApiPropertyOptional({ example: 'Ethiopian Airlines' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  preferredAirline?: string;

  @ApiPropertyOptional({ enum: TravelClass, default: TravelClass.ECONOMY })
  @IsOptional()
  @IsEnum(TravelClass)
  travelClass?: TravelClass;

  @ApiProperty({ example: 'telegram', enum: CHANNELS })
  @IsIn(CHANNELS)
  channel!: string;

  @ApiPropertyOptional({ description: 'Description of the request as received from the customer' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ example: 60000, description: 'Customer budget for the whole party' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  budget?: number;

  @ApiPropertyOptional({ example: 'ETB', default: 'ETB' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY, { message: 'budgetCurrency must be a 3-letter ISO currency code' })
  budgetCurrency?: string;

  @ApiPropertyOptional({ example: '2026-11-20T09:00:00+03:00', description: 'Schedule a follow-up' })
  @IsOptional()
  @IsDateString({ strict: true })
  nextFollowUpAt?: string;

  @ApiPropertyOptional({ description: 'Assign directly to a sales agent or manager' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

/** PATCH /inquiries/:id. Send `null` to clear returnDate, budget, notes or nextFollowUpAt. */
export class UpdateInquiryDto {
  @ApiPropertyOptional({ enum: TripType })
  @IsOptional()
  @IsEnum(TripType)
  tripType?: TripType;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(upperTrim)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(upperTrim)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsCalendarDate()
  travelDate?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsCalendarDate()
  returnDate?: string | null;

  @ApiPropertyOptional({ type: [TripLegDto], nullable: true, description: 'Replaces all planned flights of a MULTI_CITY trip; null removes them' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2, { message: 'A multi-city trip needs at least two flights (INQ-01)' })
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => TripLegDto)
  legs?: TripLegDto[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'Inquiry must have at least 1 adult (INQ-01)' })
  @Max(MAX_PER_TYPE)
  adults?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PER_TYPE)
  children?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PER_TYPE)
  infants?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  preferredAirline?: string | null;

  @ApiPropertyOptional({ enum: TravelClass })
  @IsOptional()
  @IsEnum(TravelClass)
  travelClass?: TravelClass;

  @ApiPropertyOptional({ enum: CHANNELS })
  @IsOptional()
  @IsIn(CHANNELS)
  channel?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  budget?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY, { message: 'budgetCurrency must be a 3-letter ISO currency code' })
  budgetCurrency?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Schedule (or clear with null) the next follow-up' })
  @IsOptional()
  @IsDateString({ strict: true })
  nextFollowUpAt?: string | null;
}

export class AssignInquiryDto {
  @ApiPropertyOptional({ description: 'Target sales agent or manager ID (omit to self-assign)' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class ChangeInquiryStatusDto {
  @ApiProperty({ enum: InquiryStatus })
  @IsEnum(InquiryStatus)
  status!: InquiryStatus;

  @ApiPropertyOptional({ example: 'Customer bought elsewhere', description: 'Recorded in the history' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateInquiryOptionDto {
  @ApiProperty({ example: 'Ethiopian Airlines' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  airline!: string;

  @ApiProperty({ example: 'ET 600' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  flightNumbers!: string;

  @ApiProperty({ example: '2026-12-01T08:00:00Z' })
  @IsDateString({ strict: true })
  departAt!: string;

  @ApiProperty({ example: '2026-12-01T13:30:00Z' })
  @IsDateString({ strict: true })
  arriveAt!: string;

  @ApiProperty({ example: 0 })
  @IsInt()
  @Min(0)
  @Max(10)
  stops: number = 0;

  @ApiProperty({ example: 'Economy' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  travelClass!: string;

  @ApiProperty({ example: 25000.0 })
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  fareAdult!: number;

  @ApiPropertyOptional({ example: 18000.0 })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  fareChild?: number;

  @ApiPropertyOptional({ example: 2500.0 })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  fareInfant?: number;

  @ApiPropertyOptional({ description: 'Total price override (INQ-04); requires overrideReason' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  overrideTotalPrice?: number;

  @ApiPropertyOptional({ description: 'Reason if overriding calculated total price' })
  @ValidateIf((o) => o.overrideTotalPrice !== undefined && o.overrideTotalPrice !== null)
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'overrideReason is required when overrideTotalPrice is given (INQ-04)' })
  @MaxLength(500)
  overrideReason?: string;

  @ApiPropertyOptional({ default: 'ETB' })
  @IsOptional()
  @Transform(upperTrim)
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO currency code' })
  currency?: string;

  @ApiPropertyOptional({ example: '2x23kg' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  baggage?: string;

  @ApiPropertyOptional({ example: 'Non-refundable; 100 USD change fee' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  conditions?: string;

  @ApiPropertyOptional({ example: '2026-11-20T18:00:00Z' })
  @IsOptional()
  @IsDateString({ strict: true })
  expiresAt?: string;
}

/** Which options go into the message; omitted = every option whose price is still valid. */
export class ChooseOptionsDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsUUID('all', { each: true })
  optionIds?: string[];
}

export class CreateInquiryNoteDto {
  @ApiProperty({ example: 'Customer prefers morning flights; call after 5pm.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Note must not be empty' })
  @MaxLength(5000)
  body!: string;
}

export class ConvertInquiryToSaleDto {
  @ApiProperty({ description: 'Chosen option ID (must belong to this inquiry)' })
  @IsUUID()
  optionId!: string;

  @ApiPropertyOptional({ example: 500.0, description: 'Agency service fee, in the option currency' })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MAX_MONEY)
  serviceFee?: number;

  @ApiPropertyOptional({ example: '2026-12-15', description: 'Payment due date for the new sale; overdue reminders start the day after' })
  @IsOptional()
  @IsCalendarDate()
  paymentDueDate?: string;
}

export const INQUIRY_SORT_FIELDS = ['createdAt', 'updatedAt', 'travelDate', 'nextFollowUpAt'] as const;
export type InquirySortField = (typeof INQUIRY_SORT_FIELDS)[number];
const INQUIRY_SORT_PATTERN = new RegExp(`^(${INQUIRY_SORT_FIELDS.join('|')})(:(asc|desc))?$`);

export class InquiryListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'nextFollowUpAt:asc', description: `One of ${INQUIRY_SORT_FIELDS.join(', ')} with :asc or :desc` })
  @IsOptional()
  @Matches(INQUIRY_SORT_PATTERN, { message: `sort must be one of ${INQUIRY_SORT_FIELDS.join(', ')}, optionally followed by :asc or :desc` })
  sort?: string;

  @ApiPropertyOptional({ enum: InquiryStatus })
  @IsOptional()
  @IsEnum(InquiryStatus)
  status?: InquiryStatus;

  @ApiPropertyOptional({ description: 'Agent UUID, "me" (my inquiries) or "unassigned"' })
  @IsOptional()
  @ValidateIf((o) => o.assignedTo !== 'me' && o.assignedTo !== 'unassigned')
  @IsUUID('all', { message: 'assignedTo must be a user ID, "me" or "unassigned"' })
  assignedTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Only inquiries whose follow-up time has passed' })
  @IsOptional()
  @IsIn(['true', 'false'])
  followUpDue?: 'true' | 'false';

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Only inquiries with no response within 2 hours (INQ-08)' })
  @IsOptional()
  @IsIn(['true', 'false'])
  overdue?: 'true' | 'false';

  @ApiPropertyOptional({ enum: ['true'], description: 'Only inquiries still waiting for a response to the customer' })
  @IsOptional()
  @IsIn(['true'])
  awaiting?: 'true';

  @ApiPropertyOptional({ description: 'Created on or after this day (Addis Ababa)' })
  @IsOptional()
  @IsCalendarDate()
  createdFrom?: string;

  @ApiPropertyOptional({ description: 'Created on or before this day (Addis Ababa)' })
  @IsOptional()
  @IsCalendarDate()
  createdTo?: string;

  /** Kept for existing callers: same as assignedTo=me. */
  @ApiPropertyOptional({ enum: ['true', 'false'], deprecated: true })
  @IsOptional()
  @IsIn(['true', 'false'])
  myInquiries?: 'true' | 'false';
}
