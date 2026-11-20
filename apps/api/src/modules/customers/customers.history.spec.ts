import { testCrypto } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { UserRole } from '@prisma/client';
import { CustomersService, changedFields } from './customers.service';
import { HistoryQueryDto } from './dto/customer.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const d = (iso: string) => new Date(iso);

function setup() {
  const prisma: any = {
    inquiry: { findMany: jest.fn().mockResolvedValue([{ id: 'i1', reference: 'INQ-1', createdAt: d('2026-03-01') }]) },
    sale: { findMany: jest.fn().mockResolvedValue([{ id: 's1', reference: 'SAL-1', createdAt: d('2026-04-01') }]) },
    supportCase: { findMany: jest.fn().mockResolvedValue([]) },
    notification: {
      findMany: jest.fn().mockResolvedValue([{ id: 'n1', type: 'THANK_YOU', status: 'SENT', body: 'Thanks', sentAt: null, createdAt: d('2026-05-01') }]),
    },
    incomingMessage: { findMany: jest.fn().mockResolvedValue([{ id: 'm1', text: 'Hello', receivedAt: d('2026-06-01') }]) },
    auditLog: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'a1',
          action: 'UPDATE',
          before: JSON.stringify({ fullName: 'Old', phone: '+251911000000', updatedAt: 'x' }),
          after: JSON.stringify({ fullName: 'New', phone: '+251911000000', updatedAt: 'y' }),
          createdAt: d('2026-07-01'),
          user: { name: 'Admin User' },
        },
      ]),
    },
    saleSegment: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new CustomersService(prisma, testCrypto());
  jest.spyOn(service, 'findOne').mockResolvedValue({
    id: ID,
    createdAt: d('2026-01-01'),
    telegramChats: [{ id: 'c1', username: 'abebe', linkedAt: d('2026-02-01') }],
  } as any);
  return { prisma, service };
}

const q = (over: Partial<HistoryQueryDto> = {}) => Object.assign(new HistoryQueryDto(), over);

describe('changedFields', () => {
  it('lists changed fields only, ignoring timestamps and never returning values', () => {
    expect(changedFields('{"a":1,"b":2,"updatedAt":1}', '{"a":1,"b":3,"c":4,"updatedAt":2}')).toEqual(['b', 'c']);
  });
  it('handles create (no before), delete (no after) and bad JSON', () => {
    expect(changedFields(null, '{"a":1}')).toEqual(['a']);
    expect(changedFields('{"a":1}', null)).toEqual(['a']);
    expect(changedFields('not json', '{}')).toEqual([]);
  });
});

describe('CustomersService.getTimeline', () => {
  it('only queries records of the selected customer', async () => {
    const { prisma, service } = setup();
    await service.getTimeline(ID, q(), UserRole.ADMIN);
    for (const model of ['inquiry', 'sale', 'supportCase', 'notification', 'incomingMessage']) {
      expect(prisma[model].findMany.mock.calls[0][0].where.customerId).toBe(ID);
    }
    const auditWhere = prisma.auditLog.findMany.mock.calls[0][0].where;
    expect(auditWhere).toMatchObject({ entityType: 'customers', entityId: ID });
  });

  it('is sorted newest first and includes profile milestones', async () => {
    const { service } = setup();
    const { items } = await service.getTimeline(ID, q(), UserRole.ADMIN);
    const times = items.map((i) => i.timestamp.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(items.map((i) => i.type)).toEqual([
      'AUDIT', 'TELEGRAM_INCOMING', 'NOTIFICATION', 'SALE', 'INQUIRY', 'TELEGRAM_LINKED', 'CUSTOMER_CREATED',
    ]);
  });

  it.each([UserRole.ADMIN, UserRole.MANAGER])('%s sees a sanitized audit summary', async (role) => {
    const { prisma, service } = setup();
    const { items } = await service.getTimeline(ID, q(), role);
    const audit = items.find((i) => i.type === 'AUDIT')!;
    expect(prisma.auditLog.findMany).toHaveBeenCalled();
    expect(audit.data).toEqual({ id: 'a1', action: 'UPDATE', actorName: 'Admin User', changedFields: ['fullName'] });
    expect(JSON.stringify(items)).not.toContain('Old'); // before/after values never leave the server
    expect(JSON.stringify(items)).not.toContain('ipAddress');
  });

  it.each([UserRole.SALES_AGENT, UserRole.SUPPORT_AGENT, UserRole.FINANCE_OFFICER, undefined])(
    '%s gets no audit data and the audit table is not even queried',
    async (role) => {
      const { prisma, service } = setup();
      const { items } = await service.getTimeline(ID, q(), role as UserRole | undefined);
      expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
      expect(items.some((i) => i.type === 'AUDIT')).toBe(false);
    },
  );

  it('pages with a before cursor and reports nextBefore', async () => {
    const { prisma, service } = setup();
    const first = await service.getTimeline(ID, q({ limit: 3 }), UserRole.ADMIN);
    expect(first.items).toHaveLength(3);
    expect(first.nextBefore).toBe(first.items[2].timestamp.toISOString());

    await service.getTimeline(ID, q({ limit: 3, before: first.nextBefore! }), UserRole.ADMIN);
    const where = prisma.inquiry.findMany.mock.calls[1][0].where;
    expect(where.createdAt).toEqual({ lt: new Date(first.nextBefore!) });
  });

  it('returns nextBefore null when everything fit on one page', async () => {
    const { service } = setup();
    expect((await service.getTimeline(ID, q({ limit: 50 }), UserRole.ADMIN)).nextBefore).toBeNull();
  });
});

describe('CustomersService.getTelegramMessages', () => {
  it('merges inbound and outbound, scoped to the customer, newest first', async () => {
    const { prisma, service } = setup();
    const { items } = await service.getTelegramMessages(ID, q());
    expect(prisma.incomingMessage.findMany.mock.calls[0][0].where.customerId).toBe(ID);
    expect(prisma.notification.findMany.mock.calls[0][0].where).toMatchObject({ customerId: ID, chatId: { not: null } });
    expect(items.map((i) => [i.direction, i.text])).toEqual([
      ['INBOUND', 'Hello'],
      ['OUTBOUND', 'Thanks'],
    ]);
  });
});

describe('CustomersService.getTravelHistory', () => {
  it('queries only this customer’s segments: upcoming soonest first, past most recent first', async () => {
    const { prisma, service } = setup();
    await service.getTravelHistory(ID);
    const [up, past] = prisma.saleSegment.findMany.mock.calls.map((c: any[]) => c[0]);
    expect(up.where.sale).toEqual({ customerId: ID });
    expect(past.where.sale).toEqual({ customerId: ID });
    expect(up.where.departAt).toHaveProperty('gte');
    expect(up.orderBy).toEqual({ departAt: 'asc' });
    expect(past.where.departAt).toHaveProperty('lt');
    expect(past.orderBy).toEqual({ departAt: 'desc' });
  });
});
