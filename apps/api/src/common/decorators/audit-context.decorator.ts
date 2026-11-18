import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuditContext {
  userId: string | null;
  ipAddress: string | null;
}

/** Extracts who/where for audit entries written by services. */
export const AuditCtx = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuditContext => {
    const req = ctx.switchToHttp().getRequest();
    return {
      userId: req.user?.id ?? null,
      ipAddress: req.ip || req.socket?.remoteAddress || null,
    };
  },
);
