import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConversationStatus, ConversationTopic } from '@prisma/client';

export class CreateCustomerConversationDto {
  @ApiProperty({ enum: ConversationTopic, example: 'GENERAL_INQUIRY' })
  @IsEnum(ConversationTopic)
  topic!: ConversationTopic;

  @ApiPropertyOptional({ example: 'Flight rescheduling question' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  subject?: string;

  @ApiProperty({ example: 'Hello, I would like to check available seats.' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @ApiPropertyOptional({ description: 'Optional linked booking/sale UUID' })
  @IsOptional()
  @IsUUID()
  saleId?: string;

  @ApiPropertyOptional({ description: 'Optional linked inquiry UUID' })
  @IsOptional()
  @IsUUID()
  inquiryId?: string;

  @ApiPropertyOptional({ description: 'Optional client idempotency ID to prevent duplicate submissions' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientTempId?: string;
}

export class SendMessageDto {
  @ApiProperty({ example: 'Thank you for following up.' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @ApiPropertyOptional({ description: 'Client idempotency temp ID' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientTempId?: string;
}

export class SendToCustomerDto {
  @ApiProperty({ description: 'Customer UUID; needs a linked Telegram chat' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ example: 'Please send us a copy of your passport.', maxLength: 4000 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Write the message' })
  @MaxLength(4000)
  message!: string;

  @ApiPropertyOptional({ description: 'Client idempotency ID: the same one sends the message only once' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientTempId?: string;
}

export class AssignConversationDto {
  @ApiProperty({ description: 'User UUID of assignee or null to unassign' })
  @IsOptional()
  @IsUUID()
  assignedTo!: string | null;

  @ApiPropertyOptional({ example: 'Assigned to support lead' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class ChangeConversationStatusDto {
  @ApiProperty({ enum: ConversationStatus, example: 'RESOLVED' })
  @IsEnum(ConversationStatus)
  status!: ConversationStatus;
}

export class LinkSupportCaseDto {
  @ApiProperty({ description: 'Support Case UUID to link to this conversation' })
  @IsUUID()
  supportCaseId!: string;
}

export class ConversationListQueryDto {
  @ApiPropertyOptional({ enum: ConversationStatus })
  @IsOptional()
  @IsEnum(ConversationStatus)
  status?: ConversationStatus;

  @ApiPropertyOptional({ enum: ConversationTopic })
  @IsOptional()
  @IsEnum(ConversationTopic)
  topic?: ConversationTopic;

  @ApiPropertyOptional({ description: 'Filter by assigned agent UUID, or "unassigned", or "me"' })
  @IsOptional()
  @IsString()
  assignedTo?: string;

  @ApiPropertyOptional({ description: 'Filter by customer UUID' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Search term matching customer name, reference, or preview' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
