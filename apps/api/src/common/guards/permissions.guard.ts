import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  PERMISSION_CHECK_KEY,
  RequiredPermission,
} from '../decorators/require-permission.decorator';
import { hasPermission } from '../constants/permissions.matrix';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<RequiredPermission>(
      PERMISSION_CHECK_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required) {
      return true; // No explicit permission requirement on this route
    }

    const { user } = context.switchToHttp().getRequest();
    if (!user || !user.role) {
      throw new ForbiddenException('Access denied: unauthenticated or unknown role');
    }

    const allowed = hasPermission(user.role, required.area, required.action);
    if (!allowed) {
      throw new ForbiddenException(
        `Forbidden: Role ${user.role} lacks ${required.action} on ${required.area}`,
      );
    }

    return true;
  }
}

