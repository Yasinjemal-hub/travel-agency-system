import { testCrypto } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { CustomerFilterDto } from './dto/customer.dto';
import { CustomersService } from './customers.service';

async function check(input: Record<string, unknown>) {
  const dto = plainToInstance(CustomerFilterDto, input);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return { dto, errors: errors.map((e) => e.property) };
}

describe('CustomerFilterDto (search query validation)', () => {
  it('applies defaults: page 1, pageSize 25', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.pageSize).toBe(25);
  });

  it('coerces numeric query strings', async () => {
    const { dto, errors } = await check({ page: '3', pageSize: '50' });
    expect(errors).toEqual([]);
    expect([dto.page, dto.pageSize]).toEqual([3, 50]);
  });

  it.each([
    ['page=0', { page: '0' }, 'page'],
    ['page=-2', { page: '-2' }, 'page'],
    ['page=abc', { page: 'abc' }, 'page'],
    ['page=1.5', { page: '1.5' }, 'page'],
    ['pageSize=0', { pageSize: '0' }, 'pageSize'],
    ['pageSize=101', { pageSize: '101' }, 'pageSize'],
    ['pageSize=x', { pageSize: 'x' }, 'pageSize'],
    ['sort not allowlisted', { sort: 'passwordHash:asc' }, 'sort'],
    ['sort injection', { sort: 'fullName; DROP TABLE customers' }, 'sort'],
    ['sort bad direction', { sort: 'fullName:sideways' }, 'sort'],
    ['hasTelegram junk', { hasTelegram: 'maybe' }, 'hasTelegram'],
    ['hasUpcomingTravel junk', { hasUpcomingTravel: '1' }, 'hasUpcomingTravel'],
    ['createdFrom junk', { createdFrom: 'yesterday' }, 'createdFrom'],
    ['createdTo junk', { createdTo: '31/12/2026' }, 'createdTo'],
    ['q too long', { q: 'x'.repeat(101) }, 'q'],
  ])('rejects %s', async (_n, input, prop) => {
    expect((await check(input)).errors).toContain(prop);
  });

  it.each(['createdAt', 'createdAt:desc', 'updatedAt:asc', 'fullName:asc', 'email', 'phone:desc'])(
    'accepts sort=%s',
    async (sort) => {
      expect((await check({ sort })).errors).toEqual([]);
    },
  );

  it('trims q', async () => {
    expect((await check({ q: '  abebe  ' })).dto.q).toBe('abebe');
  });
});

describe('CustomersService.findAll (query building)', () => {
  const make = () => {
    const prisma: any = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total: 0 }]),
      customer: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return { prisma, service: new CustomersService(prisma, testCrypto()) };
  };
  /** The Prisma.Sql handed to the first $queryRaw call (the id page). */
  const sqlOf = (p: any) => p.$queryRaw.mock.calls[0][0];

  it('defaults to createdAt desc, 25 per page, with id tiebreaker', async () => {
    const { prisma, service } = make();
    await service.findAll({} as any);
    const q = sqlOf(prisma);
    expect(q.sql).toContain('ORDER BY c.created_at DESC, c.id DESC');
    expect(q.values).toEqual([25, 0]);
    expect(q.sql).not.toContain('WHERE');
  });

  it('applies sort from the allowlist', async () => {
    const { prisma, service } = make();
    await service.findAll({ sort: 'fullName:asc' } as any);
    expect(sqlOf(prisma).sql).toContain('ORDER BY c.full_name ASC, c.id ASC');
  });

  it('rejects non-allowlisted sort even if DTO validation was bypassed', async () => {
    const { service } = make();
    await expect(service.findAll({ sort: 'phone;--' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an inverted date range and absurd page numbers', async () => {
    const { service } = make();
    await expect(
      service.findAll({ createdFrom: '2026-02-01', createdTo: '2026-01-01' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.findAll({ page: 10_000_000, pageSize: 25 } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('treats a date-only createdTo as inclusive of that day', async () => {
    const { prisma, service } = make();
    await service.findAll({ createdFrom: '2026-01-01', createdTo: '2026-01-31' } as any);
    const q = sqlOf(prisma);
    expect(q.sql).toContain('c.created_at >=');
    expect(q.sql).toContain('c.created_at <');
    expect(q.values).toContainEqual(new Date('2026-01-01'));
    expect(q.values).toContainEqual(new Date('2026-02-01'));
  });

  it('searches name/phone/email/passport/telegram and normalizes local phone formats', async () => {
    const { prisma, service } = make();
    await service.findAll({ q: '0911 22' } as any);
    const q = sqlOf(prisma);
    for (const col of ['full_name', 'phone', 'email']) expect(q.sql).toContain(`${col} ILIKE`);
    expect(q.sql).not.toContain('passport_no'); // the plaintext column no longer exists
    expect(q.sql).toContain('telegram_chats WHERE username ILIKE');
    expect(q.values).toContain('%0911 22%');
    expect(q.values).toContain('%91122%');
  });

  it('passes user input only as bound parameters and escapes LIKE wildcards', async () => {
    const { prisma, service } = make();
    await service.findAll({ q: "50%_' OR 1=1 --" } as any);
    const q = sqlOf(prisma);
    expect(q.sql).not.toContain('OR 1=1');
    expect(q.values).toContain("%50\\%\\_' OR 1=1 --%");
  });

  it('hydrates rows in the id order returned by SQL', async () => {
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValueOnce([{ id: 'b' }, { id: 'a' }]).mockResolvedValueOnce([{ total: 2 }]),
      customer: { findMany: jest.fn().mockResolvedValue([{ id: 'a', telegramChats: [] }, { id: 'b', telegramChats: [] }]) },
      inquiry: { groupBy: jest.fn().mockResolvedValue([{ customerId: 'a', _count: { _all: 3 } }]) },
      sale: { groupBy: jest.fn().mockResolvedValue([{ customerId: 'b', _count: { _all: 2 } }]) },
      supportCase: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const res = await new CustomersService(prisma, testCrypto()).findAll({} as any);
    expect(res.data.map((c: any) => c.id)).toEqual(['b', 'a']);
    expect(res.data.map((c: any) => c._count)).toEqual([{ inquiries: 0, sales: 2, supportCases: 0 }, { inquiries: 3, sales: 0, supportCases: 0 }]);
    expect(res.total).toBe(2);
  });
});
