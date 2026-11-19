import 'reflect-metadata';
import { ReferenceService } from './reference.service';

describe('ReferenceService (unit)', () => {
  const rowsFor = (ref: string) => jest.fn().mockResolvedValue([{ ref }]);

  it('returns the reference produced by the database function', async () => {
    const prisma: any = { $queryRaw: rowsFor('INQ-2026-00001') };
    expect(await new ReferenceService(prisma).next('INQ')).toBe('INQ-2026-00001');
  });

  it('passes the prefix as a bound parameter, never concatenated into SQL', async () => {
    const prisma: any = { $queryRaw: rowsFor('SAL-2026-00007') };
    await new ReferenceService(prisma).next('SAL');
    const [strings, ...values] = prisma.$queryRaw.mock.calls[0];
    expect(values).toEqual(['SAL']);
    expect(strings.join('?')).toBe('SELECT next_reference(?) AS ref');
  });

  it('uses the caller’s transaction client when given, so a rollback returns the number', async () => {
    const prisma: any = { $queryRaw: jest.fn() };
    const tx: any = { $queryRaw: rowsFor('SUP-2026-00003') };
    expect(await new ReferenceService(prisma).next('SUP', tx)).toBe('SUP-2026-00003');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
