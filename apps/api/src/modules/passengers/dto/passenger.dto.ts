import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsCalendarDate, strictBoolean } from '../../customers/dto/customer.dto';
import { PASSENGER_TYPES, cleanName } from '../passenger-rules';

/** Letters of any script, marks, spaces, apostrophes, dots and hyphens: "Mary-Jane O'Neil", "Ayşe", "አበበ". */
const NAME = /^\p{L}[\p{L}\p{M}'.\- ]*$/u;
const NAME_RULE = { message: 'Names may contain letters, spaces, hyphens, apostrophes and dots only' };

const name = ({ value }: { value: unknown }) => (typeof value === 'string' ? cleanName(value) : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** "ep-123 4567" -> "EP1234567" */
const passport = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '').toUpperCase() : value);

export const GENDERS = ['M', 'F', 'X'] as const;
const PASSPORT_NUMBER = /^[A-Z0-9]{5,20}$/;
const PASSPORT_RULE = { message: 'passportNumber must be 5-20 letters or digits' };
const NATIONALITY_RULE = { message: 'nationality must be a 3-letter ISO country code, e.g. ETH' };

/** One person on a sale. Used by POST /sales/:saleId/passengers and by the initial list of POST /sales. */
export class PassengerInputDto {
  @ApiProperty({ example: 'Abebe', description: 'First (given) name as on the passport' })
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  firstName!: string;

  @ApiPropertyOptional({ example: 'Bikila' })
  @IsOptional()
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  middleName?: string;

  @ApiProperty({ example: 'Demisse', description: 'Surname as on the passport' })
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  lastName!: string;

  @ApiProperty({ enum: PASSENGER_TYPES, description: 'On the first departure date: infant under 2, child 2-11, adult 12+' })
  @IsIn(PASSENGER_TYPES)
  passengerType!: (typeof PASSENGER_TYPES)[number];

  @ApiPropertyOptional({ example: '1990-05-14' })
  @IsOptional()
  @IsCalendarDate({ notFuture: true })
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: GENDERS })
  @IsOptional()
  @Transform(upper)
  @IsIn(GENDERS)
  gender?: (typeof GENDERS)[number];

  @ApiPropertyOptional({ example: 'ETH' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, NATIONALITY_RULE)
  nationality?: string;

  @ApiPropertyOptional({ example: 'EP1234567', description: 'Stored encrypted; shown masked' })
  @IsOptional()
  @Transform(passport)
  @Matches(PASSPORT_NUMBER, PASSPORT_RULE)
  passportNumber?: string;

  @ApiPropertyOptional({ example: '2032-03-01', description: 'Required with passportNumber' })
  @IsOptional()
  @IsCalendarDate()
  passportExpiryDate?: string;
}

export class CreatePassengerDto extends PassengerInputDto {
  @ApiPropertyOptional({ description: 'Confirm that a passenger with the same name and no known date of birth is a different person' })
  @IsOptional()
  @Transform(strictBoolean)
  @IsBoolean()
  confirmDuplicate?: boolean;
}

/** PATCH /passengers/:id. `version` must be the version you read. Send null to clear an optional field. */
export class UpdatePassengerDto {
  @ApiProperty({ example: 1, description: 'Version of the passenger this change is based on (optimistic locking)' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  firstName?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  middleName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(name)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, NAME_RULE)
  lastName?: string;

  @ApiPropertyOptional({ enum: PASSENGER_TYPES })
  @IsOptional()
  @IsIn(PASSENGER_TYPES)
  passengerType?: (typeof PASSENGER_TYPES)[number];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsCalendarDate({ notFuture: true })
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: GENDERS, nullable: true })
  @IsOptional()
  @Transform(upper)
  @IsIn(GENDERS)
  gender?: (typeof GENDERS)[number] | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, NATIONALITY_RULE)
  nationality?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'null removes the passport (number and expiry)' })
  @IsOptional()
  @Transform(passport)
  @Matches(PASSPORT_NUMBER, PASSPORT_RULE)
  passportNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsCalendarDate()
  passportExpiryDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(strictBoolean)
  @IsBoolean()
  confirmDuplicate?: boolean;
}

export class GetPassengerQueryDto {
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Return the full passport number. Audited; Admin, Manager and the owning agent only.' })
  @IsOptional()
  @IsIn(['true', 'false'])
  revealPassport?: 'true' | 'false';
}
