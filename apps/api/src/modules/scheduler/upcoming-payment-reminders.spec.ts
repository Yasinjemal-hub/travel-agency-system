import { Test, TestingModule } from '@nestjs/testing';
import { UpcomingPaymentRemindersService } from './upcoming-payment-reminders.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EVENT } from '../events/event-types';
import { Decimal } from '@prisma/client/runtime/library';

// Mock ledgerBalance to return controlled outstanding and pending balances
jest.mock('../payments/sale-balance', () => ({
  ledgerBalance: jest.fn(),
}));

const { ledgerBalance } = jest.requireMock('../payments/sale-balance');

describe('UpcomingPaymentRemindersService', () => {
  let service: UpcomingPaymentRemindersService;
  let mockPrisma: any;

  beforeEach(async () => {
    mockPrisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async (callback) => callback(mockPrisma)),
      sale: {
        findUnique: jest.fn(),
      },
      domainEvent: {
        count: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UpcomingPaymentRemindersService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<UpcomingPaymentRemindersService>(UpcomingPaymentRemindersService);
    jest.clearAllMocks();
  });

  it('skips processing outside of business working hours (e.g. at night 23:00 EAT)', async () => {
    const nightTimeUtc = new Date('2026-11-24T20:00:00Z'); // 23:00 EAT
    const result = await service.runDue(nightTimeUtc);

    expect(result.outsideWindow).toBe(true);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('evaluates upcoming candidate sales during business working hours', async () => {
    const daytimeUtc = new Date('2026-11-24T08:00:00Z'); // 11:00 EAT

    // Return 1 candidate sale due in 2 days
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'sale-1' }]);

    mockPrisma.sale.findUnique.mockResolvedValueOnce({
      id: 'sale-1',
      reference: 'SALE-001',
      customerId: 'cust-1',
      salesAgentId: 'agent-1',
      ticketStatus: 'TICKETED',
      amountDue: new Decimal('15000.00'),
      currency: 'ETB',
      paymentDueDate: new Date('2026-11-26T00:00:00Z'),
      customer: { id: 'cust-1', email: 'cust@example.com', fullName: 'John Doe' },
    });

    // Confirmed outstanding balance: 15000, pending: 0
    ledgerBalance.mockResolvedValueOnce({
      confirmed: new Decimal('0'),
      refunded: new Decimal('0'),
      pending: new Decimal('0'),
      effectivePaid: new Decimal('0'),
      outstanding: new Decimal('15000.00'),
    });

    // No existing reminder event
    mockPrisma.domainEvent.count.mockResolvedValueOnce(0);

    const result = await service.runDue(daytimeUtc);

    expect(result.outsideWindow).toBe(false);
    expect(result.checked).toBe(1);
    expect(result.scheduled).toBe(1);

    expect(mockPrisma.domainEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            type: EVENT.PAYMENT_REMINDER_UPCOMING,
            aggregateId: 'sale-1',
            dedupeKey: 'payment.reminder_upcoming:sale-1:2026-11-26',
          }),
        ]),
      }),
    );
  });

  it('skips sales that are already fully paid', async () => {
    const daytimeUtc = new Date('2026-11-24T08:00:00Z');

    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'sale-settled' }]);
    mockPrisma.sale.findUnique.mockResolvedValueOnce({
      id: 'sale-settled',
      ticketStatus: 'TICKETED',
      paymentDueDate: new Date('2026-11-25T00:00:00Z'),
    });

    ledgerBalance.mockResolvedValueOnce({
      confirmed: new Decimal('10000.00'),
      refunded: new Decimal('0'),
      pending: new Decimal('0'),
      effectivePaid: new Decimal('10000.00'),
      outstanding: new Decimal('0.00'), // settled
    });

    const result = await service.runDue(daytimeUtc);

    expect(result.scheduled).toBe(0);
    expect(result.skipped).toBe(1);
    expect(mockPrisma.domainEvent.createMany).not.toHaveBeenCalled();
  });

  it('waits if customer payment is currently pending finance confirmation', async () => {
    const daytimeUtc = new Date('2026-11-24T08:00:00Z');

    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'sale-pending' }]);
    mockPrisma.sale.findUnique.mockResolvedValueOnce({
      id: 'sale-pending',
      ticketStatus: 'TICKETED',
      paymentDueDate: new Date('2026-11-25T00:00:00Z'),
    });

    ledgerBalance.mockResolvedValueOnce({
      confirmed: new Decimal('0.00'),
      refunded: new Decimal('0'),
      pending: new Decimal('5000.00'), // pending approval
      effectivePaid: new Decimal('0.00'),
      outstanding: new Decimal('5000.00'),
    });

    const result = await service.runDue(daytimeUtc);

    expect(result.waiting).toBe(1);
    expect(result.scheduled).toBe(0);
    expect(mockPrisma.domainEvent.createMany).not.toHaveBeenCalled();
  });

  it('prevents duplicate upcoming reminders using deduplication key', async () => {
    const daytimeUtc = new Date('2026-11-24T08:00:00Z');

    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'sale-dup' }]);
    mockPrisma.sale.findUnique.mockResolvedValueOnce({
      id: 'sale-dup',
      reference: 'SALE-DUP',
      ticketStatus: 'TICKETED',
      paymentDueDate: new Date('2026-11-26T00:00:00Z'),
    });

    ledgerBalance.mockResolvedValueOnce({
      confirmed: new Decimal('0'),
      refunded: new Decimal('0'),
      pending: new Decimal('0'),
      effectivePaid: new Decimal('0'),
      outstanding: new Decimal('8000.00'),
    });

    // Event ALREADY exists
    mockPrisma.domainEvent.count.mockResolvedValueOnce(1);

    const result = await service.runDue(daytimeUtc);

    expect(result.scheduled).toBe(0);
    expect(result.skipped).toBe(1);
    expect(mockPrisma.domainEvent.createMany).not.toHaveBeenCalled();
  });
});
