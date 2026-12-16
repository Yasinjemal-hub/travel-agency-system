import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { normalizePhone } from '../../customers/dto/customer.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Password policy equals the staff one (8+ characters, letters and digits); 72 bytes is bcrypt's limit. */
export const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).+$/;

/** What the browser may send. There is deliberately NO Telegram field: the identity comes from the server-side token. */
export class RegisterCustomerDto {
  @IsString() @Transform(trim) @MinLength(2) @MaxLength(255)
  fullName!: string;

  @IsEmail({}, { message: 'Invalid email address' }) @Transform(trim) @MaxLength(255)
  email!: string;

  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'Phone number must be valid in E.164 format (e.g. +251911223344)' })
  @Transform(({ value }) => normalizePhone(typeof value === 'string' ? value.trim() : value))
  phone!: string;

  @IsString() @MinLength(8, { message: 'Password must be at least 8 characters' }) @MaxLength(72)
  @Matches(PASSWORD_RE, { message: 'Password must contain both letters and numbers' })
  password!: string;

  @IsString() @IsNotEmpty()
  passwordConfirm!: string;

  @IsOptional() @IsString() @Transform(trim) @MaxLength(100)
  nationality?: string;

  @IsOptional() @IsIn(['Male', 'Female', 'Other'], { message: 'Choose Male, Female or Other' })
  gender?: string;

  /** Stored encrypted; spaces and dashes are ignored. */
  @IsOptional() @IsString() @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '').toUpperCase() : value))
  @Matches(/^(?=.*\d)[A-Z0-9]{5,20}$/, { message: 'Enter the passport number as printed in the passport (5 to 20 letters and digits)' })
  passportNo?: string;

  @IsOptional() @IsString() @Transform(trim) @MaxLength(500)
  address?: string;
}

export class PortalLoginDto {
  @IsEmail() @Transform(trim) @MaxLength(255)
  email!: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  password!: string;
}

/** What customers may change themselves. Name, phone and passport stay with the agency. */
export class PortalProfileDto {
  @IsOptional() @Transform(trim) @IsEmail({}, { message: 'Enter a valid email address' }) @MaxLength(255)
  email?: string;

  /** Empty removes the address. */
  @IsOptional() @IsString() @Transform(trim) @MaxLength(500)
  address?: string;

  /** Needed only to change the email, because it is what the customer signs in with. */
  @IsOptional() @IsString() @MaxLength(200)
  currentPassword?: string;
}

export class PortalPreferencesDto {
  @IsBoolean()
  emailNotifications!: boolean;
}
