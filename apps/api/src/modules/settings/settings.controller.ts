import { Body, Controller, Get, Global, Module, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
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

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

class EscalationHoursDto {
  @IsNumber() @Min(0.25) @Max(24 * 30) LOW!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) MEDIUM!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) HIGH!: number;
  @IsNumber() @Min(0.25) @Max(24 * 30) URGENT!: number;
}

class BankAccountDto {
  @trim() @IsString() @IsNotEmpty({ message: 'Enter the bank name' }) @MaxLength(80) bankName!: string;
  @trim() @IsString() @IsNotEmpty({ message: 'Enter the account name' }) @MaxLength(120) accountName!: string;
  @trim() @IsString() @Matches(/^(?=.*\d)[A-Za-z0-9][A-Za-z0-9 -]{3,38}[A-Za-z0-9]$/, { message: 'Enter the account number: 5 to 40 digits or letters' }) accountNumber!: string;
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO code' }) currency!: string;
}

export class UpdateSettingsDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @IsNotEmpty({ message: 'Enter the agency name' }) @MaxLength(120) agencyName?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(40) @Matches(/^(\+?[\d\s()/,-]*\d[\d\s()/,-]*)?$/, { message: 'Enter a phone number, e.g. +251 11 661 0000' }) agencyPhone?: string;
  @ApiPropertyOptional({ description: 'https:// URL of the logo shown in exports and the portal' })
  @IsOptional() @trim() @IsString() @MaxLength(500) @Matches(/^(https:\/\/\S+)?$/, { message: 'The logo must be an https:// address' })
  agencyLogoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'defaultCurrency must be a 3-letter ISO code' }) defaultCurrency?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @Matches(/^[A-Z]{3}$/, { each: true, message: 'each currency must be a 3-letter ISO code' })
  currencies?: string[];
  @ApiPropertyOptional({ type: [BankAccountDto], description: 'Accounts customers pay into (CR-004)' })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => BankAccountDto)
  bankAccounts?: BankAccountDto[];
  /** Dates, reminders and customer texts are all in Addis Ababa time; another value would be saved but never used. */
  @ApiPropertyOptional() @IsOptional() @IsIn(['Africa/Addis_Ababa'], { message: 'Only Africa/Addis_Ababa is supported' }) timezone?: string;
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
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bookingUpdatesEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() telegramSelfRegistrationEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() websiteInquiriesEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => EscalationHoursDto) supportEscalationHours?: EscalationHoursDto;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(90) supportAutoCloseDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(30) travelCompletedAfterDays?: number;
}

/**
 * USR-05: the Settings screen. "Only administrators can open it": both reading and writing need TEMPLATES_SETTINGS
 * UPDATE, which only ADMIN holds (table 3.8a). Only the currencies are open to all staff, for their forms. Other modules read settings through SettingsService, not over HTTP.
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

  /** Every signed-in staff member: the currencies to offer on sales, inquiries and flight options. */
  @Get('currencies')
  @RequirePermission('INQUIRIES', 'READ') // held by every staff role
  @ApiOperation({ summary: 'Default and enabled currencies (SAL-10)' })
  async currencies() {
    const { defaultCurrency, currencies } = await this.settings.get();
    return { defaultCurrency, currencies };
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
