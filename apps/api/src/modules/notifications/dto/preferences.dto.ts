import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsOptional, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { NotificationChannel, UserNotificationType } from '@prisma/client';
import { NOTIFICATION_CATEGORIES } from '../notification-rules';

/** A real boolean only: the app converts types implicitly, so "false" would otherwise become true. */
const strictBool = () => Transform(({ obj, key }) => obj[key]);

export class PreferenceItemDto {
  @ApiProperty({ enum: UserNotificationType, required: false, description: 'One notification type. Give this or `category`.' })
  @IsOptional()
  @IsEnum(UserNotificationType)
  type?: UserNotificationType;

  @ApiProperty({ enum: Object.keys(NOTIFICATION_CATEGORIES), required: false, description: 'A group of types (applies to each of them). Give this or `type`.' })
  @IsOptional()
  @IsIn(Object.keys(NOTIFICATION_CATEGORIES), { message: `category must be one of ${Object.keys(NOTIFICATION_CATEGORIES).join(', ')}` })
  category?: keyof typeof NOTIFICATION_CATEGORIES;

  @ApiProperty({ enum: NotificationChannel, description: 'IN_APP can be switched off per type, except essential operational messages' })
  @IsEnum(NotificationChannel)
  channel!: NotificationChannel;

  @ApiProperty()
  @strictBool()
  @IsBoolean({ message: 'enabled must be true or false' })
  enabled!: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({ type: [PreferenceItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  preferences!: PreferenceItemDto[];
}
