import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  IsNumber,
  IsArray,
  ValidateNested,
  ArrayMinSize,
  IsDateString,
  Matches,
  IsBoolean,
  IsEnum,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TicketStatus } from '@prisma/client';

export class CreatePassengerDto {
  @ApiProperty({ example: 'Abebe Bikila' })
  @IsString()
  @IsNotEmpty({ message: 'Passenger full name is required' })
  fullName!: string;

  @ApiProperty({ example: 'adult', enum: ['adult', 'child', 'infant'] })
  @IsString()
  @IsNotEmpty()
  passengerType!: string;

  @ApiPropertyOptional({ example: 'EP1234567' })
  @IsOptional()
  @IsString()
  passportNo?: string;

  @ApiPropertyOptional({ example: '0711234567890', description: '13-digit ticket number' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{13}$/, { message: 'Ticket number must be exactly 13 digits (SAL-02)' })
  ticketNumber?: string;
}

export class CreateSegmentDto {
  @ApiProperty({ example: 1 })
  @IsNumber()
  sequence: number = 1;

  @ApiProperty({ example: 'Ethiopian Airlines' })
  @IsString()
  @IsNotEmpty()
  airline!: string;

  @ApiProperty({ example: 'ET 600' })
  @IsString()
  @IsNotEmpty()
  flightNo!: string;

  @ApiProperty({ example: 'ADD' })
  @IsString()
  @IsNotEmpty()
  origin!: string;

  @ApiProperty({ example: 'DXB' })
  @IsString()
  @IsNotEmpty()
  destination!: string;

  @ApiProperty({ example: '2026-12-01T08:00:00Z' })
  @IsDateString()
  departAt!: string;

  @ApiProperty({ example: '2026-12-01T13:30:00Z' })
  @IsDateString()
  arriveAt!: string;

  @ApiProperty({ example: 'Economy' })
  @IsString()
  @IsNotEmpty()
  travelClass!: string;
}

export class CreateSaleDto {
  @ApiProperty({ description: 'Customer UUID' })
  @IsUUID()
  @IsNotEmpty()
  customerId!: string;

  @ApiPropertyOptional({ description: 'Source inquiry UUID' })
  @IsOptional()
  @IsUUID()
  inquiryId?: string;

  @ApiPropertyOptional({ example: 'AB12CD' })
  @IsOptional()
  @IsString()
  pnr?: string;

  @ApiProperty({ example: 25000.0 })
  @IsNumber()
  amountDue!: number;

  @ApiPropertyOptional({ example: 500.0 })
  @IsOptional()
  @IsNumber()
  serviceFee?: number;

  @ApiPropertyOptional({ example: 'ETB', default: 'ETB' })
  @IsOptional()
  @IsString()
  currency: string = 'ETB';

  @ApiProperty({ type: [CreateSegmentDto], description: 'Must have at least one segment (SAL-01)' })
  @IsArray()
  @ArrayMinSize(1, { message: 'A sale needs at least one segment (SAL-01)' })
  @ValidateNested({ each: true })
  @Type(() => CreateSegmentDto)
  segments!: CreateSegmentDto[];

  @ApiProperty({ type: [CreatePassengerDto], description: 'Must have at least one passenger (SAL-01)' })
  @IsArray()
  @ArrayMinSize(1, { message: 'A sale needs at least one passenger (SAL-01)' })
  @ValidateNested({ each: true })
  @Type(() => CreatePassengerDto)
  passengers!: CreatePassengerDto[];
}

export class RecordPaymentDto {
  @ApiProperty({ example: 25000.0, description: 'Negative for refunds (SAL-04)' })
  @IsNumber()
  amount!: number;

  @ApiPropertyOptional({ example: 'ETB', default: 'ETB' })
  @IsOptional()
  @IsString()
  currency: string = 'ETB';

  @ApiProperty({ example: 'bank_transfer', enum: ['cash', 'bank_transfer', 'mobile_money', 'other'] })
  @IsString()
  @IsNotEmpty()
  method!: string;

  @ApiPropertyOptional({ example: 'Commercial Bank of Ethiopia' })
  @IsOptional()
  @IsString()
  channel?: string;

  @ApiPropertyOptional({ example: 'TXN-987654321' })
  @IsOptional()
  @IsString()
  referenceNo?: string;

  @ApiProperty({ example: '2026-11-15T10:00:00Z' })
  @IsDateString()
  paidAt!: string;

  @ApiPropertyOptional({ example: 'Full payment received' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isRefund: boolean = false;
}

export class IssueTicketDto {
  @ApiProperty({ example: 'AB12CD', description: 'PNR booking reference (SAL-07)' })
  @IsString()
  @IsNotEmpty({ message: 'PNR is required for issuing tickets (SAL-07)' })
  pnr!: string;

  @ApiProperty({ example: '2026-11-15T12:00:00Z' })
  @IsDateString()
  issuedAt!: string;

  @ApiProperty({
    description: 'Map of passengerId to 13-digit ticketNumber (SAL-02, SAL-07)',
    example: { 'd7b1...': '0711234567890' },
  })
  @IsNotEmpty({ message: 'Ticket numbers are required for every passenger' })
  passengerTickets!: Record<string, string>;
}

export class ChangeTicketStatusDto {
  @ApiProperty({ enum: TicketStatus })
  @IsEnum(TicketStatus)
  status!: TicketStatus;
}

