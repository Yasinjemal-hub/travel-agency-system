import { IsBoolean, IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CasePriority, CaseStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { trim } from '../../customers/dto/customer.dto';

export const SUPPORT_CHANNELS = ['walk-in', 'phone', 'telegram', 'email', 'other'] as const;

export class CreateSupportCaseDto {
  @ApiProperty({ description: 'Existing customer ID' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Subject is required' })
  @MaxLength(500)
  subject!: string;

  @ApiProperty({ maxLength: 10000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Description is required' })
  @MaxLength(10000)
  description!: string;

  @ApiPropertyOptional({ enum: CasePriority, default: CasePriority.MEDIUM })
  @IsOptional()
  @IsEnum(CasePriority)
  priority?: CasePriority;

  @ApiPropertyOptional({ description: 'Support category ID (see GET /support-cases/categories); defaults to "General"' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'A sale of the same customer this case is about' })
  @IsOptional()
  @IsUUID()
  saleId?: string;

  @ApiPropertyOptional({ enum: SUPPORT_CHANNELS, default: 'other' })
  @IsOptional()
  @IsIn(SUPPORT_CHANNELS)
  channel?: (typeof SUPPORT_CHANNELS)[number];

  @ApiPropertyOptional({ description: 'Support staff to own the case (Admin / Manager: anyone eligible; Support agent: self)' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class UpdateSupportCaseDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Subject must not be empty' })
  @MaxLength(500)
  subject?: string;

  @ApiPropertyOptional({ maxLength: 10000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Description must not be empty' })
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional({ enum: CasePriority })
  @IsOptional()
  @IsEnum(CasePriority)
  priority?: CasePriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Link a sale of the same customer, or null to unlink' })
  @IsOptional()
  @ValidateIf((o) => o.saleId !== null)
  @IsUUID()
  saleId?: string | null;
}

export class AssignSupportCaseDto {
  @ApiPropertyOptional({ description: 'Support staff user ID; omit to assign to yourself' })
  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class EscalateSupportCaseDto {
  @ApiProperty({ description: 'The manager or administrator who takes over the escalation' })
  @IsUUID()
  escalatedTo!: string;

  @ApiProperty({ maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the case is escalated' })
  @MaxLength(1000)
  reason!: string;
}

export class CreateSupportCategoryDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Category name is required' })
  @MaxLength(100)
  name!: string;
}

export class UpdateSupportCategoryDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Category name must not be empty' })
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ obj }) => obj.isActive)
  @IsBoolean({ message: 'isActive must be true or false' })
  isActive?: boolean;
}

export class ChangeSupportCaseStatusDto {
  @ApiProperty({ enum: CaseStatus })
  @IsEnum(CaseStatus)
  status!: CaseStatus;

  @ApiPropertyOptional({ maxLength: 1000, description: 'Why the status changes (kept in the history)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ maxLength: 5000, description: 'Required when the status becomes RESOLVED' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  resolution?: string;
}

export class CreateSupportCaseNoteDto {
  @ApiProperty({ maxLength: 5000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Note must not be empty' })
  @MaxLength(5000)
  body!: string;

  @ApiPropertyOptional({
    default: true,
    description: 'true (default): internal staff note, never shown to customers. false: a customer-facing response or customer reply',
  })
  @IsOptional()
  // The app converts types implicitly (so "false" would become true); read the raw JSON value so only real booleans pass.
  @Transform(({ obj }) => obj.isInternal)
  @IsBoolean({ message: 'isInternal must be true or false' })
  isInternal?: boolean;
}

export const SUPPORT_SORT_FIELDS = ['createdAt', 'updatedAt', 'priority', 'status', 'caseNumber', 'resolvedAt'] as const;
export const SUPPORT_SORT_PATTERN = new RegExp(`^(${SUPPORT_SORT_FIELDS.join('|')})(:(asc|desc))?$`);

export class SupportCaseListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'createdAt:desc', description: `One of ${SUPPORT_SORT_FIELDS.join(', ')} with :asc or :desc` })
  @IsOptional()
  @Matches(SUPPORT_SORT_PATTERN, {
    message: `sort must be one of ${SUPPORT_SORT_FIELDS.join(', ')}, optionally followed by :asc or :desc`,
  })
  sort?: string;

  @ApiPropertyOptional({ enum: CaseStatus })
  @IsOptional()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiPropertyOptional({ enum: CasePriority })
  @IsOptional()
  @IsEnum(CasePriority)
  priority?: CasePriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Staff user UUID, "me" or "unassigned"' })
  @IsOptional()
  @ValidateIf((o) => o.assignedTo !== 'me' && o.assignedTo !== 'unassigned')
  @IsUUID('all', { message: 'assignedTo must be a user ID, "me" or "unassigned"' })
  assignedTo?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'true: only cases not yet RESOLVED / CLOSED; false: only finished ones' })
  @IsOptional()
  @IsIn(['true', 'false'])
  open?: 'true' | 'false';

  @ApiPropertyOptional({ enum: ['true'], description: 'Only escalated cases (SUP-05)' })
  @IsOptional()
  @IsIn(['true'])
  escalated?: 'true';
}
