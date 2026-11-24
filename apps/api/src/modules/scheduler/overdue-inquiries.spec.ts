import { Test, TestingModule } from '@nestjs/testing';
import { OverdueInquiriesService } from './overdue-inquiries.service';
import { PrismaService } from '../../prisma/prisma.service';
import { InquiryStatus } from '@prisma/client';
import { EVENT } from '../events/event-types';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('OverdueInquiriesService', () => {
  let service: OverdueInquiriesService;
  let mockPrisma: any;

  beforeEach(async () => {
    mockPrisma = {
      $transaction: jest.fn(async (cb) => cb(mockPrisma)),
      inquiry: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      domainEvent: {
        count: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: {
        create: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OverdueInquiriesService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<OverdueInquiriesService>(OverdueInquiriesService);
    jest.clearAllMocks();
  });

  describe('detectAndAnnounceOverdue', () => {
    it('detects inquiries awaiting response past SLA deadline and announces them', async () => {
      const now = new Date('2026-11-24T12:00:00Z');

      mockPrisma.inquiry.findMany.mockResolvedValueOnce([
        {
          id: 'inq-overdue-1',
          reference: 'INQ-1001',
          customerId: 'cust-1',
          origin: 'Addis Ababa',
          destination: 'Dubai',
          assignedTo: 'agent-1',
          createdBy: 'agent-1',
          createdAt: new Date('2026-11-22T10:00:00Z'), // 50 hours ago
          nextFollowUpAt: null,
          status: InquiryStatus.NEW,
        },
      ]);

      mockPrisma.domainEvent.count.mockResolvedValueOnce(0);

      const result = await service.detectAndAnnounceOverdue(now);

      expect(result.checked).toBe(1);
      expect(result.announced).toBe(1);
      expect(mockPrisma.domainEvent.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({
              type: EVENT.INQUIRY_OVERDUE,
              aggregateId: 'inq-overdue-1',
              dedupeKey: 'inquiry.overdue:inq-overdue-1:2026-11-24',
            }),
          ]),
        }),
      );
    });

    it('prevents duplicate announcements on the same calendar day', async () => {
      const now = new Date('2026-11-24T12:00:00Z');

      mockPrisma.inquiry.findMany.mockResolvedValueOnce([
        {
          id: 'inq-dup-1',
          reference: 'INQ-1002',
          customerId: 'cust-1',
          origin: 'Addis Ababa',
          destination: 'London',
          assignedTo: 'agent-1',
          createdBy: 'agent-1',
          createdAt: new Date('2026-11-22T10:00:00Z'),
          nextFollowUpAt: null,
          status: InquiryStatus.NEW,
        },
      ]);

      // Event already recorded today
      mockPrisma.domainEvent.count.mockResolvedValueOnce(1);

      const result = await service.detectAndAnnounceOverdue(now);

      expect(result.checked).toBe(1);
      expect(result.announced).toBe(0);
      expect(mockPrisma.domainEvent.createMany).not.toHaveBeenCalled();
    });
  });

  describe('reschedule', () => {
    it('reschedules follow-up to future date, writes audit trail, and records domain event', async () => {
      const futureDate = new Date(Date.now() + 86_400_000); // +1 day

      mockPrisma.inquiry.findUnique.mockResolvedValueOnce({
        id: 'inq-1',
        reference: 'INQ-1001',
        status: InquiryStatus.IN_PROGRESS,
        nextFollowUpAt: new Date(Date.now() - 3600_000), // past
      });

      mockPrisma.inquiry.update.mockResolvedValueOnce({
        id: 'inq-1',
        reference: 'INQ-1001',
        status: InquiryStatus.IN_PROGRESS,
        nextFollowUpAt: futureDate,
      });

      const updated = await service.reschedule(
        'inq-1',
        futureDate,
        'Customer requested callback tomorrow afternoon',
        { id: 'user-sales-1', role: 'SALES_AGENT' },
      );

      expect(updated.nextFollowUpAt).toEqual(futureDate);
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'FOLLOW_UP_RESCHEDULED',
            entityId: 'inq-1',
            userId: 'user-sales-1',
          }),
        }),
      );
      expect(mockPrisma.domainEvent.createMany).toHaveBeenCalled();
    });

    it('rejects rescheduling if target date is in the past', async () => {
      const pastDate = new Date(Date.now() - 86_400_000);
      await expect(service.reschedule('inq-1', pastDate)).rejects.toThrow(BadRequestException);
    });

    it('rejects rescheduling on closed or converted inquiries', async () => {
      const futureDate = new Date(Date.now() + 86_400_000);
      mockPrisma.inquiry.findUnique.mockResolvedValueOnce({
        id: 'inq-closed',
        status: InquiryStatus.CONVERTED_TO_SALE,
      });

      await expect(service.reschedule('inq-closed', futureDate)).rejects.toThrow(BadRequestException);
    });
  });

  describe('cancelFollowUp', () => {
    it('clears nextFollowUpAt when inquiry is converted or closed', async () => {
      mockPrisma.inquiry.findUnique.mockResolvedValueOnce({
        id: 'inq-1',
        nextFollowUpAt: new Date(),
      });
      mockPrisma.inquiry.update.mockResolvedValueOnce({
        id: 'inq-1',
        nextFollowUpAt: null,
      });

      await service.cancelFollowUp('inq-1', 'Inquiry converted to sale');

      expect(mockPrisma.inquiry.update).toHaveBeenCalledWith({
        where: { id: 'inq-1' },
        data: { nextFollowUpAt: null },
      });
    });
  });
});
