import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FixedWindowLimiter } from './fixed-window-limiter';

export const RATE_LIMIT_KEY = 'rate_limit';

export interface RateLimitOptions {
  /** Names the counter: two routes with the same scope share a budget. */
  scope: string;
  limit: number;
  windowSeconds: number;
}

/** Limits how often one client IP may call a route. Over the limit: 429 with Retry-After. */
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);

const limiters = new Map<string, FixedWindowLimiter>();

/** For tests: forgets every counter. */
export const resetRateLimits = () => limiters.forEach((l) => l.reset());

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const opts = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!opts) return true;

    let limiter = limiters.get(opts.scope);
    if (!limiter) {
      limiter = new FixedWindowLimiter(opts.limit, opts.windowSeconds * 1000);
      limiters.set(opts.scope, limiter);
    }
    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    // req.ip is the socket address unless the app is told it sits behind a trusted proxy (TRUST_PROXY, see main.ts)
    const result = limiter.hit(String(req.ip ?? req.socket?.remoteAddress ?? 'unknown'));
    if (!result.allowed) {
      res.setHeader?.('Retry-After', String(result.retryAfterSec));
      throw new HttpException({ code: 'RATE_LIMITED', message: `Too many requests. Try again in ${result.retryAfterSec} seconds.` }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
