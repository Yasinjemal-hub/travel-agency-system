import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { CustomerAuthService, CUSTOMER_REFRESH_TTL_MS } from './customer-auth.service';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { PortalDataService } from './portal-data.service';
import { PortalLoginDto, PortalPreferencesDto, PortalProfileDto } from './dto/register.dto';
import { CreatePortalCaseReplyDto, CreatePortalSupportCaseDto } from './dto/support-portal.dto';
import { BookingChangeRequestDto } from './dto/portal-requests.dto';

const COOKIE = 'customerRefreshToken';
const COOKIE_PATH = '/api/v1/portal/auth'; // not sent to staff routes; the staff cookie is not sent here

const setCookie = (res: Response, value: string) =>
  res.cookie(COOKIE, value, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: CUSTOMER_REFRESH_TTL_MS, path: COOKIE_PATH });

const customerIdOf = (req: Request): string => (req.user as { customerId: string }).customerId;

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
  @RateLimit({ scope: 'portal-login', limit: 30, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: PortalLoginDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password);
    setCookie(res, r.refreshToken);
    return { accessToken: r.accessToken, customer: r.customer };
  }

  @Post('auth/refresh')
  @SkipAutoAudit()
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
    return this.data.profile(customerIdOf(req));
  }

  @Patch('me')
  @SkipAutoAudit() // the service writes its own entry
  @RateLimit({ scope: 'portal-profile', limit: 10, windowSeconds: 300 })
  @UseGuards(CustomerJwtGuard)
  updateProfile(@Req() req: Request, @Body() dto: PortalProfileDto) {
    return this.data.updateProfile(customerIdOf(req), dto);
  }

  @Patch('me/preferences')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  preferences(@Req() req: Request, @Body() dto: PortalPreferencesDto) {
    return this.data.setEmailNotifications(customerIdOf(req), dto.emailNotifications);
  }

  // ───────────────────────── Dashboard ─────────────────────────

  @Get('dashboard')
  @UseGuards(CustomerJwtGuard)
  dashboard(@Req() req: Request) {
    return this.data.dashboard(customerIdOf(req));
  }

  // ───────────────────────── Trips & Bookings ─────────────────────────

  @Get('trips')
  @UseGuards(CustomerJwtGuard)
  trips(@Req() req: Request) {
    return this.data.trips(customerIdOf(req));
  }

  @Get('bookings')
  @UseGuards(CustomerJwtGuard)
  bookings(@Req() req: Request) {
    return this.data.bookings(customerIdOf(req));
  }

  @Get('bookings/:id')
  @UseGuards(CustomerJwtGuard)
  bookingDetail(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.data.bookingDetail(customerIdOf(req), id);
  }

  @Post('bookings/:id/request')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  requestBookingChange(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BookingChangeRequestDto,
  ) {
    return this.data.requestBookingChange(customerIdOf(req), id, dto);
  }

  // ───────────────────────── Inquiries ─────────────────────────

  @Get('inquiries')
  @UseGuards(CustomerJwtGuard)
  inquiries(@Req() req: Request) {
    return this.data.inquiries(customerIdOf(req));
  }

  // ───────────────────────── Saved Passengers ─────────────────────────

  @Get('passengers')
  @UseGuards(CustomerJwtGuard)
  passengers(@Req() req: Request) {
    return this.data.passengers(customerIdOf(req));
  }

  // ───────────────────────── Payments ─────────────────────────

  @Get('payments')
  @UseGuards(CustomerJwtGuard)
  payments(@Req() req: Request) {
    return this.data.payments(customerIdOf(req));
  }

  // ───────────────────────── Notifications ─────────────────────────

  @Get('notifications')
  @UseGuards(CustomerJwtGuard)
  notifications(@Req() req: Request) {
    return this.data.notifications(customerIdOf(req));
  }

  @Patch('notifications/:id/read')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  markNotificationRead(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.data.markNotificationRead(customerIdOf(req), id);
  }

  // ───────────────────────── Support Cases ─────────────────────────

  @Get('support-cases')
  @UseGuards(CustomerJwtGuard)
  listSupportCases(@Req() req: Request) {
    return this.data.listSupportCases(customerIdOf(req));
  }

  @Get('support-cases/:id')
  @UseGuards(CustomerJwtGuard)
  getSupportCase(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.data.getSupportCase(customerIdOf(req), id);
  }

  @Post('support-cases')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  createSupportCase(@Req() req: Request, @Body() dto: CreatePortalSupportCaseDto) {
    return this.data.createSupportCase(customerIdOf(req), dto);
  }

  @Post('support-cases/:id/reply')
  @SkipAutoAudit()
  @UseGuards(CustomerJwtGuard)
  addCaseReply(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePortalCaseReplyDto,
  ) {
    return this.data.addCaseReply(customerIdOf(req), id, dto);
  }
}
