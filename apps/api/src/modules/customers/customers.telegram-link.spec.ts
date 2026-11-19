import 'reflect-metadata';
import { CustomersService } from './customers.service';

/**
 * Regression: link codes used to be stored with chat_id = 0. chat_id is unique, so the second
 * code requested for anyone failed. A pending code must have a NULL chat_id until /start.
 */
describe('CustomersService.generateTelegramLinkCode', () => {
  const setup = () => {
    const prisma: any = { telegramChat: { create: jest.fn().mockResolvedValue({}) } };
    const service = new CustomersService(prisma);
    jest.spyOn(service, 'findOne').mockImplementation(async (id: string) => ({ id }) as any);
    return { prisma, service };
  };

  it('stores a pending code with no chat id and a 7-day expiry', async () => {
    const { prisma, service } = setup();
    const before = Date.now();
    const res = await service.generateTelegramLinkCode('cust-1');
    const data = prisma.telegramChat.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ chatId: null, status: 'pending', customerId: 'cust-1', linkCode: res.linkCode });
    expect(res.deepLink).toContain(`start=${res.linkCode}`);
    const days = (data.linkCodeExpiresAt.getTime() - before) / 864e5;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
  });

  it('gives every request its own code', async () => {
    const { service } = setup();
    const a = await service.generateTelegramLinkCode('cust-1');
    const b = await service.generateTelegramLinkCode('cust-2');
    expect(a.linkCode).not.toBe(b.linkCode);
  });
});
