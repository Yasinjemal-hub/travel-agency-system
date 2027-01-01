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

  describe('the new link goes to the person who wrote to the bot', () => {
    const contact = { id: 'contact-1', chatId: 555n, telegramUserId: 777n, firstName: 'Selam', lastName: null, username: 'selam' };
    const sending = (over: { contact?: any; linked?: any; send?: jest.Mock; enabled?: boolean; isActive?: boolean } = {}) => {
      const { prisma, tx } = setup();
      prisma.telegramContact = { findFirst: jest.fn().mockResolvedValue(over.contact === undefined ? contact : over.contact) };
      prisma.telegramChat = { findFirst: jest.fn().mockResolvedValue(over.linked ?? null) };
      prisma.auditLog = tx.auditLog;
      const send = over.send ?? jest.fn().mockResolvedValue({ providerMessageId: '1' });
      const service = new CustomersService(prisma, testCrypto(), { enabled: () => (over.enabled === false ? undefined : { send }) } as any);
      jest.spyOn(service, 'findOne').mockImplementation(async (id: string) => ({ id, phone: '+251911223344', isActive: over.isActive ?? true }) as any);
      return { service, prisma, tx, send };
    };

    it('is found by the number they shared, and is sent the link', async () => {
      const { service, prisma, tx, send } = sending();
      const res = await service.generateTelegramLinkCode('cust-1', audit);
      expect(prisma.telegramContact.findFirst.mock.calls[0][0].where).toEqual({ phone: '+251911223344' });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toMatchObject({ channel: 'TELEGRAM', address: '555', format: 'text', body: expect.stringContaining(res.deepLink) });
      expect(res.telegram).toEqual({ status: 'sent', name: 'Selam' });
      const rows = tx.auditLog.create.mock.calls.map((x: any) => x[0].data);
      expect(rows.map((r: any) => r.action)).toEqual(['LINK_CODE_ISSUED', 'LINK_CODE_SENT']);
      expect(rows[1]).toMatchObject({ userId: 'user-1', entityId: 'cust-1' });
      expect(JSON.stringify(rows)).not.toContain(res.linkCode);
    });

    it('is the contact the agent came from, when there is one', async () => {
      const { service, prisma } = sending();
      await service.generateTelegramLinkCode('cust-1', audit, 'contact-1');
      expect(prisma.telegramContact.findFirst.mock.calls[0][0].where).toEqual({ id: 'contact-1' });
    });

    it.each([
      ['nobody with this number wrote to the bot', { contact: null }, 'no_contact'],
      ['that chat belongs to a customer already', { linked: { id: 'x' } }, 'no_contact'],
      ['Telegram is switched off', { enabled: false }, 'unavailable'],
      ['the customer is inactive', { isActive: false }, 'unavailable'],
    ])('nothing is sent, and the link is still returned: %s', async (_n, over, status) => {
      const { service, send } = sending(over);
      const res = await service.generateTelegramLinkCode('cust-1', audit);
      expect(send).not.toHaveBeenCalled();
      expect([res.telegram.status, res.deepLink.includes(res.linkCode)]).toEqual([status, true]);
    });

    it('a person who blocked the bot: the agent is told and still has the link', async () => {
      const { service, tx } = sending({ send: jest.fn().mockRejectedValue(new Error('blocked')) });
      const res = await service.generateTelegramLinkCode('cust-1', audit);
      expect(res.telegram).toEqual({ status: 'failed', name: 'Selam' });
      expect(res.deepLink).toContain(res.linkCode);
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    });
  });
});
