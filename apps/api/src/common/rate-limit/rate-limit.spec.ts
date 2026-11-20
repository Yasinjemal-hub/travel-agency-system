import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FixedWindowLimiter } from './fixed-window-limiter';
import { RateLimit, RateLimitGuard, resetRateLimits } from './rate-limit.guard';

describe('FixedWindowLimiter', () => {
  it('allows up to the limit inside a window, then refuses, and tells the client how long to wait', () => {
    let t = 1_000_000;
    const l = new FixedWindowLimiter(3, 60_000, () => t);
    expect([l.hit('a').allowed, l.hit('a').allowed, l.hit('a').allowed]).toEqual([true, true, true]);
    const blocked = l.hit('a');
    expect(blocked).toMatchObject({ allowed: false, remaining: 0 });
    expect(blocked.retryAfterSec).toBe(60);
    t += 20_000;
    expect(l.hit('a').retryAfterSec).toBe(40);
  });

  it('a new window starts after it expires', () => {
    let t = 0;
    const l = new FixedWindowLimiter(1, 1000, () => t);
    expect(l.hit('a').allowed).toBe(true);
    expect(l.hit('a').allowed).toBe(false);
    t = 1000;
    expect(l.hit('a').allowed).toBe(true);
  });

  it('clients are counted separately (one noisy client cannot lock out another)', () => {
    const l = new FixedWindowLimiter(1, 60_000, () => 0);
    expect(l.hit('1.1.1.1').allowed).toBe(true);
    expect(l.hit('1.1.1.1').allowed).toBe(false);
    expect(l.hit('2.2.2.2').allowed).toBe(true);
  });

  it('memory stays bounded however many clients appear', () => {
    const t = 0;
    const l = new FixedWindowLimiter(5, 60_000, () => t, 100);
    for (let i = 0; i < 1000; i++) l.hit(`ip-${i}`);
    expect(l.size).toBeLessThanOrEqual(100);
  });

  it('reports the remaining budget', () => {
    const l = new FixedWindowLimiter(3, 1000, () => 0);
    expect(l.hit('a').remaining).toBe(2);
    expect(l.hit('a').remaining).toBe(1);
  });
});

describe('RateLimitGuard', () => {
  class Routes {
    @RateLimit({ scope: 'login-test', limit: 2, windowSeconds: 60 })
    login() {}
    unlimited() {}
  }
  const ctx = (handler: Function, ip = '9.9.9.9') => {
    const headers: Record<string, string> = {};
    return { ctx: { getHandler: () => handler, getClass: () => Routes, switchToHttp: () => ({ getRequest: () => ({ ip }), getResponse: () => ({ setHeader: (k: string, v: string) => (headers[k] = v) }) }) } as any, headers };
  };
  const guard = () => new RateLimitGuard(new Reflector());
  beforeEach(resetRateLimits);

  it('lets a client through up to the limit, then answers 429 RATE_LIMITED with Retry-After', () => {
    const r = new Routes();
    const g = guard();
    expect(g.canActivate(ctx(r.login).ctx)).toBe(true);
    expect(g.canActivate(ctx(r.login).ctx)).toBe(true);
    const third = ctx(r.login);
    try {
      g.canActivate(third.ctx);
      throw new Error('should have been limited');
    } catch (e: any) {
      expect(e).toBeInstanceOf(HttpException);
      expect(e.getStatus()).toBe(429);
      expect(e.getResponse()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(Number(third.headers['Retry-After'])).toBeGreaterThan(0);
    }
  });

  it('is per client IP', () => {
    const r = new Routes();
    const g = guard();
    for (let i = 0; i < 2; i++) g.canActivate(ctx(r.login, '1.1.1.1').ctx);
    expect(() => g.canActivate(ctx(r.login, '1.1.1.1').ctx)).toThrow(HttpException);
    expect(g.canActivate(ctx(r.login, '2.2.2.2').ctx)).toBe(true);
  });

  it('routes without a limit are untouched', () => {
    const r = new Routes();
    const g = guard();
    for (let i = 0; i < 50; i++) expect(g.canActivate(ctx(r.unlimited).ctx)).toBe(true);
  });
});
