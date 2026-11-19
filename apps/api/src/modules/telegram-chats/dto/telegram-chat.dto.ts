import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { isTelegramId, TOKEN_RE } from '../telegram-chat-rules';

// Global enableImplicitConversion would turn "false" into true; read the raw value and accept real booleans only.
const strictBool = () => Transform(({ obj, key }) => obj[key]);
// Telegram ids must stay exact: accept JSON numbers or digit strings, never coerce.
const rawId = () => Transform(({ obj, key }) => (typeof obj[key] === 'number' ? String(obj[key]) : obj[key]));
const text = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value));

@ValidatorConstraint({ name: 'telegramUserId', async: false })
class UserIdRule implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return isTelegramId(v);
  }
  defaultMessage() {
    return 'telegramUserId must be a positive Telegram user id';
  }
}
@ValidatorConstraint({ name: 'telegramChatId', async: false })
class ChatIdRule implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return isTelegramId(v, { allowNegative: true });
  }
  defaultMessage() {
    return 'chatId must be a Telegram chat id';
  }
}

export class LinkTelegramDto {
  @ApiProperty({ description: 'Customer to link. A one-time deep-link token is issued; ownership is proven by the bot.' })
  @IsUUID()
  customerId!: string;
}

export class TelegramProfileFields {
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @MaxLength(255) username?: string;
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @MaxLength(255) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @MaxLength(255) lastName?: string;
}

/** Sent by the Telegram bot (authenticated with the bot secret), never by a browser. */
export class VerifyTelegramDto extends TelegramProfileFields {
  @ApiProperty({ description: 'The one-time token from the /start deep-link payload' })
  @IsString() @MinLength(16) @MaxLength(64) @Matches(TOKEN_RE, { message: 'token is malformed' })
  token!: string;

  @ApiProperty() @rawId() @Validate(UserIdRule)
  telegramUserId!: string;

  @ApiProperty() @rawId() @Validate(ChatIdRule)
  chatId!: string;
}

export class UpdateTelegramProfileDto extends TelegramProfileFields {
  @ApiProperty() @rawId() @Validate(UserIdRule)
  telegramUserId!: string;
}

export class ChangeTelegramChatStatusDto {
  @ApiProperty() @strictBool() @IsBoolean() isActive!: boolean;
  @ApiPropertyOptional() @IsOptional() @text() @IsString() @MaxLength(500) reason?: string;
}
