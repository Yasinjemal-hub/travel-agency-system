import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma, TicketStatus, UserRole } from '@prisma/client';
import { PaymentsService } from './payments.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';

describe('PaymentsService', () => {
  let service: PaymentsService;
  let prisma: any;
  let references: { next: jest.Mock };

  const adminActor = { id: 'admin-1', role: UserRole.ADMIN, ipAddress: '127.0.0.1' };
  const agentActor = { id: 'agent-1', role: UserRole.SALES_AGENT, ipAddress: '127.0.0.1' };

  const baseSale = {
    id: 'sale-1',
    reference: 'SAL-2026-0001',
    customerId: 'cust-1',
    salesAgentId: 'agent-1',
    ticketStatus: TicketStatus.RESERVED,
    amountDue: new Prisma.Decimal('1000.00'),
    currency: 'ETB',
    version: 1,
  };

  beforeEach(async () => {
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn((cb: any) => cb(prisma)),
      sale: {
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue(baseSale),
        update: jest.fn(),
      },
      payment: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: new Prisma.Decimal('0.00') } }),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
      domainEvent: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    references = {
      next: jest.fn().mockResolvedValue('PAY-2026-0001'),
    };

    const mod = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ReferenceService, useValue: references },
      ],
    }).compile();

    service = mod.get(PaymentsService);
  });

  describe('findOne', () => {
    it('throws NotFoundException when payment does not exist', async () => {
      prisma.payment.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing-id', adminActor)).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when SALES_AGENT accesses another agent sale payment', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'pay-1',
        sale: { id: 'sale-1', salesAgentId: 'other-agent' },
      });
      await expect(service.findOne('pay-1', agentActor)).rejects.toThrow(NotFoundException);
    });

    it('returns payment when authorized', async () => {
      const payment = {
        id: 'pay-1',
        paymentReference: 'PAY-2026-0001',
        amount: new Prisma.Decimal('500.00'),
        currency: 'ETB',
        status: PaymentStatus.CONFIRMED,
        sale: { id: 'sale-1', salesAgentId: 'agent-1' },
      };
      prisma.payment.findUnique.mockResolvedValue(payment);

      const res = await service.findOne('pay-1', agentActor);
      expect(res).toMatchObject({ id: 'pay-1', paymentReference: 'PAY-2026-0001' });
    });
  });

  describe('record', () => {
    it('throws NotFoundException when sale does not exist', async () => {
      prisma.$queryRaw.mockResolvedValue([]);
      await expect(
        service.record(
          'missing-sale',
          {
            amount: 500,
            method: 'CASH',
            paidAt: new Date().toISOString(),
          } as any,
          adminActor,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when sale is cancelled', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'sale-1' }]);
      prisma.sale.findUnique.mockResolvedValue({ ...baseSale, ticketStatus: TicketStatus.CANCELLED });
      await expect(
        service.record(
          'sale-1',
          {
            amount: 500,
            method: 'CASH',
            paidAt: new Date().toISOString(),
          } as any,
          adminActor,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('throws BadRequestException when amount is zero or negative', async () => {
      prisma.$queryRaw.mockResolvedValue([baseSale]);
      await expect(
        service.record(
          'sale-1',
          {
            amount: -100,
            method: 'CASH',
            paidAt: new Date().toISOString(),
          } as any,
          adminActor,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
