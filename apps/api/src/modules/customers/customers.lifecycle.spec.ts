import { testCrypto } from '../../common/crypto/testing/test-crypto';
import 'reflect-metadata';
import { CustomersService } from './customers.service';

describe('CustomersService.findAll isActive filter (CUS-06)', () => {
  const run = async (isActive?: string) => {
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]),
      customer: { findMany: jest.fn() },
    };
    await new CustomersService(prisma, testCrypto()).findAll({ isActive } as any);
    return prisma.$queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
  };

  it('filters to active or deactivated customers with a bound parameter', async () => {
    const active = await run('true');
    expect(active.sql).toContain('c.is_active =');
    expect(active.values).toContain(true);
    expect((await run('false')).values).toContain(false);
  });

  it('applies no status filter by default', async () => {
    expect((await run()).sql).not.toContain('is_active');
  });
});
