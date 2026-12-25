import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { assertCustomerPortalEnabled, CUSTOMER_JWT_AUDIENCE, CUSTOMER_JWT_ISSUER, customerJwtSecret } from './portal-config';

export interface CustomerJwtPayload {
  sub: string;
  typ: 'customer';
}

/**
 * The customer session strategy. Own signing key, required audience + issuer, and a `typ` claim: a staff token fails
 * signature verification here, and a customer token fails it in the staff strategy. The customer row is re-read on
 * every request, so a deactivated customer loses access immediately.
 */
@Injectable()
export class CustomerJwtStrategy extends PassportStrategy(Strategy, 'customer-jwt') {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: customerJwtSecret(),
      audience: CUSTOMER_JWT_AUDIENCE,
      issuer: CUSTOMER_JWT_ISSUER,
      algorithms: ['HS256'],
    });
  }

  async validate(payload: CustomerJwtPayload) {
    assertCustomerPortalEnabled();
    if (payload?.typ !== 'customer') throw new UnauthorizedException('Invalid token');
    const c = await this.prisma.customer.findUnique({ where: { id: payload.sub }, select: { id: true, isActive: true, passwordHash: true } });
    if (!c || !c.isActive || !c.passwordHash) throw new UnauthorizedException('Account inactive or not found');
    return { customerId: c.id };
  }
}
