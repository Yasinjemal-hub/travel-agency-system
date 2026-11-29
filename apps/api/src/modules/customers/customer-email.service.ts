import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { NotificationChannel, NotificationType, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditContext } from '../../common/decorators/audit-context.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { ProviderRegistry } from '../integrations/common/provider-registry';
import { CustomerMessagesService, EMAIL_ADDRESS } from '../notifications/orchestrator/customer-messages.service';
import { SendCustomerEmailDto } from './dto/customer.dto';

/** Why an e-mail cannot be sent, in words staff can act on. */
const REASONS: Record<string, string> = {
  EMAIL_NOT_CONFIGURED: 'E-mail is not set up on the server (EMAIL_HOST is missing).',
  CUSTOMER_INACTIVE: 'This customer is deactivated.',
  EMAIL_OPT_OUT: 'This customer has turned e-mail notifications off.',
  NO_EMAIL: 'This customer has no valid e-mail address on file.',
  TEST_MODE_RECIPIENT_BLOCKED: "E-mail is in test mode and this customer's address is not in EMAIL_ALLOWED_RECIPIENTS.",
};

/**
 * Staff write an e-mail to one customer from the customer profile.
 *
 * Who may send: ADMIN and MANAGER to any customer; SALES_AGENT and SUPPORT_AGENT only to customers assigned to them
 * (account agent); nobody else. The message goes through the normal customer outbound queue (rendered with the
 * `notice` template, which escapes it and strips e-mail addresses / phone / passport numbers), so it is retried like
 * any other customer e-mail, re-checked against opt-out at send time, and appears in the customer's timeline. Every send
 * is also in the audit log.
 */
@Injectable()
export class CustomerEmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
    private readonly messages: CustomerMessagesService,
  ) {}

  /** Same rule the UI uses to show the button. */
  static canEmail(actor: { id: string; role: UserRole }, assignedAgentId: string | null) {
    if (actor.role === UserRole.ADMIN || actor.role === UserRole.MANAGER) return true;
    if (actor.role === UserRole.SALES_AGENT || actor.role === UserRole.SUPPORT_AGENT) return assignedAgentId === actor.id;
    return false;
  }

  async send(customerId: string, dto: SendCustomerEmailDto, actor: { id: string; role: UserRole }, audit?: AuditContext) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, email: true, isActive: true, emailOptOut: true, assignedAgentId: true },
    });
    if (!c) throw new NotFoundException(`Customer with ID ${customerId} not found`);

    if (!CustomerEmailService.canEmail(actor, c.assignedAgentId)) {
      throw new ForbiddenException({
        code: 'EMAIL_FORBIDDEN',
        message:
          actor.role === UserRole.SALES_AGENT || actor.role === UserRole.SUPPORT_AGENT
            ? 'You can only e-mail customers assigned to you. Assign the customer to yourself first, or ask a manager.'
            : 'Your role cannot e-mail customers',
      });
    }
    if (!dto.subject?.trim() || !dto.message?.trim()) throw new BadRequestException({ code: 'EMPTY_EMAIL', message: 'Subject and message are required' });

    // Refuse up front with a clear reason instead of queuing a row that would only be skipped.
    const provider = this.registry.enabled(NotificationChannel.EMAIL);
    const reason = !provider
      ? 'EMAIL_NOT_CONFIGURED'
      : !c.isActive ? 'CUSTOMER_INACTIVE' : c.emailOptOut ? 'EMAIL_OPT_OUT' : !c.email || !EMAIL_ADDRESS.test(c.email.trim()) ? 'NO_EMAIL'
      : provider.allowsRecipient && !provider.allowsRecipient(c.email) ? 'TEST_MODE_RECIPIENT_BLOCKED'
      : null;
    if (reason) throw new UnprocessableEntityException({ code: reason, message: REASONS[reason] });

    const messageId = randomUUID();
    const result = await this.prisma.$transaction(async (tx) => {
      const queued = await this.messages.enqueueEmail(tx, {
        customerId: c.id,
        type: NotificationType.STAFF_EMAIL,
        template: 'notice',
        data: { title: dto.subject.trim(), message: dto.message.trim() },
        idempotencyKey: `staff-email:${messageId}`,
        relatedType: 'customers',
        relatedId: c.id,
        createdBy: actor.id,
      });
      await tx.auditLog.create({
        data: {
          userId: audit?.userId ?? actor.id,
          action: 'EMAIL_SENT',
          entityType: 'customers',
          entityId: c.id,
          before: null,
          // The subject only: the message body lives in the notification row, not duplicated into the audit log.
          after: JSON.stringify({ subject: dto.subject.trim(), status: queued, messageId }),
          ipAddress: audit?.ipAddress ?? null,
        },
      });
      return queued;
    });

    const row = await this.prisma.notification.findUnique({
      where: { idempotencyKey: `staff-email:${messageId}` },
      select: { id: true, status: true, subject: true, createdAt: true, error: true },
    });
    return { status: result, notification: row };
  }
}
