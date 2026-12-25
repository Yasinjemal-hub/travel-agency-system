import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InquiryStatus, TripType, UserRole } from '@prisma/client';
import { InquiriesService, validateTrip } from './inquiries.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { SalesService } from '../sales/sales.service';

describe('InquiriesService', () => {
  let service: InquiriesService;
  let prisma: any;

  const adminActor = { id: 'admin-1', role: UserRole.ADMIN, ipAddress: '127.0.0.1' };
  const agentActor = { id: 'agent-1', role: UserRole.SALES_AGENT, ipAddress: '127.0.0.1' };

  beforeEach(async () => {
    prisma = {
      inquiry: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
      inquiryNote: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const mod = await Test.createTestingModule({
      providers: [
        InquiriesService,
        { provide: PrismaService, useValue: prisma },
        { provide: ReferenceService, useValue: { next: jest.fn().mockResolvedValue('INQ-2026-0001') } },
        { provide: SalesService, useValue: { createFromInquiry: jest.fn() } },
      ],
    }).compile();

    service = mod.get(InquiriesService);
  });

  describe('validateTrip', () => {
    it('throws BadRequestException when origin and destination are the same', () => {
      expect(() =>
        validateTrip({
          tripType: TripType.ONE_WAY,
          origin: 'ADD',
          destination: 'ADD',
          travelDate: '2026-12-20',
          returnDate: null,
          adults: 1,
          children: 0,
          infants: 0,
        }),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException when RETURN trip is missing returnDate', () => {
      expect(() =>
        validateTrip({
          tripType: TripType.RETURN,
          origin: 'ADD',
          destination: 'DXB',
          travelDate: '2026-12-20',
          returnDate: null,
          adults: 1,
          children: 0,
          infants: 0,
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when inquiry does not exist', async () => {
      prisma.inquiry.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing-id', adminActor)).rejects.toThrow(NotFoundException);
    });

    it('returns inquiry when found', async () => {
      prisma.inquiry.findUnique.mockResolvedValue({
        id: 'inq-1',
        assignedAgentId: 'other-agent',
        status: InquiryStatus.NEW,
        createdAt: new Date(),
        customer: { id: 'cust-1', fullName: 'John Doe', telegramChats: [] },
        options: [],
      });
      const res = await service.findOne('inq-1', agentActor);
      expect(res).toMatchObject({ id: 'inq-1', status: InquiryStatus.NEW });
    });
  });
});
