import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TicketStatus, UserRole } from '@prisma/client';
import { SalesService } from './sales.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { PassengersService } from '../passengers/passengers.service';

describe('SalesService', () => {
  let service: SalesService;
  let prisma: any;

  const adminActor = { id: 'admin-1', role: UserRole.ADMIN, ipAddress: '127.0.0.1' };
  const agentActor = { id: 'agent-1', role: UserRole.SALES_AGENT, ipAddress: '127.0.0.1' };

  beforeEach(async () => {
    prisma = {
      sale: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
    };

    const mod = await Test.createTestingModule({
      providers: [
        SalesService,
        { provide: PrismaService, useValue: prisma },
        { provide: ReferenceService, useValue: { next: jest.fn().mockResolvedValue('SAL-2026-0001') } },
        { provide: PassengersService, useValue: {} },
      ],
    }).compile();

    service = mod.get(SalesService);
  });

  describe('findOne', () => {
    it('throws NotFoundException when sale does not exist', async () => {
      prisma.sale.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing-id', adminActor)).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when SALES_AGENT accesses another agent sale', async () => {
      prisma.sale.findUnique.mockResolvedValue({
        id: 'sale-1',
        salesAgentId: 'other-agent',
        ticketStatus: TicketStatus.RESERVED,
      });
      await expect(service.findOne('sale-1', agentActor)).rejects.toThrow(NotFoundException);
    });
  });
});
