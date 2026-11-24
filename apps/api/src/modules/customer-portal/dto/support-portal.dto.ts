import { CasePriority } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreatePortalSupportCaseDto {
  @IsString()
  @Transform(trim)
  @MinLength(3, { message: 'Subject must be at least 3 characters' })
  @MaxLength(500, { message: 'Subject cannot exceed 500 characters' })
  subject!: string;

  @IsString()
  @Transform(trim)
  @MinLength(5, { message: 'Description must be at least 5 characters' })
  description!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Invalid category ID' })
  categoryId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Invalid booking reference / sale ID' })
  saleId?: string;

  @IsOptional()
  @IsEnum(CasePriority, { message: 'Priority must be LOW, MEDIUM, HIGH, or URGENT' })
  priority?: CasePriority;
}

export class CreatePortalCaseReplyDto {
  @IsString()
  @Transform(trim)
  @IsNotEmpty({ message: 'Reply message cannot be empty' })
  body!: string;
}
