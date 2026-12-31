import { Test } from '@nestjs/testing';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { CustomersService } from './customers.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { testCrypto } from '../../common/crypto/testing/test-crypto';

describe('CustomersService (CUS-01, CUS-02, CUS-06)', () => {
  let service: CustomersService;
  let prisma: any;

  const audit = { userId: 'user-1', ipAddress: '127.0.0.1' };
  const existing = { id: 'cust-1', fullName: 'Abebe Bikila', phone: '+251911223344' };

  beforeEach(async () => {
    prisma = {
      customer: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      sale: { count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) },
      telegramChat: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
      telegramContact: { deleteMany: jest.fn() },
      telegramRequest: { deleteMany: jest.fn() },
      inquiry: { deleteMany: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      supportCase: { deleteMany: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      notification: { deleteMany: jest.fn() },
      incomingMessage: { deleteMany: jest.fn(), updateMany: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      domainEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma.$transaction = jest.fn((cb: any) => cb(prisma));

    const mod = await Test.createTestingModule({
      providers: [CustomersService, { provide: PrismaService, useValue: prisma }, { provide: PassportCryptoService, useValue: testCrypto() }],
    }).compile();
    service = mod.get(CustomersService);
  });

  describe('create', () => {
    it('creates inside a transaction and writes an audit entry', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      prisma.customer.create.mockResolvedValue({ ...existing, telegramChats: [] });

      const res = await service.create({ fullName: 'Abebe Bikila', phone: '0911223344' }, audit);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.customer.findUnique).toHaveBeenCalledWith({ where: { phone: '+251911223344' } });
      expect(prisma.customer.create.mock.calls[0][0].data).toMatchObject({
        phone: '+251911223344',
        createdBy: 'user-1',
      });
      expect(prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({
        action: 'CREATE',
        entityType: 'customers',
        entityId: 'cust-1',
        userId: 'user-1',
        ipAddress: '127.0.0.1',
        before: null,
      });
      expect(res.id).toBe('cust-1');
    });

    it('records a customer.created event in the same transaction (for the notification pipeline), without contact data', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      prisma.customer.create.mockResolvedValue({ ...existing, telegramChats: [] });

      await service.create({ fullName: 'Abebe Bikila', phone: '0911223344' }, audit);

      const [{ data }] = prisma.domainEvent.createMany.mock.calls[0];
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({ type: 'customer.created', aggregateType: 'customers', aggregateId: 'cust-1', actorId: 'user-1', dedupeKey: 'customer.created:cust-1' });
      expect(data[0].payload).toEqual({ customerId: 'cust-1', createdBy: 'user-1' }); // ids only: no name, phone or e-mail
      expect(JSON.stringify(data[0].payload)).not.toMatch(/Abebe|\+251/);
    });

    it('a duplicate phone records no event (the transaction fails before anything is written)', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing });
      await expect(service.create({ fullName: 'X Y', phone: '0911223344' }, audit)).rejects.toBeDefined();
      expect(prisma.domainEvent.createMany).not.toHaveBeenCalled();
    });

    it('serializes BigInt chatId to string', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      prisma.customer.create.mockResolvedValue({
        ...existing,
        telegramChats: [{ chatId: BigInt('9007199254740993'), username: 'a', status: 'active' }],
      });
      const res: any = await service.create({ fullName: 'X', phone: '+251911223344' }, audit);
      expect(res.telegramChats[0].chatId).toBe('9007199254740993');
      expect(() => JSON.stringify(res)).not.toThrow();
    });

    it('409 DUPLICATE_PHONE with the existing customer, and no insert/audit', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);

      const err: any = await service
        .create({ fullName: 'Other', phone: '+251 911 22 33 44' }, audit)
        .catch((e) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({
        code: 'DUPLICATE_PHONE',
        fields: { existingCustomerId: 'cust-1', existingCustomer: existing },
      });
      expect(prisma.customer.create).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('maps a unique-index race (P2002) to the same 409', async () => {
      prisma.customer.findUnique
        .mockResolvedValueOnce(null) // in-transaction check passes
        .mockResolvedValueOnce(existing); // lookup after the race
      prisma.customer.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: 'x',
          meta: { target: ['phone'] },
        }),
      );

      const err: any = await service
        .create({ fullName: 'X', phone: '+251911223344' }, audit)
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().fields.existingCustomerId).toBe('cust-1');
    });

    it('rethrows unrelated database errors', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      prisma.customer.create.mockRejectedValue(new Error('db down'));
      await expect(service.create({ fullName: 'X', phone: '+251911223344' }, audit)).rejects.toThrow('db down');
    });
  });

  describe('findAll', () => {
    it('paginates, filters and returns total', async () => {
      prisma.$queryRaw = jest.fn().mockResolvedValueOnce([{ id: 'a' }]).mockResolvedValueOnce([{ total: 51 }]);
      prisma.customer.findMany.mockResolvedValue([{ id: 'a', telegramChats: [], _count: { inquiries: 0, sales: 0, supportCases: 0 } }]);

      const res = await service.findAll({ page: 3, pageSize: 10, q: 'abe', hasTelegram: 'false' } as any);

      const q = prisma.$queryRaw.mock.calls[0][0];
      expect(q.values.slice(-2)).toEqual([10, 20]);
      expect(q.sql).toContain('NOT EXISTS');
      expect(res).toMatchObject({ total: 51, page: 3, pageSize: 10 });
      expect(res.data).toHaveLength(1);
    });
  });

  describe('update', () => {
    it('404 when the customer does not exist', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      await expect(service.update('nope', { fullName: 'X' }, audit)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.customer.update).not.toHaveBeenCalled();
    });

    it('409 with existing customer info when phone belongs to another customer', async () => {
      // cust-2 currently has a DIFFERENT phone; the one it is being changed to belongs to cust-1
      prisma.customer.findUnique.mockResolvedValue({ ...existing, id: 'cust-2', phone: '+251922334455' });
      prisma.customer.findFirst.mockResolvedValue(existing);

      const err: any = await service.update('cust-2', { phone: '0911223344' }, audit).catch((e) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({
        code: 'DUPLICATE_PHONE',
        fields: { existingCustomerId: 'cust-1' },
      });
      expect(prisma.customer.findFirst).toHaveBeenCalledWith({
        where: { phone: '+251911223344', NOT: { id: 'cust-2' } },
      });
      expect(prisma.customer.update).not.toHaveBeenCalled();
    });

    it('the 409 body carries only id, name and phone of the existing customer, never the rest of the record', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, id: 'cust-2', phone: '+251922334455' });
      prisma.customer.findFirst.mockResolvedValue({
        ...existing, passportNo: 'EP999', dateOfBirth: new Date('1980-01-01'), address: 'Secret St', notes: 'private', email: 'x@y.z',
      });
      const err: any = await service.update('cust-2', { phone: '0911223344' }, audit).catch((e) => e);
      const body = JSON.stringify(err.getResponse());
      for (const secret of ['EP999', '1980', 'Secret St', 'private', 'x@y.z']) expect(body).not.toContain(secret);
      expect(err.getResponse().fields.existingCustomer).toEqual({ id: 'cust-1', fullName: 'Abebe Bikila', phone: '+251911223344' });
    });

    it('create: the duplicate 409 is equally minimal', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, passportNo: 'EP999', notes: 'private' });
      const err: any = await service.create({ fullName: 'X', phone: '0911223344' } as any, audit).catch((e) => e);
      expect(JSON.stringify(err.getResponse())).not.toMatch(/EP999|private/);
    });

    it('returns the same shape as create/status: customer plus its Telegram chat summary', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, isActive: true, telegramChats: [{ chatId: BigInt(5), username: 'u', status: 'active', linkedAt: null }] });
      prisma.customer.update.mockResolvedValue({ ...existing, fullName: 'New', telegramChats: [{ chatId: BigInt(5), username: 'u', status: 'active', linkedAt: null }] });
      const res: any = await service.update('cust-1', { fullName: 'New' }, audit);
      expect(res.telegramChats).toEqual([{ chatId: '5', username: 'u', status: 'active', linkedAt: null }]); // BigInt serialised
      expect(prisma.customer.update.mock.calls[0][0].include).toEqual({ telegramChats: expect.anything() });
    });

    it('writes only the fields that changed', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, email: 'a@b.c', isActive: true, telegramChats: [] });
      prisma.customer.update.mockResolvedValue({ ...existing, fullName: 'New', email: 'a@b.c', telegramChats: [] });
      await service.update('cust-1', { fullName: 'New', email: 'a@b.c' }, audit);
      expect(prisma.customer.update.mock.calls[0][0].data).toEqual({ fullName: 'New' });
    });

    it('can clear an optional field with null', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, email: 'a@b.c', telegramChats: [] });
      prisma.customer.update.mockResolvedValue({ ...existing, email: null, telegramChats: [] });
      await service.update('cust-1', { email: null } as any, audit);
      expect(prisma.customer.update.mock.calls[0][0].data).toEqual({ email: null });
    });

    it('nothing changed: no database write and no audit entry', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, email: 'a@b.c', isActive: true, dateOfBirth: new Date('1990-05-15'), telegramChats: [] });
      const res = await service.update(
        'cust-1',
        { fullName: existing.fullName, phone: existing.phone, email: 'a@b.c', dateOfBirth: '1990-05-15', isActive: true } as any,
        audit,
      );
      expect(res).toMatchObject({ id: 'cust-1' });
      expect(prisma.customer.update).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('audit snapshots hold the customer columns only, never the joined Telegram chats', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, telegramChats: [{ chatId: BigInt(5), username: 'u' }] });
      prisma.customer.update.mockResolvedValue({ ...existing, fullName: 'New', telegramChats: [{ chatId: BigInt(5), username: 'u' }] });
      await service.update('cust-1', { fullName: 'New' }, audit);
      const a = prisma.auditLog.create.mock.calls[0][0].data;
      expect(JSON.parse(a.before)).not.toHaveProperty('telegramChats');
      expect(JSON.parse(a.after)).not.toHaveProperty('telegramChats');
    });

    it('updates and audits before/after', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);
      prisma.customer.update.mockResolvedValue({ ...existing, fullName: 'New Name' });

      await service.update('cust-1', { fullName: 'New Name' }, audit);

      const a = prisma.auditLog.create.mock.calls[0][0].data;
      expect(a.action).toBe('UPDATE');
      expect(JSON.parse(a.before).fullName).toBe('Abebe Bikila');
      expect(JSON.parse(a.after).fullName).toBe('New Name');
    });
  });

  describe('remove (CUS-06: permanent delete)', () => {
    it('404 for unknown customer', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      await expect(service.remove('nope', UserRole.ADMIN, audit)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses anyone but an administrator, before touching the database', async () => {
      for (const role of [UserRole.MANAGER, UserRole.SALES_AGENT, UserRole.SUPPORT_AGENT, UserRole.FINANCE_OFFICER]) {
        await expect(service.remove('cust-1', role, audit)).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.customer.delete).not.toHaveBeenCalled();
    });

    it('409 CUSTOMER_HAS_SALES when sales exist: nothing is deleted or deactivated, no audit entry', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);
      prisma.sale.count.mockResolvedValue(2);

      const err: any = await service.remove('cust-1', UserRole.ADMIN, audit).catch((e) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().code).toBe('CUSTOMER_HAS_SALES');
      expect(prisma.customer.delete).not.toHaveBeenCalled();
      expect(prisma.customer.update).not.toHaveBeenCalled();
      expect(prisma.telegramChat.deleteMany).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('maps a foreign-key violation (sale created concurrently) to the same 409', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);
      prisma.sale.count.mockResolvedValue(0);
      prisma.customer.delete.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }),
      );
      await expect(service.remove('cust-1', UserRole.ADMIN, audit)).rejects.toBeInstanceOf(ConflictException);
    });

    it('hard-deletes related rows + customer atomically for ADMIN without sales, and audits it', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);
      prisma.customer.delete.mockResolvedValue(existing);
      prisma.telegramChat.findMany.mockResolvedValue([{ chatId: 555n }]);

      const res = await service.remove('cust-1', UserRole.ADMIN, audit);

      expect(res).toEqual({ message: 'Customer deleted', id: 'cust-1' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.telegramChat.deleteMany).toHaveBeenCalled();
      expect(prisma.telegramContact.deleteMany).toHaveBeenCalledWith({ where: { chatId: { in: [555n] } } });
      expect(prisma.telegramRequest.deleteMany).toHaveBeenCalledWith({ where: { chatId: { in: [555n] } } });
      expect(prisma.incomingMessage.deleteMany).toHaveBeenCalledWith({ where: { customerId: 'cust-1' } });
      expect(prisma.customer.delete).toHaveBeenCalledWith({ where: { id: 'cust-1' } });
      expect(prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'DELETE', after: null });
    });

    it('failed audit write aborts the operation (error propagates out of the transaction)', async () => {
      prisma.customer.findUnique.mockResolvedValue(existing);
      prisma.auditLog.create.mockRejectedValue(new Error('audit failed'));
      await expect(service.remove('cust-1', UserRole.ADMIN, audit)).rejects.toThrow('audit failed');
    });
  });

  describe('deactivation and reactivation (CUS-06) are audited as their own actions', () => {
    it.each([
      [false, true, 'DEACTIVATE'],
      [true, false, 'REACTIVATE'],
    ])('isActive %s (was %s) → %s', async (next, was, action) => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, isActive: was });
      prisma.customer.update.mockResolvedValue({ ...existing, isActive: next });
      await service.update('cust-1', { isActive: next } as any, audit);
      expect(prisma.customer.update.mock.calls[0][0].data).toEqual({ isActive: next });
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe(action);
    });

    it('an ordinary edit stays UPDATE, even when isActive is resent unchanged', async () => {
      prisma.customer.findUnique.mockResolvedValue({ ...existing, isActive: true });
      prisma.customer.update.mockResolvedValue({ ...existing, fullName: 'New' });
      await service.update('cust-1', { fullName: 'New', isActive: true } as any, audit);
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('UPDATE');
    });
  });
});
