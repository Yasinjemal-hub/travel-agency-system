import { FILE_FIELDS } from '../integrations/telegram/contact-buttons';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Conversation,
  ConversationStatus,
  ConversationTopic,
  Message,
  MessageChannel,
  MessageSenderType,
  NotificationType,
  Prisma,
  TelegramDeliveryStatus,
  UserNotificationType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TelegramProvider } from '../integrations/telegram/telegram.provider';
import { canAnswer, canSeeConversation, conversationScope, mayAssignConversation, readingCounts, type StaffActor } from './conversation-access';
import { ConversationEventsService } from './conversation-events.service';
import {
  AssignConversationDto,
  ConversationListQueryDto,
  CreateCustomerConversationDto,
  SendMessageDto,
  SendToCustomerDto,
} from './dto/conversation.dto';

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
    private readonly events: ConversationEventsService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly telegram?: TelegramProvider,
  ) {}

  // ───────────────────────── CUSTOMER PORTAL METHODS ─────────────────────────

  async createCustomerConversation(customerId: string, dto: CreateCustomerConversationDto) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, fullName: true, isActive: true },
    });
    if (!customer || !customer.isActive) {
      throw new ForbiddenException('Customer account is inactive or not found');
    }

    // Verify linked sale/inquiry belongs to customer if provided (anti-IDOR)
    if (dto.saleId) {
      const sale = await this.prisma.sale.findUnique({
        where: { id: dto.saleId },
        select: { customerId: true },
      });
      if (!sale || sale.customerId !== customerId) {
        throw new BadRequestException({ code: 'INVALID_SALE', message: 'Linked booking does not belong to you' });
      }
    }
    if (dto.inquiryId) {
      const inq = await this.prisma.inquiry.findUnique({
        where: { id: dto.inquiryId },
        select: { customerId: true },
      });
      if (!inq || inq.customerId !== customerId) {
        throw new BadRequestException({ code: 'INVALID_INQUIRY', message: 'Linked inquiry does not belong to you' });
      }
    }

    const conversation = await this.prisma.$transaction(async (tx) => {
      const reference = await this.references.next('CONV', tx);
      const conv = await tx.conversation.create({
        data: {
          reference,
          customerId,
          topic: dto.topic,
          subject: dto.subject?.trim() || `${dto.topic.replace(/_/g, ' ')}`,
          status: ConversationStatus.OPEN,
          saleId: dto.saleId ?? null,
          inquiryId: dto.inquiryId ?? null,
          customerUnreadCount: 0,
          agentUnreadCount: 1,
          lastMessageAt: new Date(),
          lastMessagePreview: dto.message.slice(0, 200).trim(),
        },
      });

      const message = await tx.message.create({
        data: {
          conversationId: conv.id,
          senderType: MessageSenderType.CUSTOMER,
          senderCustomerId: customerId,
          channel: MessageChannel.PORTAL,
          body: dto.message.trim(),
          clientTempId: dto.clientTempId ?? null,
        },
      });

      return { ...conv, initialMessage: message };
    });

    // Publish SSE events
    this.events.publish({
      type: 'message.created',
      conversationId: conversation.id,
      customerId,
      assignedTo: conversation.assignedTo,
      data: {
        conversationId: conversation.id,
        reference: conversation.reference,
        message: conversation.initialMessage,
      },
      timestamp: new Date().toISOString(),
    });

    // Notify staff
    if (this.notifications) {
      this.notifications.publish({
        type: UserNotificationType.NEW_CUSTOMER_MESSAGE,
        title: `New message from ${customer.fullName}`,
        message: dto.message.slice(0, 300),
        eventKey: `conversation.created:${conversation.id}`,
        roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPPORT_AGENT, UserRole.SALES_AGENT],
        customerId,
        relatedType: 'conversation',
        relatedId: conversation.id,
      }).catch((err) => this.log.warn(`Notification dispatch error: ${err.message}`));
    }

    return conversation;
  }

  async listCustomerConversations(customerId: string) {
    return this.prisma.conversation.findMany({
      where: { customerId },
      orderBy: { lastMessageAt: 'desc' },
      select: {
        id: true,
        reference: true,
        topic: true,
        status: true,
        subject: true,
        customerUnreadCount: true,
        lastMessageAt: true,
        lastMessagePreview: true,
        createdAt: true,
        sale: { select: { id: true, reference: true } },
        inquiry: { select: { id: true, reference: true } },
        supportCase: { select: { id: true, reference: true } },
      },
    });
  }

  /** Read-only ownership check (no read receipts, no message load): 404 unless the conversation is this customer's. */
  async assertCustomerOwnsConversation(customerId: string, conversationId: string): Promise<void> {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, customerId }, select: { id: true } });
    if (!conv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
  }

  async getCustomerConversation(customerId: string, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, customerId },
      include: {
        sale: { select: { id: true, reference: true, ticketStatus: true } },
        inquiry: { select: { id: true, reference: true, status: true } },
        supportCase: { select: { id: true, reference: true, status: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            senderType: true,
            channel: true,
            body: true,
            telegramDeliveryStatus: true,
            readAt: true,
            createdAt: true,
            clientTempId: true,
            user: { select: { id: true, name: true, role: true } },
          },
        },
      },
    });

    if (!conv) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    }

    // Reset customer unread count and mark agent messages read
    if (conv.customerUnreadCount > 0) {
      await this.prisma.$transaction([
        this.prisma.conversation.update({
          where: { id: conversationId },
          data: { customerUnreadCount: 0 },
        }),
        this.prisma.message.updateMany({
          where: {
            conversationId,
            senderType: { not: MessageSenderType.CUSTOMER },
            readAt: null,
          },
          data: { readAt: new Date() },
        }),
      ]);

      this.events.publish({
        type: 'message.read',
        conversationId,
        customerId,
        assignedTo: conv.assignedTo,
        data: { readBy: 'customer' },
        timestamp: new Date().toISOString(),
      });
    }

    return conv;
  }

  async sendCustomerMessage(
    customerId: string,
    conversationId: string,
    dto: SendMessageDto,
    channel: MessageChannel = MessageChannel.PORTAL,
  ) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, customerId },
      include: {
        customer: { select: { id: true, fullName: true } },
      },
    });
    if (!conv) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    }

    // Deduplication check
    if (dto.clientTempId) {
      const existing = await this.prisma.message.findFirst({
        where: { conversationId, clientTempId: dto.clientTempId },
      });
      if (existing) return existing;
    }

    const message = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId,
          senderType: MessageSenderType.CUSTOMER,
          senderCustomerId: customerId,
          channel,
          body: dto.body.trim(),
          clientTempId: dto.clientTempId ?? null,
        },
      });

      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          status: conv.status === ConversationStatus.RESOLVED || conv.status === ConversationStatus.CLOSED
            ? ConversationStatus.OPEN
            : conv.status,
          agentUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
          lastMessagePreview: dto.body.slice(0, 200).trim(),
        },
      });

      return msg;
    });

    this.events.publish({
      type: 'message.created',
      conversationId,
      customerId,
      assignedTo: conv.assignedTo,
      data: {
        conversationId,
        message,
        customerName: conv.customer.fullName,
      },
      timestamp: new Date().toISOString(),
    });

    if (this.notifications) {
      this.notifications.publish({
        type: UserNotificationType.NEW_CUSTOMER_MESSAGE,
        title: `Message on ${conv.reference}`,
        message: dto.body.slice(0, 300),
        eventKey: `message.created:${message.id}`,
        ...(await this.messageRecipients(conv.assignedTo)),
        customerId,
        relatedType: 'conversation',
        relatedId: conv.id,
      }).catch((err) => this.log.warn(`Notification error: ${err.message}`));
    }

    return message;
  }

  // ───────────────────────── STAFF / AGENT METHODS ─────────────────────────

  /** A chat outside the caller's scope does not exist as far as they are concerned (404), like a support case. */
  private assertVisible(actor: StaffActor, conv: { assignedTo: string | null } | null) {
    if (!conv || !canSeeConversation(actor, conv.assignedTo ?? null)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    }
  }

  async assertCanSee(actor: StaffActor, conversationId: string): Promise<void> {
    this.assertVisible(actor, await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { assignedTo: true } }));
  }

  /** Who hears about a customer's message: the owner of the chat; without an active owner, the people who can pick it up. */
  private async messageRecipients(assignedTo: string | null | undefined) {
    if (assignedTo) {
      const owner = await this.prisma.user.findUnique({ where: { id: assignedTo }, select: { isActive: true } });
      return owner?.isActive ? { userIds: [assignedTo] } : { roles: [UserRole.ADMIN, UserRole.MANAGER] };
    }
    return { roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPPORT_AGENT] };
  }

  async listAgentConversations(actor: StaffActor, query: ConversationListQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ConversationWhereInput = { AND: [conversationScope(actor)] };

    if (query.status) {
      where.status = query.status;
    }

    if (query.topic) {
      where.topic = query.topic;
    }

    if (query.assignedTo) {
      if (query.assignedTo === 'me') {
        where.assignedTo = actor.id;
      } else if (query.assignedTo === 'unassigned') {
        where.assignedTo = null;
      } else {
        where.assignedTo = query.assignedTo;
      }
    }

    if (query.customerId) {
      where.customerId = query.customerId;
    }

    if (query.search) {
      const s = query.search.trim();
      where.OR = [
        { reference: { contains: s, mode: 'insensitive' } },
        { subject: { contains: s, mode: 'insensitive' } },
        { lastMessagePreview: { contains: s, mode: 'insensitive' } },
        { customer: { fullName: { contains: s, mode: 'insensitive' } } },
        { customer: { phone: { contains: s, mode: 'insensitive' } } },
        { customer: { email: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.conversation.findMany({
        where,
        orderBy: { lastMessageAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          reference: true,
          topic: true,
          status: true,
          subject: true,
          assignedTo: true,
          agentUnreadCount: true,
          customerUnreadCount: true,
          lastMessageAt: true,
          lastMessagePreview: true,
          createdAt: true,
          customer: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              email: true,
              telegramChats: {
                where: { isVerified: true, isActive: true },
                select: { id: true, username: true, firstName: true },
                take: 1,
              },
            },
          },
          assignee: { select: { id: true, name: true, role: true } },
          sale: { select: { id: true, reference: true, ticketStatus: true } },
          inquiry: { select: { id: true, reference: true, status: true } },
          supportCase: { select: { id: true, reference: true, status: true } },
        },
      }),
      this.prisma.conversation.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getAgentConversation(actor: StaffActor, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        customer: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            nationality: true,
            registeredAt: true,
            telegramChats: {
              where: { isVerified: true, isActive: true },
              select: { id: true, username: true, firstName: true, lastName: true, linkedAt: true },
              take: 1,
            },
          },
        },
        assignee: { select: { id: true, name: true, role: true } },
        sale: {
          select: {
            id: true,
            reference: true,
            pnr: true,
            ticketStatus: true,
            amountDue: true,
            currency: true,
            saleDate: true,
            segments: {
              select: { airline: true, flightNo: true, origin: true, destination: true, departAt: true },
            },
          },
        },
        inquiry: { select: { id: true, reference: true, status: true, origin: true, destination: true, travelDate: true } },
        supportCase: { select: { id: true, reference: true, status: true, subject: true, priority: true } },
        assignments: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            senderType: true,
            channel: true,
            body: true,
            telegramMessageId: true,
            telegramDeliveryStatus: true,
            readAt: true,
            clientTempId: true,
            createdAt: true,
            user: { select: { id: true, name: true, role: true } },
            customer: { select: { id: true, fullName: true } },
            file: { select: FILE_FIELDS },
          },
        },
      },
    });

    if (!conv) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    }

    this.assertVisible(actor, conv);

    // Reset agent unread count and mark customer messages read
    if (conv.agentUnreadCount > 0 && readingCounts(actor, conv.assignedTo)) {
      await this.prisma.$transaction([
        this.prisma.conversation.update({
          where: { id: conversationId },
          data: { agentUnreadCount: 0 },
        }),
        this.prisma.message.updateMany({
          where: {
            conversationId,
            senderType: MessageSenderType.CUSTOMER,
            readAt: null,
          },
          data: { readAt: new Date() },
        }),
      ]);

      this.events.publish({
        type: 'message.read',
        conversationId,
        customerId: conv.customerId,
        assignedTo: conv.assignedTo,
        data: { readBy: 'agent', agentId: actor.id },
        timestamp: new Date().toISOString(),
      });
    }

    return conv;
  }

  async sendAgentReply(actor: StaffActor, conversationId: string, dto: SendMessageDto) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        customer: {
          include: {
            telegramChats: {
              where: { isVerified: true, isActive: true, status: 'active', chatId: { not: null } },
              take: 1,
            },
          },
        },
      },
    });

    if (!conv) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    }

    this.assertVisible(actor, conv);

    // Deduplication check
    if (dto.clientTempId) {
      const existing = await this.prisma.message.findFirst({
        where: { conversationId, clientTempId: dto.clientTempId },
        include: { user: { select: { id: true, name: true, role: true } } },
      });
      if (existing) return existing;
    }

    const linkedChat = conv.customer.telegramChats[0];
    const willSendTelegram = Boolean(linkedChat?.chatId);

    const message = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId,
          senderType: MessageSenderType.AGENT,
          senderUserId: actor.id,
          channel: MessageChannel.PORTAL,
          body: dto.body.trim(),
          clientTempId: dto.clientTempId ?? null,
          telegramDeliveryStatus: willSendTelegram
            ? TelegramDeliveryStatus.QUEUED
            : TelegramDeliveryStatus.NOT_APPLICABLE,
        },
        include: {
          user: { select: { id: true, name: true, role: true } },
        },
      });

      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          status: conv.status === ConversationStatus.OPEN ? ConversationStatus.PENDING : conv.status,
          customerUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
          lastMessagePreview: dto.body.slice(0, 200).trim(),
        },
      });

      // TG-03 / TG-08: the reply goes through the customer outbound queue like every other message (throttled, retried,
      // kept in the message history); the worker records the outcome on this message too.
      if (willSendTelegram) {
        await tx.notification.create({
          data: {
            type: NotificationType.SUPPORT_RESPONSE,
            customerId: conv.customerId,
            chatId: linkedChat.chatId,
            body: dto.body.trim().slice(0, 4096),
            relatedType: 'messages',
            relatedId: msg.id,
            idempotencyKey: `conversation-message:${msg.id}`,
            createdBy: actor.id,
          },
        });
        // SEC-05: every Telegram send is logged; the text stays in the chat
        await tx.auditLog.create({
          data: { userId: actor.id, action: 'TELEGRAM_SENT', entityType: 'conversations', entityId: conversationId, after: JSON.stringify({ messageId: msg.id, customerId: conv.customerId }) },
        });
      }

      return msg;
    });

    // Publish SSE events
    this.events.publish({
      type: 'message.created',
      conversationId,
      customerId: conv.customerId,
      assignedTo: conv.assignedTo,
      data: {
        conversationId,
        message,
      },
      timestamp: new Date().toISOString(),
    });

    return message;
  }

  /**
   * A message to one customer that does not start from an existing chat (table 3.8a). It continues the customer's open chat,
   * or opens one owned by the sender; either way the customer's answer arrives in that chat. From there it is an ordinary
   * reply: same queue, retries and history.
   */
  async sendToCustomer(actor: StaffActor, dto: SendToCustomerDto) {
    const conversationId = await this.prisma.$transaction(async (tx) => {
      // one at a time per customer: two first messages must not open two chats
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${dto.customerId}::uuid FOR UPDATE`;
      const customer = await tx.customer.findUnique({
        where: { id: dto.customerId },
        select: { isActive: true, telegramChats: { where: { isVerified: true, isActive: true, status: 'active', chatId: { not: null } }, take: 1, select: { id: true } } },
      });
      if (!customer) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found' });
      if (!customer.isActive) throw new BadRequestException({ code: 'CUSTOMER_INACTIVE', message: 'This customer is deactivated; reactivate the profile first' });
      if (!customer.telegramChats.length) {
        throw new BadRequestException({ code: 'NO_TELEGRAM_CHAT', message: 'The customer has no linked Telegram, or has blocked the bot. Contact them another way' });
      }

      const open = await tx.conversation.findFirst({
        where: { customerId: dto.customerId, status: { in: [ConversationStatus.OPEN, ConversationStatus.PENDING] } },
        orderBy: { lastMessageAt: 'desc' }, // the one an incoming message would join
        select: { id: true, assignedTo: true },
      });
      if (open) {
        if (!canSeeConversation(actor, open.assignedTo)) {
          throw new ConflictException({ code: 'CONVERSATION_OWNED', message: 'A colleague is already in contact with this customer; ask them or a manager' });
        }
        return open.id;
      }
      const created = await tx.conversation.create({
        data: { reference: await this.references.next('CONV', tx), customerId: dto.customerId, topic: ConversationTopic.GENERAL_INQUIRY, subject: 'Message from the agency', assignedTo: actor.id },
        select: { id: true },
      });
      return created.id;
    });
    return { conversationId, message: await this.sendAgentReply(actor, conversationId, { body: dto.message, clientTempId: dto.clientTempId }) };
  }

  async assignConversation(actor: StaffActor, conversationId: string, dto: AssignConversationDto) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });

    this.assertVisible(actor, conv);
    if (!mayAssignConversation(actor, dto.assignedTo)) {
      throw new ForbiddenException({ code: 'ASSIGN_FORBIDDEN', message: 'You can take a conversation yourself; ask a manager to give it to somebody else' });
    }

    let assigneeName: string | null = null;
    if (dto.assignedTo) {
      const user = await this.prisma.user.findUnique({
        where: { id: dto.assignedTo },
        select: { id: true, name: true, role: true, isActive: true },
      });
      if (!user || !user.isActive || !canAnswer(user.role)) {
        throw new BadRequestException({ code: 'INVALID_ASSIGNEE', message: 'Selected assignee is not valid or active' });
      }
      assigneeName = user.name;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const c = await tx.conversation.update({
        // only from the owner we checked: of two agents taking the same chat, one gets it
        where: { id: conversationId, assignedTo: conv.assignedTo },
        data: { assignedTo: dto.assignedTo },
        include: { assignee: { select: { id: true, name: true, role: true } } },
      });

      await tx.conversationAssignment.create({
        data: {
          conversationId,
          assignedBy: actor.id,
          assignedTo: dto.assignedTo,
          note: dto.note?.trim() ?? null,
        },
      });

      return c;
    }).catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new ConflictException({ code: 'CONVERSATION_CHANGED', message: 'Somebody else has just taken or moved this conversation; reload and try again' });
      }
      throw e;
    });

    if (dto.assignedTo && dto.assignedTo !== actor.id && this.notifications) {
      this.notifications.publish({
        type: UserNotificationType.CONVERSATION_ASSIGNED,
        title: `Conversation assigned to you: ${conv.reference}`,
        message: dto.note ? `Note: ${dto.note}` : `You have been assigned conversation ${conv.reference}.`,
        eventKey: `conversation.assigned:${conv.id}:${Date.now()}`,
        userIds: [dto.assignedTo],
        customerId: conv.customerId,
        relatedType: 'conversation',
        relatedId: conv.id,
      }).catch((err) => this.log.warn(`Notification error: ${err.message}`));
    }

    this.events.publish({
      type: 'conversation.updated',
      conversationId,
      customerId: conv.customerId,
      assignedTo: dto.assignedTo ?? null,
      previousAssignedTo: conv.assignedTo,
      data: { assignedTo: dto.assignedTo, assigneeName },
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  async changeStatus(actor: StaffActor, conversationId: string, status: ConversationStatus) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    this.assertVisible(actor, conv);

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status },
      include: {
        assignee: { select: { id: true, name: true, role: true } },
      },
    });

    this.events.publish({
      type: 'conversation.updated',
      conversationId,
      customerId: conv.customerId,
      assignedTo: conv.assignedTo,
      data: { status },
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  async linkSupportCase(actor: StaffActor, conversationId: string, supportCaseId: string) {
    const [conv, sc] = await Promise.all([
      this.prisma.conversation.findUnique({ where: { id: conversationId } }),
      this.prisma.supportCase.findUnique({ where: { id: supportCaseId }, select: { id: true, reference: true, customerId: true } }),
    ]);

    if (!conv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversation not found' });
    this.assertVisible(actor, conv);
    if (!sc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Support case not found' });
    if (sc.customerId !== conv.customerId) throw new BadRequestException({ code: 'CASE_CUSTOMER_MISMATCH', message: 'The support case belongs to a different customer' });

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { supportCaseId },
      include: { supportCase: { select: { id: true, reference: true, status: true } } },
    });

    this.events.publish({
      type: 'conversation.updated',
      conversationId,
      customerId: conv.customerId,
      assignedTo: conv.assignedTo,
      data: { supportCaseId, supportCaseReference: sc.reference },
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  async getInboxStats(actor: StaffActor) {
    const scope = conversationScope(actor);
    const [openCount, pendingCount, assignedToMe, unreadTotal] = await Promise.all([
      this.prisma.conversation.count({ where: { AND: [scope], status: ConversationStatus.OPEN } }),
      this.prisma.conversation.count({ where: { AND: [scope], status: ConversationStatus.PENDING } }),
      this.prisma.conversation.count({
        where: {
          assignedTo: actor.id,
          status: { in: [ConversationStatus.OPEN, ConversationStatus.PENDING] },
        },
      }),
      this.prisma.conversation.aggregate({
        where: scope,
        _sum: { agentUnreadCount: true },
      }),
    ]);

    return {
      openCount,
      pendingCount,
      assignedToMe,
      unreadTotal: unreadTotal._sum.agentUnreadCount ?? 0,
    };
  }

  // ───────────────────────── TELEGRAM INBOUND PIPELINE ─────────────────────────

  async handleInboundTelegram(customerId: string, text: string, telegramMessageId?: number | bigint, fileId?: string) {
    // Find active conversation for this customer
    let conv = await this.prisma.conversation.findFirst({
      where: {
        customerId,
        status: { in: [ConversationStatus.OPEN, ConversationStatus.PENDING] },
      },
      orderBy: { lastMessageAt: 'desc' },
    });

    let isNew = false;
    if (!conv) {
      isNew = true;
      const reference = await this.references.next('CONV');
      conv = await this.prisma.conversation.create({
        data: {
          reference,
          customerId,
          topic: ConversationTopic.GENERAL_INQUIRY,
          subject: 'Telegram Inquiry',
          status: ConversationStatus.OPEN,
          customerUnreadCount: 0,
          agentUnreadCount: 1,
          lastMessageAt: new Date(),
          lastMessagePreview: text.slice(0, 200).trim(),
        },
      });
    }

    const message = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId: conv!.id,
          senderType: MessageSenderType.CUSTOMER,
          senderCustomerId: customerId,
          channel: MessageChannel.TELEGRAM,
          body: text.slice(0, 4000).trim(),
          telegramMessageId: telegramMessageId ? BigInt(telegramMessageId) : null,
          telegramDeliveryStatus: TelegramDeliveryStatus.NOT_APPLICABLE,
        },
      });

      // Part of the live event too, so an open inbox shows the file at once.
      const file = fileId ? await tx.telegramFile.update({ where: { id: fileId }, data: { messageId: msg.id }, select: FILE_FIELDS }) : null;

      await tx.conversation.update({
        where: { id: conv!.id },
        data: {
          status: ConversationStatus.OPEN,
          agentUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
          lastMessagePreview: text.slice(0, 200).trim(),
        },
      });

      return file ? { ...msg, file } : msg;
    });

    // Emit real-time event to agent & customer streams
    this.events.publish({
      type: 'message.created',
      conversationId: conv.id,
      customerId,
      assignedTo: conv.assignedTo,
      data: {
        conversationId: conv.id,
        reference: conv.reference,
        message,
        isNewConversation: isNew,
      },
      timestamp: new Date().toISOString(),
    });

    // Notify staff
    if (this.notifications) {
      const cust = await this.prisma.customer.findUnique({
        where: { id: customerId },
        select: { fullName: true },
      });
      this.notifications.publish({
        type: UserNotificationType.NEW_CUSTOMER_MESSAGE,
        title: `Telegram message from ${cust?.fullName ?? 'Customer'}`,
        message: text.slice(0, 300),
        eventKey: `tg.message:${message.id}`,
        ...(await this.messageRecipients(conv.assignedTo)),
        customerId,
        relatedType: 'conversation',
        relatedId: conv.id,
      }).catch((err) => this.log.warn(`Notification error: ${err.message}`));
    }

    return { conversation: conv, message, isNew };
  }
}
