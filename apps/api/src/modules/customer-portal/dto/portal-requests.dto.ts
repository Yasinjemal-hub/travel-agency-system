import { Transform } from 'class-transformer';
import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';

export enum BookingRequestType {
  CANCELLATION = 'CANCELLATION',
  MODIFICATION = 'MODIFICATION',
  SPECIAL_ASSISTANCE = 'SPECIAL_ASSISTANCE',
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class BookingChangeRequestDto {
  @IsEnum(BookingRequestType, { message: 'Request type must be CANCELLATION, MODIFICATION, or SPECIAL_ASSISTANCE' })
  type!: BookingRequestType;

  @IsString()
  @Transform(trim)
  @MinLength(5, { message: 'Reason must be at least 5 characters' })
  @MaxLength(1000, { message: 'Reason cannot exceed 1000 characters' })
  reason!: string;
}
