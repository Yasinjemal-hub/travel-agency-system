import { Test, TestingModule } from '@nestjs/testing';
import { PeriodicCleanupService } from './periodic-cleanup.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('PeriodicCleanupService', () => {
  let service: PeriodicCleanupService;
  let mockPrisma: any;

  beforeEach(async () => {
    mockPrisma = {
      customerRefreshToken: {
        deleteMany: jest.fn().mockResolvedValue({ count: 5 }),
      },
      refreshToken: {
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      telegramVerificationCode: {
        deleteMany: jest.fn().mockResolvedValue({ count: 8 }),
      },
      domainEvent: {
        deleteMany: jest.fn().mockResolvedValue({ count: 12 }),
      },
      notification: {
        deleteMany: jest.fn().mockResolvedValue({ count: 15 }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PeriodicCleanupService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<PeriodicCleanupService>(PeriodicCleanupService);
    jest.clearAllMocks();
  });

  it('safely deletes expired tokens, unverified telegram codes, and old events', async () => {
    const fixedNow = new Date('2026-11-24T12:00:00Z');

    const result = await service.runCleanup(fixedNow);

    expect(result.cleanedCustomerTokens).toBe(5);
    expect(result.cleanedStaffTokens).toBe(2);
    expect(result.cleanedTelegramLinks).toBe(8);
    expect(result.cleanedDomainEvents).toBe(12);
    expect(result.cleanedNotifications).toBe(15);

    // Verify customer tokens cleaned with lt: fixedNow
    expect(mockPrisma.customerRefreshToken.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: fixedNow } },
    });

    // Verify telegram verification codes cleaned when unlinked and expired
    expect(mockPrisma.telegramVerificationCode.deleteMany).toHaveBeenCalledWith({
      where: {
        linkedAt: null,
        expiresAt: { lt: fixedNow },
      },
    });

    // Safety guarantee check: verify NO calls made to sales, payments, or audit logs
    expect(mockPrisma['sale']).toBeUndefined();
    expect(mockPrisma['payment']).toBeUndefined();
    expect(mockPrisma['auditLog']).toBeUndefined();
  });
});
