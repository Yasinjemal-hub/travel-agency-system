import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { UpdatePreferencesDto } from './dto/preferences.dto';
import { PreferencesService } from './preferences.service';

/**
 * Each user manages only their OWN settings (the user id always comes from the token, never from the request), so no
 * role permission is needed. Registered before NotificationsController so `/notifications/preferences` is not read as an id.
 */
@ApiTags('Notification preferences')
@Controller('notifications/preferences')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class PreferencesController {
  constructor(private readonly service: PreferencesService) {}

  @Get()
  @ApiOperation({ summary: 'My notification channels and opt-ins (in-app is always on)' })
  get(@CurrentUser() user: any) {
    return this.service.get(user.id);
  }

  @Patch()
  @SkipAutoAudit()
  @ApiOperation({ summary: 'Turn Telegram / e-mail copies on or off per notification type (only the listed items change)' })
  update(@CurrentUser() user: any, @Body() dto: UpdatePreferencesDto) {
    return this.service.update(user.id, dto.preferences);
  }

  /** Kept so existing clients that use PUT keep working; identical behaviour to PATCH. */
  @Put()
  @SkipAutoAudit()
  @ApiOperation({ summary: 'Same as PATCH (kept for existing clients)', deprecated: true })
  updateLegacy(@CurrentUser() user: any, @Body() dto: UpdatePreferencesDto) {
    return this.service.update(user.id, dto.preferences);
  }

  @Post('telegram-link')
  @SkipAutoAudit() // the response carries a one-time token: it must never be copied into the audit log
  @HttpCode(201)
  @ApiOperation({ summary: 'Start linking my Telegram: returns a one-time deep link for the bot' })
  link(@CurrentUser() user: any) {
    return this.service.issueTelegramLink(user.id);
  }

  @Delete('telegram-link')
  @SkipAutoAudit()
  @HttpCode(204)
  @ApiOperation({ summary: 'Unlink my Telegram (Telegram opt-ins are removed)' })
  async unlink(@CurrentUser() user: any) {
    await this.service.unlinkTelegram(user.id);
  }
}
