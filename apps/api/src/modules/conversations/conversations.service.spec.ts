import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConversationStatus, ConversationTopic, MessageChannel, MessageSenderType, UserRole } from '@prisma/client';
import { ConversationsService } from './conversations.service';
import { ConversationEventsService } from './conversation-events.service';

describe('ConversationsService', () => {
  let service: ConversationsService;
  let mockPrisma: any;
  let mockReferences: any;
  let mockEvents: any;
  let mockNotifications: any;
  let mockTelegram: any;

  beforeEach(() => {
    mockPrisma = {
      customer: {
        findUnique: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
      },
      sale: {
        findUnique: jest.fn(),
      },
      inquiry: {
        findUnique: jest.fn(),
      },
      supportCase: {
        findUnique: jest.fn(),
      },
      conversation: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        aggregate: jest.fn(),
        update: jest.fn(),
      },
      message: {
        create: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
      },
      notification: {
        create: jest.fn(),
      },
      conversationAssignment: {
        create: jest.fn(),
      },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((cb) => {
        if (typeof cb === 'function') {
          return cb(mockPrisma);
        }
        return Promise.all(cb);
      }),
    };

    mockReferences = {
      next: jest.fn().mockResolvedValue('CONV-2026-00001'),
    };

    mockEvents = {
      publish: jest.fn(),
      streamForConversation: jest.fn(),
      streamForCustomer: jest.fn(),
      streamForStaff: jest.fn(),
    };

    mockNotifications = {
      publish: jest.fn().mockResolvedValue(undefined),
    };

    mockTelegram = {
      api: {
        sendMessage: jest.fn().mockResolvedValue({ message_id: 12345 }),
      },
    };

    service = new ConversationsService(
      mockPrisma,
      mockReferences,
      mockEvents,
      mockNotifications,
      mockTelegram,
    );
  });

  describe('createCustomerConversation', () => {
    it('creates a new conversation with initial message and increments unread count', async () => {
      mockPrisma.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        fullName: 'Abebe Bikila',
        isActive: true,
      });

      mockPrisma.conversation.create.mockResolvedValue({
        id: 'conv-1',
        reference: 'CONV-2026-00001',
        customerId: 'cust-1',
        topic: ConversationTopic.FLIGHT,
        subject: 'Flight inquiry',
        status: ConversationStatus.OPEN,
      });

      mockPrisma.message.create.mockResolvedValue({
        id: 'msg-1',
        conversationId: 'conv-1',
        senderType: MessageSenderType.CUSTOMER,
        body: 'Is there a seat available for tomorrow?',
      });

      const res = await service.createCustomerConversation('cust-1', {
        topic: ConversationTopic.FLIGHT,
        subject: 'Flight inquiry',
        message: 'Is there a seat available for tomorrow?',
      });

      expect(res.id).toBe('conv-1');
      expect(mockReferences.next).toHaveBeenCalledWith('CONV', expect.anything());
      expect(mockEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'message.created',
          conversationId: 'conv-1',
          customerId: 'cust-1',
        }),
      );
      expect(mockNotifications.publish).toHaveBeenCalled();
    });

    it('rejects creation if customer is inactive', async () => {
      mockPrisma.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        fullName: 'Inactive User',
        isActive: false,
      });

      await expect(
        service.createCustomerConversation('cust-1', {
          topic: ConversationTopic.GENERAL_INQUIRY,
          message: 'Hello',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents IDOR if linked sale does not belong to customer', async () => {
      mockPrisma.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        fullName: 'Abebe',
        isActive: true,
      });
      mockPrisma.sale.findUnique.mockResolvedValue({
        id: 'sale-999',
        customerId: 'other-cust',
      });

      await expect(
        service.createCustomerConversation('cust-1', {
          topic: ConversationTopic.BOOKING,
          message: 'Check my booking',
          saleId: 'sale-999',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('sendCustomerMessage', () => {
    it('returns existing message without duplicating if clientTempId matches', async () => {
      mockPrisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-1',
        customerId: 'cust-1',
        customer: { id: 'cust-1', fullName: 'Abebe' },
      });
      mockPrisma.message.findFirst.mockResolvedValue({
        id: 'existing-msg',
        body: 'Repeated text',
        clientTempId: 'temp-123',
      });

      const res = await service.sendCustomerMessage('cust-1', 'conv-1', {
        body: 'Repeated text',
        clientTempId: 'temp-123',
      });

      expect(res.id).toBe('existing-msg');
      expect(mockPrisma.message.create).not.toHaveBeenCalled();
    });

    it('reopens resolved conversation when customer sends a message', async () => {
      mockPrisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-1',
        customerId: 'cust-1',
        status: ConversationStatus.RESOLVED,
        customer: { id: 'cust-1', fullName: 'Abebe' },
      });
      mockPrisma.message.findFirst.mockResolvedValue(null);
      mockPrisma.message.create.mockResolvedValue({
        id: 'new-msg',
        conversationId: 'conv-1',
        body: 'I have another question',
      });

      await service.sendCustomerMessage('cust-1', 'conv-1', {
        body: 'I have another question',
      });

      expect(mockPrisma.conversation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'conv-1' },
          data: expect.objectContaining({
            status: ConversationStatus.OPEN,
          }),
        }),
      );
    });
  });

  describe('sendAgentReply', () => {
    it('queues the reply for Telegram (TG-03) if customer has linked chat', async () => {
      mockPrisma.conversation.findUnique.mockResolvedValue({
        id: 'conv-1',
        customerId: 'cust-1',
        status: ConversationStatus.OPEN,
        customer: {
          telegramChats: [{ chatId: BigInt(987654321), isVerified: true, isActive: true }],
        },
      });

      mockPrisma.message.findFirst.mockResolvedValue(null);
      mockPrisma.message.create.mockResolvedValue({
        id: 'agent-msg-1',
        conversationId: 'conv-1',
        body: 'Hello Abebe, we have confirmed your booking.',
        user: { id: 'agent-1', name: 'Agent Sara', role: 'SUPPORT_AGENT' },
      });

      const res = await service.sendAgentReply(
        { id: 'agent-1', role: UserRole.SUPPORT_AGENT },
        'conv-1',
        { body: 'Hello Abebe, we have confirmed your booking.' },
      );

      expect(res.id).toBe('agent-msg-1');
      expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.notification.create.mock.calls[0][0].data).toMatchObject({
        type: 'SUPPORT_RESPONSE',
        chatId: BigInt(987654321),
        body: 'Hello Abebe, we have confirmed your booking.',
        relatedType: 'messages',
        relatedId: 'agent-msg-1',
        idempotencyKey: 'conversation-message:agent-msg-1',
      });
      expect(mockTelegram.api.sendMessage).not.toHaveBeenCalled(); // the queue worker sends it, once
    });
  });

  describe('handleInboundTelegram', () => {
    it('routes incoming telegram text into existing open conversation', async () => {
      mockPrisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-open',
        customerId: 'cust-1',
        reference: 'CONV-2026-00001',
        status: ConversationStatus.OPEN,
      });

      mockPrisma.message.create.mockResolvedValue({
        id: 'tg-msg-1',
        channel: MessageChannel.TELEGRAM,
        body: 'Thanks for the quick response!',
      });

      const res = await service.handleInboundTelegram(
        'cust-1',
        'Thanks for the quick response!',
        1001,
      );

      expect(res.isNew).toBe(false);
      expect(mockPrisma.message.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            channel: MessageChannel.TELEGRAM,
            body: 'Thanks for the quick response!',
          }),
        }),
      );
      expect(mockEvents.publish).toHaveBeenCalled();
    });

    it('creates a new conversation if no open conversation exists', async () => {
      mockPrisma.conversation.findFirst.mockResolvedValue(null);
      mockPrisma.conversation.create.mockResolvedValue({
        id: 'conv-new',
        reference: 'CONV-2026-00002',
        customerId: 'cust-1',
        status: ConversationStatus.OPEN,
      });
      mockPrisma.message.create.mockResolvedValue({
        id: 'tg-msg-2',
        channel: MessageChannel.TELEGRAM,
        body: 'Hi, I need help with my ticket',
      });

      const res = await service.handleInboundTelegram(
        'cust-1',
        'Hi, I need help with my ticket',
        1002,
      );

      expect(res.isNew).toBe(true);
      expect(mockReferences.next).toHaveBeenCalledWith('CONV');
    });
  });

  describe('linkSupportCase', () => {
    it('links an existing support case to conversation', async () => {
      mockPrisma.conversation.findUnique.mockResolvedValue({ id: 'conv-1', customerId: 'cust-1' });
      mockPrisma.supportCase.findUnique.mockResolvedValue({ id: 'sup-1', reference: 'SUP-2026-00010', customerId: 'cust-1' });
      mockPrisma.conversation.update.mockResolvedValue({
        id: 'conv-1',
        supportCaseId: 'sup-1',
        supportCase: { id: 'sup-1', reference: 'SUP-2026-00010', status: 'OPEN' },
      });

      const res = await service.linkSupportCase(
        { id: 'agent-1', role: UserRole.SUPPORT_AGENT },
        'conv-1',
        'sup-1',
      );

      expect(res.supportCaseId).toBe('sup-1');
      expect(mockEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'conversation.updated',
          conversationId: 'conv-1',
        }),
      );
    });
  });
});
