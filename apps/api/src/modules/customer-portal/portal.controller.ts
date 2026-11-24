import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import { CustomerAuthService, CUSTOMER_REFRESH_TTL_MS } from './customer-auth.service';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { PortalDataService } from './portal-data.service';
import { PortalLoginDto, PortalPreferencesDto } from './dto/register.dto';
import { CreatePortalCaseReplyDto, CreatePortalSupportCaseDto } from './dto/support-portal.dto';

const COOKIE = 'customerRefreshToken';
const COOKIE_PATH = '/api/v1/portal/auth'; // not sent to staff routes; the staff cookie is not sent here

const setCookie = (res: Response, value: string) =>
  res.cookie(COOKIE, value, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: CUSTOMER_REFRESH_TTL_MS, path: COOKIE_PATH });

/** Customer portal API. Separate session (key, audience, cookie) from the staff API; nothing here accepts a customer id. */
@ApiExcludeController()
@Controller('portal')
export class PortalController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly data: PortalDataService,
  ) {}

  @Post('auth/login')
  @SkipAutoAudit()
  @UseGuards(RateLimitGuard)
  @RateLimit({ scope: 'portal-login', limit: 30, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: PortalLoginDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password);
    setCookie(res, r.refreshToken);
    return { accessToken: r.accessToken, customer: r.customer };
  }

  @Post('auth/refresh')
  @SkipAutoAudit()
  @UseGuards(RateLimitGuard)
  @RateLimit({ scope: 'portal-refresh', limit: 60, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = (req as any).cookies?.[COOKIE];
    if (!token) throw new UnauthorizedException({ code: 'NO_REFRESH_TOKEN', message: 'No session' });
    const r = await this.auth.refresh(token);
    setCookie(res, r.refreshToken);
    return { accessToken: r.accessToken };
  }

  /** Needs only the refresh cookie, so it also works once the access token has expired. */
  @Post('auth/logout')
  @SkipAutoAudit()
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout((req as any).cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
    return { message: 'Logged out' };
  }

  @Get('me')
  @UseGuards(CustomerJwtGuard)
  me(@Req() req: Request) {
    return this.data.profile((req.user as { customerId: string }).customerId);
  }

  @Patch('me/preferences')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  preferences(@Req() req: Request, @Body() dto: PortalPreferencesDto) {
    return this.data.setEmailNotifications((req.user as { customerId: string }).customerId, dto.emailNotifications);
  }

  @Get('trips')
  @UseGuards(CustomerJwtGuard)
  trips(@Req() req: Request) {
    return this.data.trips((req.user as { customerId: string }).customerId);
  }

  // ───────────────────────── Support Cases ─────────────────────────

  @Get('support-cases')
  @UseGuards(CustomerJwtGuard)
  listSupportCases(@Req() req: Request) {
    return this.data.listSupportCases((req.user as { customerId: string }).customerId);
  }

  @Get('support-cases/:id')
  @UseGuards(CustomerJwtGuard)
  getSupportCase(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.data.getSupportCase((req.user as { customerId: string }).customerId, id);
  }

  @Post('support-cases')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  createSupportCase(@Req() req: Request, @Body() dto: CreatePortalSupportCaseDto) {
    return this.data.createSupportCase((req.user as { customerId: string }).customerId, dto);
  }

  @Post('support-cases/:id/reply')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  addCaseReply(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePortalCaseReplyDto,
  ) {
    return this.data.addCaseReply((req.user as { customerId: string }).customerId, id, dto);
  }
}
