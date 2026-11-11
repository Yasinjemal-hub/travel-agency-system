import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  Min,
  IsDateString,
  IsUUID,
  IsNumber,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TripType, TravelClass, InquiryStatus } from '@prisma/client';

export class CreateInquiryDto {
  @ApiProperty({ description: 'Existing customer ID' })
  @IsUUID()
  @IsNotEmpty()
  customerId!: string;

  @ApiProperty({ enum: TripType, example: TripType.RETURN })
  @IsEnum(TripType)
  tripType!: TripType;

  @ApiProperty({ example: 'ADD', description: 'Origin 3-letter IATA code' })
  @IsString()
  @IsNotEmpty()
  origin!: string;

  @ApiProperty({ example: 'DXB', description: 'Destination 3-letter IATA code' })
  @IsString()
  @IsNotEmpty()
  destination!: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  @IsNotEmpty()
  travelDate!: string;

  @ApiPropertyOptional({ example: '2026-12-15' })
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1, { message: 'Inquiry must have at least 1 adult (INQ-01)' })
  adults: number = 1;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  children: number = 0;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  infants: number = 0;

  @ApiPropertyOptional({ example: 'Ethiopian Airlines' })
  @IsOptional()
  @IsString()
  preferredAirline?: string;

  @ApiPropertyOptional({ enum: TravelClass, default: TravelClass.ECONOMY })
  @IsOptional()
  @IsEnum(TravelClass)
  travelClass?: TravelClass;

  @ApiProperty({ example: 'telegram', description: 'walk-in, phone, or telegram' })
  @IsString()
  @IsNotEmpty()
  channel!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Assign directly to sales agent' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class UpdateInquiryDto {
  @ApiPropertyOptional({ enum: TripType })
  @IsOptional()
  @IsEnum(TripType)
  tripType?: TripType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  destination?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  travelDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  adults?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  children?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  infants?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  preferredAirline?: string;

  @ApiPropertyOptional({ enum: TravelClass })
  @IsOptional()
  @IsEnum(TravelClass)
  travelClass?: TravelClass;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class AssignInquiryDto {
  @ApiPropertyOptional({ description: 'Target sales agent ID (omit to self-assign)' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class ChangeInquiryStatusDto {
  @ApiProperty({ enum: InquiryStatus })
  @IsEnum(InquiryStatus)
  status!: InquiryStatus;
}

export class CreateInquiryOptionDto {
  @ApiProperty({ example: 'Ethiopian Airlines' })
  @IsString()
  @IsNotEmpty()
  airline!: string;

  @ApiProperty({ example: 'ET 600' })
  @IsString()
  @IsNotEmpty()
  flightNumbers!: string;

  @ApiProperty({ example: '2026-12-01T08:00:00Z' })
  @IsDateString()
  departAt!: string;

  @ApiProperty({ example: '2026-12-01T13:30:00Z' })
  @IsDateString()
  arriveAt!: string;

  @ApiProperty({ example: 0 })
  @IsInt()
  @Min(0)
  stops: number = 0;

  @ApiProperty({ example: 'Economy' })
  @IsString()
  @IsNotEmpty()
  travelClass!: string;

  @ApiProperty({ example: 25000.0 })
  @IsNumber()
  fareAdult!: number;

  @ApiPropertyOptional({ example: 18000.0 })
  @IsOptional()
  @IsNumber()
  fareChild?: number;

  @ApiPropertyOptional({ example: 2500.0 })
  @IsOptional()
  @IsNumber()
  fareInfant?: number;

  @ApiPropertyOptional({ description: 'Total price override (INQ-04)' })
  @IsOptional()
  @IsNumber()
  overrideTotalPrice?: number;

  @ApiPropertyOptional({ description: 'Reason if overriding calculated total price' })
  @IsOptional()
  @IsString()
  overrideReason?: string;

  @ApiPropertyOptional({ default: 'ETB' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ example: '2x23kg' })
  @IsOptional()
  @IsString()
  baggage?: string;

  @ApiPropertyOptional({ example: 'Non-refundable; 100 USD change fee' })
  @IsOptional()
  @IsString()
  conditions?: string;

  @ApiPropertyOptional({ example: '2026-11-20T18:00:00Z' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class ConvertInquiryToSaleDto {
  @ApiProperty({ description: 'Chosen Option ID' })
  @IsUUID()
  @IsNotEmpty()
  optionId!: string;

  @ApiPropertyOptional({ example: 'ETB' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ example: 500.0 })
  @IsOptional()
  @IsNumber()
  serviceFee?: number;
}

