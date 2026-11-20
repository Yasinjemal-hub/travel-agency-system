import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { NotificationChannel, UserNotificationType } from '@prisma/client';

/** A real boolean only: the app converts types implicitly, so "false" would otherwise become true. */
const strictBool = () => Transform(({ obj, key }) => obj[key]);

export class PreferenceItemDto {
  @ApiProperty({ enum: UserNotificationType })
  @IsEnum(UserNotificationType)
  type!: UserNotificationType;

  @ApiProperty({ enum: ['TELEGRAM', 'EMAIL'], description: 'In-app is always on and cannot be changed' })
  @IsIn([NotificationChannel.TELEGRAM, NotificationChannel.EMAIL], { message: 'channel must be TELEGRAM or EMAIL (in-app is always on)' })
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
