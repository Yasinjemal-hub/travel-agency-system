import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { assertCustomerPortalEnabled, CUSTOMER_JWT_AUDIENCE, CUSTOMER_JWT_ISSUER, customerJwtSecret } from './portal-config';

export const hashCustomerRefreshToken = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
/** Valid bcrypt hash of a random value: compared against when the account does not exist, so timing does not reveal accounts. */
const DUMMY_HASH = '$2b$12$jeie3cuHemPlht3lpC7D6eqceCuLAgaeLsn0tuTmsBatD/1FYnvvK';
export const CUSTOMER_REFRESH_TTL_MS = 8 * 60 * 60 * 1000;

@Injectable()
export class CustomerAuthService {
  private readonly jwt = new JwtService({ secret: customerJwtSecret(), signOptions: { algorithm: 'HS256' } });

  constructor(private readonly prisma: PrismaService) {}

  private async issue(customerId: string) {
    const accessToken = await this.jwt.signAsync(
      { sub: customerId, typ: 'customer' },
      { audience: CUSTOMER_JWT_AUDIENCE, issuer: CUSTOMER_JWT_ISSUER, expiresIn: process.env.JWT_ACCESS_EXPIRY || '15m' },
    );
    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.customerRefreshToken.create({
      data: { token: hashCustomerRefreshToken(refreshToken), customerId, expiresAt: new Date(Date.now() + CUSTOMER_REFRESH_TTL_MS) },
    });
    return { accessToken, refreshToken };
  }

  /** Email + password; 5 failures lock the account for 15 minutes (same policy as staff). */
  async login(email: string, password: string) {
    assertCustomerPortalEnabled();
    const emailNormalized = email.toLowerCase().trim();
    const c = await this.prisma.customer.findUnique({ where: { emailNormalized } });
    if (!c || !c.isActive || !c.passwordHash) {
      await bcrypt.compare(password, DUMMY_HASH);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (c.lockedUntil && c.lockedUntil > new Date()) {
      throw new ForbiddenException(`Account locked. Try again in ${Math.ceil((c.lockedUntil.getTime() - Date.now()) / 60000)} minutes.`);
    }
    if (!(await bcrypt.compare(password, c.passwordHash))) {
      const expired = c.lockedUntil && c.lockedUntil <= new Date();
      const attempts = expired ? 1 : c.failedLoginAttempts + 1;
      await this.prisma.customer.update({
        where: { id: c.id },
        data: attempts >= 5 ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + 15 * 60_000) } : { failedLoginAttempts: attempts },
      });
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.prisma.customer.update({ where: { id: c.id }, data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });
    return { ...(await this.issue(c.id)), customer: { id: c.id, fullName: c.fullName } };
  }

  /** Rotation: the presented token is deleted atomically; a replayed token finds nothing. */
  async refresh(refreshToken: string) {
    assertCustomerPortalEnabled();
    const hash = hashCustomerRefreshToken(refreshToken);
    const stored = await this.prisma.customerRefreshToken.findUnique({ where: { token: hash }, include: { customer: { select: { isActive: true, passwordHash: true } } } });
    if (!stored || stored.expiresAt < new Date() || !stored.customer.isActive || !stored.customer.passwordHash) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const del = await this.prisma.customerRefreshToken.deleteMany({ where: { id: stored.id } });
    if (del.count !== 1) throw new UnauthorizedException('Invalid or expired refresh token');
    return this.issue(stored.customerId);
  }

  async logout(refreshToken?: string) {
    if (refreshToken) await this.prisma.customerRefreshToken.deleteMany({ where: { token: hashCustomerRefreshToken(refreshToken) } });
  }
}
