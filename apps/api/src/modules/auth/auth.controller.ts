import {
  Controller,
  Post,
  Body,
  Get,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import { AllowWhilePasswordChangeRequired } from '../../common/decorators/allow-password-change.decorator';

/** SEC-02: Secure unless explicitly running over plain http on a developer machine (COOKIE_INSECURE=true, never in production). */
export function refreshCookieSecure(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') return true;
  return env.COOKIE_INSECURE !== 'true';
}

const REFRESH_COOKIE_PATH = '/api/v1/auth';

function setRefreshCookie(res: Response, token: string) {
  res.cookie('refreshToken', token, {
    httpOnly: true,
    secure: refreshCookieSecure(),
    sameSite: 'strict',
    maxAge: 8 * 60 * 60 * 1000, // 8 hours, renewed on every refresh = idle timeout
    path: REFRESH_COOKIE_PATH,
  });
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Post('login')
  @UseGuards(RateLimitGuard)
  // Per client IP, in addition to the per-account lockout: stops password guessing across many accounts, and
  // stops one client from locking other people's accounts out by guessing wrong on purpose.
  @RateLimit({ scope: 'login', limit: 30, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with email and password (USR-02)' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = req.ip || req.socket.remoteAddress || '';
    const result = await this.authService.login(dto, ip);

    // Set refresh token as httpOnly cookie (SEC-02)
    setRefreshCookie(res, result.refreshToken);

    // SEC-02: the refresh token is never put in the body, so page scripts cannot read it.
    return {
      accessToken: result.accessToken,
      user: result.user,
    };
  }

  @Post('logout')
  @AllowWhilePasswordChangeRequired()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout and invalidate refresh token (SEC-02)' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken: string | undefined = (req as any).cookies?.refreshToken;
    if (refreshToken) {
      await this.authService.logout(refreshToken);
    }
    res.clearCookie('refreshToken', { path: REFRESH_COOKIE_PATH });
    return { message: 'Logged out successfully' };
  }

  @Post('refresh')
  @UseGuards(RateLimitGuard)
  @RateLimit({ scope: 'refresh', limit: 60, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token (SEC-02)' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // SEC-02: accepted only from the httpOnly cookie, never from the body.
    const refreshToken: string | undefined = (req as any).cookies?.refreshToken;
    if (!refreshToken) {
      // Throw (don't write to `res`): returning the Response object from a handler made the
      // audit interceptor try to serialize it and crashed the process with "headers sent".
      throw new UnauthorizedException({
        code: 'NO_REFRESH_TOKEN',
        message: 'No refresh cookie: please sign in again',
      });
    }

    const tokens = await this.authService.refresh(refreshToken);

    setRefreshCookie(res, tokens.refreshToken);

    return {
      accessToken: tokens.accessToken,
    };
  }

  @Post('change-password')
  @AllowWhilePasswordChangeRequired()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change own password (USR-03, SEC-01)' })
  async changePassword(
    @CurrentUser('id') userId: string,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(userId, dto);
  }

  @Get('me')
  @AllowWhilePasswordChangeRequired()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user profile (USR-03)' })
  async getProfile(@CurrentUser('id') userId: string) {
    return this.authService.getProfile(userId);
  }
}
