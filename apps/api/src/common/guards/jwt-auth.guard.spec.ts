import 'reflect-metadata';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowWhilePasswordChangeRequired } from '../decorators/allow-password-change.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

class Routes {
  open() {}
  @AllowWhilePasswordChangeRequired()
  changePassword() {}
}
const ctx = (handler: Function) => ({ getHandler: () => handler, getClass: () => Routes }) as any;
const guard = () => new JwtAuthGuard(new Reflector());
const user = (over: Record<string, unknown> = {}) => ({ id: 'u1', role: 'SALES_AGENT', isActive: true, mustChangePassword: false, ...over });

describe('JwtAuthGuard: a temporary password must be replaced first', () => {
  const r = new Routes();

  it('a user with a normal password reaches every route', () => {
    expect(guard().handleRequest(null, user(), null, ctx(r.open))).toMatchObject({ id: 'u1' });
  });

  it('a user holding a temporary password is refused everywhere else with PASSWORD_CHANGE_REQUIRED', () => {
    try {
      guard().handleRequest(null, user({ mustChangePassword: true }), null, ctx(r.open));
      throw new Error('should have been refused');
    } catch (e: any) {
      expect(e).toBeInstanceOf(ForbiddenException);
      expect(e.getResponse()).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    }
  });

  it('...but may change the password (the route is marked)', () => {
    expect(guard().handleRequest(null, user({ mustChangePassword: true }), null, ctx(r.changePassword))).toMatchObject({ id: 'u1' });
  });

  it('a missing user or an error is still 401 (authentication comes first)', () => {
    expect(() => guard().handleRequest(null, false, null, ctx(r.open))).toThrow(UnauthorizedException);
    expect(() => guard().handleRequest(new Error('boom'), null, null, ctx(r.open))).toThrow('boom');
  });
});
