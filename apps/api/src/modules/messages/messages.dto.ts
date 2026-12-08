import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationChannel, NotificationStatus, NotificationType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { trim } from '../customers/dto/customer.dto';

/** TG-07: who receives it. Every criterion given must match; the travel criteria must match the same flight. */
export class AudienceDto {
  @ApiPropertyOptional({ description: 'Every active customer' })
  @IsOptional()
  @IsBoolean()
  everyone?: boolean;

  @ApiPropertyOptional({ type: [String], description: 'One or several chosen customers' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  customerIds?: string[];

  @ApiPropertyOptional({ example: '2026-12-10', description: 'Departing on or after this day (Addis Ababa)' })
  @IsOptional()
  @IsDateString()
  departFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-20', description: 'Departing on or before this day (Addis Ababa)' })
  @IsOptional()
  @IsDateString()
  departTo?: string;

  @ApiPropertyOptional({ example: 'DXB' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  destination?: string;

  @ApiPropertyOptional({ example: 'Ethiopian Airlines' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  airline?: string;

  @ApiPropertyOptional({ description: 'Has a flight that has not departed yet' })
  @IsOptional()
  @IsBoolean()
  hasUpcomingTravel?: boolean;
}

export class PreviewBroadcastDto {
  @ApiProperty({ type: AudienceDto })
  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  @ApiProperty({ maxLength: 3500, description: 'May use {customer_name}, {agency_name} and {agency_phone}' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write the message' })
  @MaxLength(3500)
  body!: string;

  @ApiPropertyOptional({ enum: ['HTML', 'TEXT'], default: 'TEXT' })
  @IsOptional()
  @IsIn(['HTML', 'TEXT'])
  parseMode?: 'HTML' | 'TEXT';
}

export class SendBroadcastDto extends PreviewBroadcastDto {
  @ApiProperty({ description: 'Chosen by the screen once per broadcast: sending the same id again does not send twice' })
  @IsUUID()
  id!: string;

  @ApiProperty({ maxLength: 150, description: 'Name shown to staff' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the broadcast a name' })
  @MaxLength(150)
  title!: string;

  @ApiProperty({ description: 'The number of reachable customers the sender confirmed in the preview' })
  @IsInt()
  @Min(1)
  confirmedRecipients!: number;
}

export class MessageListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: NotificationStatus })
  @IsOptional()
  @IsEnum(NotificationStatus)
  status?: NotificationStatus;

  @ApiPropertyOptional({ enum: NotificationType })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  @ApiPropertyOptional({ enum: ['TELEGRAM', 'EMAIL'] })
  @IsOptional()
  @IsIn(['TELEGRAM', 'EMAIL'])
  channel?: NotificationChannel;

  @ApiPropertyOptional({ description: 'Created on or after this day (Addis Ababa)' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'Created on or before this day (Addis Ababa)' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  broadcastId?: string;
}
