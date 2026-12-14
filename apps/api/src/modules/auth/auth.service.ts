import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

/** Refresh tokens are stored only as a SHA-256 hash: a leaked database cannot be used to open sessions. */
export const hashRefreshToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** A valid bcrypt hash of a random value. Compared against when the account does not exist, so "no such user" costs as much time as "wrong password". */
const DUMMY_PASSWORD_HASH = '$2b$12$jeie3cuHemPlht3lpC7D6eqceCuLAgaeLsn0tuTmsBatD/1FYnvvK';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private config: ConfigService,
  ) {}

  /**
   * SEC-01: Authenticate with email + password
   * - bcrypt cost 12
   * - Lockout for 15 min after 5 failed logins
   */
  async login(dto: LoginDto, ipAddress: string) {
    const normalizedEmail = dto.email.toLowerCase().trim();

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user || !user.isActive) {
      await bcrypt.compare(dto.password, DUMMY_PASSWORD_HASH); // same cost as a real check: response time does not reveal which emails exist
      await this.createAuditLog(null, 'LOGIN_FAILED', 'user', null, ipAddress);
      throw new UnauthorizedException('Invalid email or password');
    }

    // Check lockout (SEC-01)
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutesLeft = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60000,
      );
      throw new ForbiddenException(
        `Account locked. Try again in ${minutesLeft} minutes.`,
      );
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);

    if (!isPasswordValid) {
      // If previous lockout expired, reset counter to 1, else increment
      const isLockoutExpired = user.lockedUntil && user.lockedUntil <= new Date();
      const attempts = isLockoutExpired ? 1 : user.failedLoginAttempts + 1;
      const updateData: any = { failedLoginAttempts: attempts };
      // Without this the old lock would reset the count on every failure, and the account could never lock again.
      if (isLockoutExpired) updateData.lockedUntil = null;

      // Lock after 5 failed attempts for 15 minutes (SEC-01)
      if (attempts >= 5) {
        updateData.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
        updateData.failedLoginAttempts = 0;
      }

      await this.prisma.user.update({
        where: { id: user.id },
        data: updateData,
      });

      // Audit failed login (SEC-05)
      await this.createAuditLog(null, 'LOGIN_FAILED', 'user', user.id, ipAddress);

      throw new UnauthorizedException('Invalid email or password');
    }

    // Reset failed attempts on success
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    // Generate tokens (SEC-02)
    const tokens = await this.generateTokens(user.id, user.email, user.role);

    // Audit successful login (SEC-05)
    await this.createAuditLog(user.id, 'LOGIN', 'user', user.id, ipAddress);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  /**
   * SEC-02: Refresh token rotation
   */
  async refresh(refreshToken: string) {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { token: hashRefreshToken(refreshToken) },
      include: { user: true },
    });

    if (!stored || stored.expiresAt < new Date() || !stored.user.isActive) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Delete old refresh token (rotation)
    await this.prisma.refreshToken.delete({ where: { id: stored.id } });

    // Generate new tokens
    return this.generateTokens(stored.user.id, stored.user.email, stored.user.role);
  }

  /**
   * Logout: invalidate refresh token (SEC-02)
   */
  async logout(refreshToken: string) {
    if (!refreshToken) return;
    await this.prisma.refreshToken.deleteMany({
      where: { token: hashRefreshToken(refreshToken) },
    });
  }

  /**
   * USR-03: Change own password
   * SEC-01: Min 8 chars, letters + numbers
   */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    const isCurrentValid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!isCurrentValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (await bcrypt.compare(dto.newPassword, user.passwordHash)) {
      throw new BadRequestException({ code: 'NEW_PASSWORD_UNCHANGED', message: 'The new password must be different from the current one' });
    }

    const hash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: hash,
        mustChangePassword: false,
      },
    });
    // Whoever knew the old password must not keep a session: every refresh token is revoked.
    // (The caller's own access token stays valid until it expires, a few minutes.)
    await this.prisma.refreshToken.deleteMany({ where: { userId } });

    await this.createAuditLog(userId, 'PASSWORD_CHANGE', 'user', userId, '');

    return { message: 'Password changed successfully' };
  }

  /**
   * Get current user profile (GET /auth/me)
   */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
    if (!user) throw new UnauthorizedException('User not found');
    return user;
  }

  // ─── Private helpers ───

  private async generateTokens(userId: string, email: string, role: string) {
    const payload = { sub: userId, email, role };

    const accessToken = this.jwtService.sign(payload);

    // Refresh token: random UUID stored in DB (SEC-02)
    const refreshTokenValue = uuidv4();
    const refreshExpiry = this.config.get('JWT_REFRESH_EXPIRY', '8h');
    const expiresAt = new Date(
      Date.now() + this.parseExpiry(refreshExpiry),
    );

    await this.prisma.refreshToken.create({
      data: {
        token: hashRefreshToken(refreshTokenValue), // the client gets the raw value, the database keeps only its hash
        userId,
        expiresAt,
      },
    });

    return { accessToken, refreshToken: refreshTokenValue };
  }

  private parseExpiry(expiry: any): number {
    if (!expiry || typeof expiry !== 'string') {
      return 8 * 60 * 60 * 1000; // default 8 hours
    }
    const match = expiry.match(/^(\d+)(h|m|d)$/);
    if (!match) return 8 * 60 * 60 * 1000;
    const value = parseInt(match[1]);
    switch (match[2]) {
      case 'm': return value * 60 * 1000;
      case 'h': return value * 60 * 60 * 1000;
      case 'd': return value * 24 * 60 * 60 * 1000;
      default: return 8 * 60 * 60 * 1000;
    }
  }

  private async createAuditLog(
    userId: string | null,
    action: string,
    entityType: string,
    entityId: string | null,
    ipAddress: string,
  ) {
    try {
      await this.prisma.auditLog.create({
        data: { userId, action, entityType, entityId, ipAddress },
      });
    } catch (err) {
      // Don't let an audit log failure crash the caller
      console.warn('AuditLog record failed:', err);
    }
  }
}
