import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { SupportCaseStatus, UserRole } from '@prisma/client';
import { SupportCasesService } from './support-cases.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';

describe('SupportCasesService', () => {
  let service: SupportCasesService;
  let prisma: any;

  const adminActor = { id: 'admin-1', role: UserRole.ADMIN, ipAddress: '127.0.0.1' };
  const supportActor = { id: 'sup-1', role: UserRole.SUPPORT_AGENT, ipAddress: '127.0.0.1' };

  beforeEach(async () => {
    prisma = {
      supportCase: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
    };

    const mod = await Test.createTestingModule({
      providers: [
        SupportCasesService,
        { provide: PrismaService, useValue: prisma },
        { provide: ReferenceService, useValue: { next: jest.fn().mockResolvedValue('SUP-2026-0001') } },
      ],
    }).compile();

    service = mod.get(SupportCasesService);
  });

  describe('findOne', () => {
    it('throws NotFoundException when support case does not exist', async () => {
      prisma.supportCase.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing-id', adminActor)).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when SUPPORT_AGENT accesses case assigned to another agent', async () => {
      prisma.supportCase.findUnique.mockResolvedValue({
        id: 'case-1',
        assignedToId: 'other-agent',
        escalatedToId: null,
        status: SupportCaseStatus.OPEN,
      });
      await expect(service.findOne('case-1', supportActor)).rejects.toThrow(NotFoundException);
    });
  });
});
