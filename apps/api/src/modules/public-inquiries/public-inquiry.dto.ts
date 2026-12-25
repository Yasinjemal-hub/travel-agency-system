import { ApiProperty, ApiPropertyOptional, IntersectionType, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CreateCustomerDto, trim } from '../customers/dto/customer.dto';
import { CreateInquiryDto } from '../inquiries/dto/inquiry.dto';

/** CR-001, WEB-01: what a visitor may send. The same rules as for staff, and none of the staff fields. */
export class PublicInquiryDto extends IntersectionType(
  PickType(CreateCustomerDto, ['fullName', 'phone'] as const),
  PickType(CreateInquiryDto, ['tripType', 'origin', 'destination', 'travelDate', 'returnDate', 'legs', 'adults', 'children', 'infants', 'preferredAirline', 'travelClass'] as const),
) {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** Hidden on the page: people leave it empty, form-filling robots do not. */
  @ApiPropertyOptional({ description: 'Leave empty' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;
}

export class TrackInquiryDto {
  @ApiProperty({ description: 'The code from the private link' })
  @IsString()
  @MaxLength(100)
  token!: string;
}

export class PublicAirportQueryDto {
  @ApiProperty({ example: 'Addis' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  q!: string;
}
