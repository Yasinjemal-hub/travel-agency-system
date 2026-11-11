import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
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
              before: null, // Specific before-states can be set by services
              after: responseBody ? JSON.stringify(responseBody).slice(0, 4000) : null,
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

