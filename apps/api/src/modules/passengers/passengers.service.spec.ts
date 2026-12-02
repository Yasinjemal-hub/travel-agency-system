import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PassengersService } from './passengers.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { testCrypto } from '../../common/crypto/testing/test-crypto';

describe('PassengersService', () => {
  let service: PassengersService;
  let prisma: any;

  const adminActor = { id: 'admin-1', role: UserRole.ADMIN, ipAddress: '127.0.0.1' };
  const agentActor = { id: 'agent-1', role: UserRole.SALES_AGENT, ipAddress: '127.0.0.1' };

  beforeEach(async () => {
    prisma = {
      passenger: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      sale: {
        findUnique: jest.fn(),
      },
    };

    const mod = await Test.createTestingModule({
      providers: [
        PassengersService,
        { provide: PrismaService, useValue: prisma },
        { provide: PassportCryptoService, useValue: testCrypto() },
      ],
    }).compile();

    service = mod.get(PassengersService);
  });

  describe('findOne', () => {
    it('throws NotFoundException when passenger does not exist', async () => {
      prisma.passenger.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing-id', adminActor)).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when SALES_AGENT accesses passenger of another agent sale', async () => {
      prisma.passenger.findUnique.mockResolvedValue({
        id: 'pax-1',
        sale: { id: 'sale-1', salesAgentId: 'other-agent' },
      });
      await expect(service.findOne('pax-1', agentActor)).rejects.toThrow(NotFoundException);
    });
  });
});
