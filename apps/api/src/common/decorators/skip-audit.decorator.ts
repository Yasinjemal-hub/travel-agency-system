import { SetMetadata } from '@nestjs/common';

export const SKIP_AUDIT_KEY = 'skip_auto_audit';

/**
 * Marks a route whose service writes its own (transactional) audit entry,
 * so the generic AuditInterceptor must not write a second one.
 */
export const SkipAutoAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
