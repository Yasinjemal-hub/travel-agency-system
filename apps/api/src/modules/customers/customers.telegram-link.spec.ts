import { testCrypto } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { hashToken } from '../telegram-chats/telegram-chat-rules';
import { CustomersService } from './customers.service';

/**
 * Link codes. Regressions covered:
 * - codes used to be stored with chat_id = 0 (unique), so the second code for anyone failed;
 * - generating a code / unlinking used to be audited by the generic interceptor as a customer
 *   CREATE / DELETE, so customer history showed "Profile created" / "Customer deleted";
 * - the code was written to the audit log through the deep link.
 */
describe('CustomersService Telegram link codes', () => {
  const audit = { userId: 'user-1', ipAddress: '127.0.0.1' };

  const setup = (deleted = 1) => {
    const tx: any = {
      telegramChat: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ count: deleted }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = { $transaction: jest.fn((cb: any) => cb(tx)) };
    const service = new CustomersService(prisma, testCrypto());
    jest.spyOn(service, 'findOne').mockImplementation(async (id: string) => ({ id }) as any);
    return { prisma, tx, service };
  };

  it('stores a pending code with no chat id and a 7-day expiry', async () => {
    const { tx, service } = setup();
    const before = Date.now();
    const res = await service.generateTelegramLinkCode('cust-1', audit);
    const data = tx.telegramChat.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ chatId: null, status: 'pending', customerId: 'cust-1', linkCode: hashToken(res.linkCode) }); // only the hash is stored
    expect(res.deepLink).toContain(`start=${res.linkCode}`);
    const days = (data.linkCodeExpiresAt.getTime() - before) / 864e5;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
  });

  it('codes are 128-bit random hex and every request gets a different one', async () => {
    const { service } = setup();
    const a = await service.generateTelegramLinkCode('cust-1', audit);
    const b = await service.generateTelegramLinkCode('cust-2', audit);
    expect(a.linkCode).toMatch(/^[0-9a-f]{32}$/);
    expect(a.linkCode).not.toBe(b.linkCode);
  });

  it('issuing a new code revokes the customer’s earlier unused codes (one live code each)', async () => {
    const { tx, service } = setup();
    await service.generateTelegramLinkCode('cust-1', audit);
    expect(tx.telegramChat.deleteMany).toHaveBeenCalledWith({ where: { customerId: 'cust-1', status: 'pending', chatId: null } });
    expect(tx.telegramChat.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(tx.telegramChat.create.mock.invocationCallOrder[0]);
  });

  it('is audited as LINK_CODE_ISSUED (not CREATE), by the acting user, and the code is never written to the log', async () => {
    const { tx, service } = setup();
    const res = await service.generateTelegramLinkCode('cust-1', audit);
    const row = tx.auditLog.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ action: 'LINK_CODE_ISSUED', entityType: 'customers', entityId: 'cust-1', userId: 'user-1' });
    expect(JSON.stringify(row)).not.toContain(res.linkCode);
  });

  it('unlink is audited as TELEGRAM_UNLINKED (not DELETE) and reports how many chats were removed', async () => {
    const { tx, service } = setup(2);
    expect(await service.unlinkTelegram('cust-1', audit)).toEqual({ message: 'Telegram unlinked successfully', removed: 2 });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'TELEGRAM_UNLINKED', entityId: 'cust-1' });
  });

  it('unlinking a customer with nothing linked writes no audit entry', async () => {
    const { tx, service } = setup(0);
    expect(await service.unlinkTelegram('cust-1', audit)).toMatchObject({ removed: 0 });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
