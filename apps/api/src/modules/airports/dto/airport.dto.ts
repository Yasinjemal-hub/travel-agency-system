import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { cleanCode, cleanText, emptyToNull, isValidTimezone, IATA_RE, ICAO_RE, COUNTRY_CODE_RE } from '../airport-rules';

// enableImplicitConversion would turn any non-empty string (even "false") into true before validation,
// so read the RAW value and accept only real booleans or the exact strings "true" / "false".
const strictBool = () =>
  Transform(({ obj, key }) => {
    const v = obj[key];
    return v === 'true' ? true : v === 'false' ? false : v;
  });

@ValidatorConstraint({ name: 'ianaTimezone', async: false })
class IanaTimezone implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && isValidTimezone(v);
  }
  defaultMessage() {
    return 'timezone must be a valid IANA time zone, e.g. Africa/Addis_Ababa';
  }
}

const text = () => Transform(({ value }) => cleanText(value));
const code = () => Transform(({ value }) => emptyToNull(cleanCode(value)));
const optionalText = () => Transform(({ value }) => emptyToNull(cleanText(value)));

export class CreateAirportDto {
  @ApiProperty({ example: 'Bole International Airport' })
  @text() @IsString() @IsNotEmpty() @MaxLength(255)
  name!: string;

  @ApiProperty({ example: 'ADD', description: '3 letters; stored upper-case' })
  @code() @Matches(IATA_RE, { message: 'iataCode must be exactly 3 letters (A-Z)' })
  iataCode!: string;

  @ApiPropertyOptional({ example: 'HAAB', description: '4 letters/digits; stored upper-case' })
  @IsOptional() @code() @Matches(ICAO_RE, { message: 'icaoCode must be exactly 4 letters or digits' })
  icaoCode?: string | null;

  @ApiProperty({ example: 'Addis Ababa' })
  @text() @IsString() @IsNotEmpty() @MaxLength(255)
  city!: string;

  @ApiProperty({ example: 'Ethiopia' })
  @text() @IsString() @IsNotEmpty() @MaxLength(255)
  country!: string;

  @ApiPropertyOptional({ example: 'ET', description: 'ISO 3166-1 alpha-2' })
  @IsOptional() @code() @Matches(COUNTRY_CODE_RE, { message: 'countryCode must be a 2-letter ISO 3166-1 code' })
  countryCode?: string | null;

  @ApiPropertyOptional({ example: 'Africa/Addis_Ababa' })
  @IsOptional() @optionalText() @Validate(IanaTimezone)
  timezone?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @strictBool() @IsBoolean()
  isActive?: boolean;
}

/** PATCH: every field optional; required ones (name, codes' presence) can be changed but not blanked. */
export class UpdateAirportDto {
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @IsNotEmpty() @MaxLength(255) name?: string;
  @ApiPropertyOptional() @IsOptional() @code() @Matches(IATA_RE, { message: 'iataCode must be exactly 3 letters (A-Z)' }) iataCode?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @code() @Matches(ICAO_RE, { message: 'icaoCode must be exactly 4 letters or digits' }) icaoCode?: string | null;
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @IsNotEmpty() @MaxLength(255) city?: string;
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @IsNotEmpty() @MaxLength(255) country?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @code() @Matches(COUNTRY_CODE_RE, { message: 'countryCode must be a 2-letter ISO 3166-1 code' }) countryCode?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @optionalText() @Validate(IanaTimezone) timezone?: string | null;
}

export class ChangeAirportStatusDto {
  @ApiProperty() @strictBool() @IsBoolean() isActive!: boolean;
}


export class AirportListQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize: number = 25;
  @ApiPropertyOptional({ description: 'Matches name, IATA, ICAO, city or country' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) country?: string;
  @ApiPropertyOptional() @IsOptional() @code() @Matches(COUNTRY_CODE_RE, { message: 'countryCode must be a 2-letter ISO 3166-1 code' }) countryCode?: string;
  @ApiPropertyOptional({ description: 'Omit for all airports (admins) ' }) @IsOptional() @strictBool() @IsBoolean() isActive?: boolean;
}

export class AirportSearchQueryDto {
  @ApiPropertyOptional({ description: 'Free text: IATA/ICAO code, name, city or country' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ description: 'IATA code (exact, case-insensitive)' }) @IsOptional() @IsString() @MaxLength(10) iata?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) country?: string;
  @ApiPropertyOptional({ description: 'Include inactive airports (administrators only)', default: false }) @IsOptional() @strictBool() @IsBoolean() includeInactive?: boolean;
  @ApiPropertyOptional({ default: 20, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit: number = 20;
}
