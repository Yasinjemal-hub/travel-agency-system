import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { NotificationChannel, UserNotificationStatus, UserNotificationType } from '@prisma/client';

// Global enableImplicitConversion turns "false" into true; read the raw value and accept only true/false.
const strictBool = () =>
  Transform(({ obj, key }) => {
    const v = obj[key];
    return v === 'true' ? true : v === 'false' ? false : v;
  });

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize: number = 25;
  @ApiPropertyOptional({ enum: UserNotificationType }) @IsOptional() @IsEnum(UserNotificationType) type?: UserNotificationType;
  @ApiPropertyOptional({ enum: NotificationChannel, default: 'IN_APP' }) @IsOptional() @IsEnum(NotificationChannel) channel?: NotificationChannel;
  @ApiPropertyOptional({ enum: UserNotificationStatus, description: 'Delivery status' }) @IsOptional() @IsEnum(UserNotificationStatus) status?: UserNotificationStatus;
  @ApiPropertyOptional({ description: 'true = unread only, false = read only' }) @IsOptional() @strictBool() @IsBoolean() unread?: boolean;
  @ApiPropertyOptional({ default: false }) @IsOptional() @strictBool() @IsBoolean() includeArchived?: boolean;
  @ApiPropertyOptional({ description: "Administrators only: another user's notifications" }) @IsOptional() @IsUUID() userId?: string;
}
