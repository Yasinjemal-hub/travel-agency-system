import { applyDecorators, CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

const KEY = 'report-roles';

/** Table 3.8a narrows "Reports: read" per role (support agents: support reports only); runs after the permission check. */
@Injectable()
export class ReportRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.get<UserRole[]>(KEY, ctx.getHandler());
    if (!roles || roles.includes(ctx.switchToHttp().getRequest().user?.role)) return true;
    throw new ForbiddenException('Your role cannot open this report');
  }
}

export const ReportRoles = (...roles: UserRole[]) => applyDecorators(SetMetadata(KEY, roles), UseGuards(ReportRolesGuard));

export const FINANCIAL_REPORT_ROLES = [UserRole.ADMIN, UserRole.MANAGER, UserRole.SALES_AGENT, UserRole.FINANCE_OFFICER];
export const AGENT_REPORT_ROLES = [UserRole.ADMIN, UserRole.MANAGER, UserRole.SALES_AGENT];
