import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';
import { SKIP_AUDIT_KEY } from '../decorators/skip-audit.decorator';

// deeplink: the Telegram deep link embeds the one-time link code in its URL.
const SENSITIVE_KEY = /token|password|secret|hash|linkcode|deeplink|passport/i;

/** Deep copy with the value of every secret-looking key replaced, so tokens/passwords never reach audit_logs. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? '[REDACTED]' : redactSecrets(v)]),
    );
  }
  return value;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private prisma: PrismaService,
    private reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    // Routes whose service writes its own transactional audit entry
    if (this.reflector.get<boolean>(SKIP_AUDIT_KEY, context.getHandler())) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();
    const { method, url, body, ip, user } = request;

    // We only automatically audit mutating methods (POST, PATCH, PUT, DELETE)
    // Auth login/logout writes its own specific audit events
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) || url.includes('/auth/login')) {
      return next.handle();
    }

    const entityType = this.extractEntityType(url);
    const action = this.methodToAction(method);

    return next.handle().pipe(
      tap(async (responseBody) => {
        try {
          const entityId = responseBody?.id || responseBody?.data?.id || request.params?.id || null;
          await this.prisma.auditLog.create({
            data: {
              userId: user?.id || null,
              action: action,
              entityType: entityType,
              entityId: entityId,
              before: request.auditBefore ? JSON.stringify(redactSecrets(request.auditBefore)).slice(0, 4000) : null, // set by the route (SEC-05)
              after: responseBody ? JSON.stringify(redactSecrets(responseBody)).slice(0, 4000) : null,
              ipAddress: ip || request.socket?.remoteAddress || null,
            },
          });
        } catch (err) {
          // Never fail the main request due to an audit write error
          console.error('AuditInterceptor error:', err);
        }
      }),
    );
  }

  private methodToAction(method: string): string {
    switch (method) {
      case 'POST': return 'CREATE';
      case 'PATCH':
      case 'PUT': return 'UPDATE';
      case 'DELETE': return 'DELETE';
      default: return method;
    }
  }

  private extractEntityType(url: string): string {
    const cleanUrl = url.replace(/^\/api\/v1\//, '').split('?')[0];
    const parts = cleanUrl.split('/');
    return parts[0] || 'unknown';
  }
}

