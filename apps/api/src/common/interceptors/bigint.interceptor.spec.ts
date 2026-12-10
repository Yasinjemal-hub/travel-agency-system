import { Prisma } from '@prisma/client';
import { lastValueFrom, of } from 'rxjs';
import { BigIntInterceptor } from './bigint.interceptor';

const run = (body: unknown) =>
  lastValueFrom(new BigIntInterceptor().intercept({} as any, { handle: () => of(body) }));

describe('BigIntInterceptor', () => {
  it('turns BigInt values into strings, also when nested', async () => {
    const out = await run({ chatId: 123n, list: [{ id: 9007199254740993n }] });
    expect(out).toEqual({ chatId: '123', list: [{ id: '9007199254740993' }] });
  });

  it('keeps Prisma Decimal money values serializing as their amount, not their internals', async () => {
    const out = await run({ serviceFee: new Prisma.Decimal('1500.50'), items: [{ amount: new Prisma.Decimal(0) }] });
    expect(JSON.parse(JSON.stringify(out))).toEqual({ serviceFee: '1500.5', items: [{ amount: '0' }] });
  });

  it('keeps Dates serializing as ISO strings', async () => {
    const at = new Date('2026-12-05T10:00:00.000Z');
    expect(JSON.parse(JSON.stringify(await run({ at })))).toEqual({ at: '2026-12-05T10:00:00.000Z' });
  });
});
