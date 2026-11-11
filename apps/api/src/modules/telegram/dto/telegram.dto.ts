import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  IsArray,
  IsDateString,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SendSingleNotificationDto {
  @ApiProperty({ description: 'Customer UUID' })
  @IsUUID()
  @IsNotEmpty()
  customerId!: string;

  @ApiProperty({ example: 'Hello, your visa documents are ready.' })
  @IsString()
  @IsNotEmpty()
  message!: string;
}

export class BroadcastFilterDto {
  @ApiPropertyOptional({ description: 'Optional list of specific customer UUIDs' })
  @IsOptional()
  @IsArray()
  customerIds?: string[];

  @ApiPropertyOptional({ example: 'DXB', description: 'Filter by travel destination' })
  @IsOptional()
  @IsString()
  destination?: string;

  @ApiPropertyOptional({ example: 'Ethiopian Airlines', description: 'Filter by airline' })
  @IsOptional()
  @IsString()
  airline?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateString()
  travelDateFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  travelDateTo?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  hasUpcomingTravel?: boolean;
}

export class PreviewBroadcastDto extends BroadcastFilterDto {
  @ApiProperty({ example: 'Special promotion for Dubai flights!' })
  @IsString()
  @IsNotEmpty()
  message!: string;
}

export class ExecuteBroadcastDto extends PreviewBroadcastDto {
  @ApiProperty({ example: true, description: 'Confirmation flag required to prevent accidental broadcasts' })
  @IsBoolean()
  confirmed!: boolean;
}

