import { Body, Controller, Get, Global, Module, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { SettingsService } from './settings.service';

class EscalationHoursDto {
  @IsNumber() @Min(0.25) @Max(24 * 30) LOW!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) MEDIUM!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) HIGH!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) URGENT!: number;
}

export class UpdateSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) agencyName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) agencyPhone?: string;
  @ApiPropertyOptional({ description: 'https:// URL of the logo shown in exports and the portal' })
  @IsOptional() @IsString() @MaxLength(500) @Matches(/^(https:\/\/\S+)?$/, { message: 'agencyLogoUrl must be an https:// URL' })
  agencyLogoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'defaultCurrency must be a 3-letter ISO code' }) defaultCurrency?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @Matches(/^[A-Z]{3}$/, { each: true, message: 'each currency must be a 3-letter ISO code' })
  currencies?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0.25) @Max(24 * 14) inquiryOverdueHours?: number;
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsNumber({}, { each: true }) @Min(1, { each: true }) @Max(24 * 30, { each: true })
  reminderIntervalsHours?: number[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() departureRemindersEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() thankYouEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paymentReceiptsEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paymentRemindersEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() supportConfirmationsEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() inquiryFollowUpsEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() telegramSelfRegistrationEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => EscalationHoursDto) supportEscalationHours?: EscalationHoursDto;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(90) supportAutoCloseDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(30) travelCompletedAfterDays?: number;
}

/**
 * USR-05: the Settings screen. "Only administrators can open it": both reading and writing need TEMPLATES_SETTINGS
 * UPDATE, which only ADMIN holds (table 3.8a). Other modules read settings through SettingsService, not over HTTP.
 */
@ApiTags('Settings')
@Controller('settings')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermission('TEMPLATES_SETTINGS', 'UPDATE')
  @ApiOperation({ summary: 'Agency settings (USR-05); bot token masked' })
  get() {
    return this.settings.view();
  }

  @Patch()
  @SkipAutoAudit() // the service writes SETTINGS_UPDATED with before/after (SEC-05)
  @RequirePermission('TEMPLATES_SETTINGS', 'UPDATE')
  @ApiOperation({ summary: 'Change agency settings (USR-05, TPL-04, INQ-08)' })
  update(@Body() dto: UpdateSettingsDto, @AuditCtx() audit: AuditContext) {
    return this.settings.update(dto as any, { id: audit.userId! }, audit.ipAddress);
  }
}

@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
