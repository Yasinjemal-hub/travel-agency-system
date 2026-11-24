import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CasePriority, CaseStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { auditTime } from '../../common/utils/audit-time';
import { CreatePortalCaseReplyDto, CreatePortalSupportCaseDto } from './dto/support-portal.dto';

const DEFAULT_CATEGORY = 'General';

/**
 * Data and actions for the signed-in customer in the customer portal.
 * EVERY query is strictly scoped by the customerId from the verified session token.
 * Internal notes, staff private fields, and staff identities are never leaked to customers.
 */
@Injectable()
export class PortalDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
  ) {}

  async profile(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        nationality: true,
        registeredAt: true,
        emailOptOut: true,
        telegramChats: {
          where: { isVerified: true },
          select: { username: true, firstName: true, lastName: true, linkedAt: true, isActive: true },
          take: 1,
        },
      },
    });
    if (!c) throw new NotFoundException('Profile not found');
    const { telegramChats, emailOptOut, ...rest } = c;
    return { ...rest, emailNotifications: !emailOptOut, telegram: telegramChats[0] ?? null };
  }

  /** The customer's own e-mail preference. Takes effect immediately. */
  async setEmailNotifications(customerId: string, enabled: boolean) {
    await this.prisma.customer.update({ where: { id: customerId }, data: { emailOptOut: !enabled } });
    return { emailNotifications: enabled };
  }

  async trips(customerId: string) {
    const sales = await this.prisma.sale.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        reference: true,
        pnr: true,
        ticketStatus: true,
        amountDue: true,
        currency: true,
        paymentDueDate: true,
        saleDate: true,
        segments: {
          orderBy: { sequence: 'asc' },
          select: {
            airline: true,
            flightNo: true,
            origin: true,
            destination: true,
            departAt: true,
            arriveAt: true,
            travelClass: true,
          },
        },
        passengers: { select: { firstName: true, lastName: true } },
      },
    });
    return sales.map((s) => ({ ...s, amountDue: s.amountDue.toString() }));
  }

  // ───────────────────────── Support Cases (Customer Portal) ─────────────────────────

  /** List all support cases opened by this customer. */
  async listSupportCases(customerId: string) {
    const cases = await this.prisma.supportCase.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        reference: true,
        subject: true,
        status: true,
        priority: true,
        createdAt: true,
        resolvedAt: true,
        category: { select: { id: true, name: true } },
        sale: { select: { id: true, reference: true } },
      },
    });

    return cases.map((c) => ({
      id: c.id,
      caseNumber: c.reference,
      subject: c.subject,
      status: c.status,
      priority: c.priority,
      category: c.category.name,
      bookingReference: c.sale?.reference ?? null,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
    }));
  }

  /**
   * Get single support case details for this customer.
   * SECURITY GUARANTEE: Never selects or returns internal notes (where isInternal: false).
   */
  async getSupportCase(customerId: string, caseId: string) {
    const c = await this.prisma.supportCase.findFirst({
      where: { id: caseId, customerId },
      select: {
        id: true,
        reference: true,
        subject: true,
        description: true,
        status: true,
        priority: true,
        resolution: true,
        createdAt: true,
        resolvedAt: true,
        category: { select: { id: true, name: true } },
        sale: { select: { id: true, reference: true } },
        comments: {
          // STRICT PRIVACY: Internal staff notes are excluded at database query level
          where: { isInternal: false },
          select: {
            id: true,
            body: true,
            createdAt: true,
            isInternal: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!c) throw new NotFoundException('Support case not found');

    return {
      id: c.id,
      caseNumber: c.reference,
      subject: c.subject,
      description: c.description,
      status: c.status,
      priority: c.priority,
      category: c.category.name,
      bookingReference: c.sale?.reference ?? null,
      resolution: c.resolution,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
      messages: c.comments.map((cm) => ({
        id: cm.id,
        body: cm.body,
        createdAt: cm.createdAt,
      })),
    };
  }

  /** Customer opens a new support case from the portal. */
  async createSupportCase(customerId: string, dto: CreatePortalSupportCaseDto) {
    return this.prisma.$transaction(async (tx) => {
      const category = dto.categoryId
        ? await tx.supportCategory.findUnique({ where: { id: dto.categoryId } })
        : await tx.supportCategory.findUnique({ where: { name: DEFAULT_CATEGORY } });

      if (!category || !category.isActive) {
        throw new BadRequestException('Selected support category is not available');
      }

      if (dto.saleId) {
        const sale = await tx.sale.findUnique({ where: { id: dto.saleId }, select: { id: true, customerId: true } });
        if (!sale || sale.customerId !== customerId) {
          throw new BadRequestException('Linked booking does not belong to your account');
        }
      }

      const reference = await this.references.next('SUP', tx);
      const created = await tx.supportCase.create({
        data: {
          reference,
          customerId,
          saleId: dto.saleId ?? null,
          categoryId: category.id,
          priority: dto.priority ?? CasePriority.MEDIUM,
          subject: dto.subject,
          description: dto.description,
          channel: 'portal',
          status: CaseStatus.OPEN,
          assignedTo: null,
          createdBy: null,
        },
      });

      // Audit trail
      await tx.auditLog.create({
        data: {
          userId: null,
          action: 'CUSTOMER_PORTAL_CASE_OPENED',
          entityType: 'support_cases',
          entityId: created.id,
          before: null,
          after: JSON.stringify({
            reference: created.reference,
            subject: created.subject,
            priority: created.priority,
            customerId,
          }),
          createdAt: auditTime(),
        },
      });

      // Emit domain event -> triggers in-app staff notification + confirmation email & telegram to customer
      await recordEvent(tx, {
        type: EVENT.SUPPORT_CASE_CREATED,
        aggregateType: 'support_cases',
        aggregateId: created.id,
        actorId: null,
        dedupeKey: `support_case.created:${created.id}`,
        payload: {
          caseId: created.id,
          caseNumber: created.reference,
          customerId: created.customerId,
          subject: created.subject,
          priority: created.priority,
          createdBy: null,
          assignedTo: null,
        },
      });

      return {
        id: created.id,
        caseNumber: created.reference,
        subject: created.subject,
        status: created.status,
        priority: created.priority,
        createdAt: created.createdAt,
      };
    });
  }

  /** Customer posts a reply to an ongoing support case. */
  async addCaseReply(customerId: string, caseId: string, dto: CreatePortalCaseReplyDto) {
    return this.prisma.$transaction(async (tx) => {
      const caseRow = await tx.supportCase.findFirst({
        where: { id: caseId, customerId },
      });
      if (!caseRow) throw new NotFoundException('Support case not found');
      if (caseRow.status === CaseStatus.CLOSED) {
        throw new BadRequestException('Cannot reply to a closed support case');
      }

      // Customer messages are always public responses (isInternal: false)
      const comment = await tx.caseComment.create({
        data: {
          caseId,
          body: dto.body,
          isInternal: false,
          createdBy: null,
        },
      });

      // Audit trail
      await tx.auditLog.create({
        data: {
          userId: null,
          action: 'CUSTOMER_PORTAL_REPLY',
          entityType: 'support_cases',
          entityId: caseId,
          before: null,
          after: JSON.stringify({ commentId: comment.id, customerId }),
          createdAt: auditTime(),
        },
      });

      // Emit domain event -> notifies assigned agent / support staff of customer reply
      await recordEvent(tx, {
        type: EVENT.SUPPORT_CASE_RESPONSE_ADDED,
        aggregateType: 'support_cases',
        aggregateId: caseId,
        actorId: null,
        dedupeKey: `support_case.response:${comment.id}`,
        payload: {
          caseId: caseRow.id,
          caseNumber: caseRow.reference,
          customerId: caseRow.customerId,
          subject: caseRow.subject,
          priority: caseRow.priority,
          createdBy: caseRow.createdBy,
          assignedTo: caseRow.assignedTo,
          commentId: comment.id,
          response: comment.body,
          authorId: null,
          isCustomerReply: true,
        },
      });

      return {
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
      };
    });
  }
}
