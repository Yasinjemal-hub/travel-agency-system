import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Protects portal routes. Distinct from the staff JwtAuthGuard; `req.user` is `{ customerId }` and nothing else. */
@Injectable()
export class CustomerJwtGuard extends AuthGuard('customer-jwt') {
  handleRequest(err: any, user: any) {
    if (err || !user) throw err || new UnauthorizedException('Authentication token missing or invalid');
    return user;
  }
}
