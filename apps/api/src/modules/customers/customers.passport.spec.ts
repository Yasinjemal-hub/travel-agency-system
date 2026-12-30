import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CustomersService } from './customers.service';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/customer.dto';
import { maskPassport } from '../../common/crypto/passport-crypto.service';
import { CUSTOMER_PASSPORT_SCOPE, customerPassportColumns, testCrypto } from '../../common/crypto/testing/test-crypto';

/**
 * Customer passport numbers: encrypted at rest, masked in every API response, absent from audit snapshots, revealed only
 * to roles that sell and only with an audit entry. Pure unit tests (mocked database): the real-database checks are in
 * the workflow suite.
 */
const NUMBER = 'EP1234567';
const MASKED = maskPassport(NUMBER);
const ID = '11111111-1111-4111-8111-111111111111';
const audit = { userId: 'user-1', ipAddress: '10.0.0.1' };

function setup() {
  const crypto = testCrypto();
  const audits: any[] = [];
  const store = new Map<string, any>();
  const base = { fullName: 'Abebe Bikila', phone: '+251911223344', email: null, gender: null, nationality: null, address: null, notes: null, isActive: true, dateOfBirth: null, passportExpiry: null, createdBy: null, createdAt: new Date(), updatedAt: new Date(), telegramChats: [] };
  const prisma: any = {
    customer: {
      findUnique: jest.fn(async ({ where }: any) => (where.id ? store.get(where.id) ?? null : [...store.values()].find((c) => c.phone === where.phone) ?? null)),
      create: jest.fn(async ({ data }: any) => {
        const row = { ...base, ...data };
        store.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = { ...store.get(where.id), ...data };
        store.set(where.id, row);
        return row;
      }),
      findMany: jest.fn(async () => [...store.values()].map((r) => ({ ...r, _count: { inquiries: 0, sales: 0, supportCases: 0 } }))),
    },
    inquiry: { groupBy: jest.fn().mockResolvedValue([]) },
    sale: { groupBy: jest.fn().mockResolvedValue([]) },
    supportCase: { groupBy: jest.fn().mockResolvedValue([]) },
    auditLog: { create: jest.fn(async ({ data }: any) => void audits.push(data)) },
    domainEvent: { createMany: jest.fn(async () => ({ count: 1 })) },
    $queryRaw: jest.fn(),
  };
  prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
  const service = new CustomersService(prisma, crypto);
  const seed = (number: string | null = NUMBER, id = ID) => {
    const row = { ...base, ...(number ? customerPassportColumns(id, number, crypto) : { id, passportNoEnc: null, passportHash: null }) };
    store.set(id, row);
    return row;
  };
  return { service, prisma, audits, store, crypto, seed };
}

const rich = (row: any) => ({ ...row, inquiries: [], sales: [], supportCases: [], notifications: [] });
const everything = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

describe('customer passport: encrypted at rest', () => {
  it('create stores ciphertext + search hash, never the plaintext, and the response is masked', async () => {
    const { service, prisma, crypto } = setup();
    const res = await service.create({ fullName: 'Abebe Bikila', phone: '0911223344', passportNo: 'ep-123 4567' } as any, audit);

    const written = prisma.customer.create.mock.calls[0][0].data;
    expect(written).not.toHaveProperty('passportNo');
    expect(everything(written)).not.toContain(NUMBER);
    expect(written.passportNoEnc).toMatch(/^v1:k1:/);
    expect(crypto.decrypt(written.passportNoEnc, written.id)).toBe(NUMBER); // normalised, and bound to this row id
    expect(written.passportHash).toBe(crypto.index(NUMBER, CUSTOMER_PASSPORT_SCOPE));

    expect(res.passportNo).toBe(MASKED);
    expect(res.hasPassport).toBe(true);
    expect(everything(res)).not.toContain(NUMBER);
    expect(res).not.toHaveProperty('passportNoEnc');
    expect(res).not.toHaveProperty('passportHash');
  });

  it('a customer without a passport: nothing stored, nothing invented', async () => {
    const { service, prisma } = setup();
    const res = await service.create({ fullName: 'No Passport', phone: '0911223344' } as any, audit);
    const written = prisma.customer.create.mock.calls[0][0].data;
    expect(written.passportNoEnc).toBeUndefined();
    expect(res).toMatchObject({ passportNo: null, hasPassport: false });
  });

  it('the same number encrypts differently every time (no equality visible in the ciphertext)', async () => {
    const { crypto } = setup();
    const a = crypto.encrypt(NUMBER, ID);
    expect(a).not.toBe(crypto.encrypt(NUMBER, ID));
  });

  it('a ciphertext copied onto another customer cannot be read (bound to the row id)', async () => {
    const { service, seed, store } = setup();
    const a = seed(NUMBER, ID);
    const other = '22222222-2222-4222-8222-222222222222';
    store.set(other, rich({ ...a, id: other, phone: '+251922334455' })); // someone swapped the value in the database
    const res: any = await service.findOne(other);
    expect(res.passportNo).toBeNull(); // reported as absent: never garbage, never an error that leaks
  });

  it('an unreadable (tampered / wrong-key) value is reported as absent, not as an error', async () => {
    const { service, seed, store } = setup();
    const row = seed();
    store.set(ID, rich({ ...row, passportNoEnc: 'v1:k1:AAAA:BBBB:CCCC' }));
    expect((await service.findOne(ID) as any).passportNo).toBeNull();
  });
});

describe('customer passport: masked in every response', () => {
  it('GET one and list: masked, no ciphertext, no hash, nothing recoverable', async () => {
    const { service, prisma, seed } = setup();
    seed();
    prisma.customer.findUnique.mockImplementationOnce(async () => ({ ...(await (async () => seed())()), inquiries: [], sales: [], supportCases: [], notifications: [] }));
    const one: any = await service.findOne(ID);
    expect(one.passportNo).toBe(MASKED);
    for (const key of ['passportNoEnc', 'passportHash']) expect(one).not.toHaveProperty(key);
    expect(everything(one)).not.toContain(NUMBER);

    prisma.$queryRaw.mockResolvedValueOnce([{ id: ID }]).mockResolvedValueOnce([{ total: 1 }]);
    const list: any = await service.findAll({} as any);
    expect(list.data[0].passportNo).toBe(MASKED);
    expect(everything(list)).not.toContain(NUMBER);
    expect(list.data[0]).not.toHaveProperty('passportNoEnc');
  });

  it('PATCH and status changes also answer masked', async () => {
    const { service, seed } = setup();
    seed();
    const patched: any = await service.update(ID, { fullName: 'Abebe B' } as any, audit);
    expect(patched.passportNo).toBe(MASKED);
    const toggled: any = await service.setStatus(ID, false, audit);
    expect(toggled.passportNo).toBe(MASKED);
    expect(everything([patched, toggled])).not.toContain(NUMBER);
  });

  it('portal credentials (password hash, lockout state) never appear in staff responses or audit snapshots', async () => {
    const { service, seed, store } = setup();
    const row = seed();
    store.set(ID, { ...row, passwordHash: '$2b$12$portalhashportalhashportalhashportalhashportalhashpo', failedLoginAttempts: 3, lockedUntil: new Date() } as any);
    const patched: any = await service.update(ID, { fullName: 'Abebe B' } as any, audit);
    const toggled: any = await service.setStatus(ID, false, audit);
    for (const res of [patched, toggled]) {
      for (const key of ['passwordHash', 'failedLoginAttempts', 'lockedUntil']) expect(res).not.toHaveProperty(key);
    }
    expect(everything([patched, toggled])).not.toContain('portalhash');
  });

  it.each([UserRole.FINANCE_OFFICER, UserRole.SUPPORT_AGENT])('SEC-09: %s gets no passport data at all, only that it is hidden', async (role) => {
    const { service, prisma, seed } = setup();
    prisma.customer.findUnique.mockImplementation(async () => rich({ ...seed(), passportExpiry: new Date('2031-01-01') }));
    const one: any = await service.findOne(ID, { role });
    expect(one).toMatchObject({ passportNo: null, passportExpiry: null, passportHidden: true });
    prisma.$queryRaw.mockResolvedValueOnce([{ id: ID }]).mockResolvedValueOnce([{ total: 1 }]);
    const list: any = await service.findAll({} as any, { id: 'u', role });
    expect(list.data[0]).toMatchObject({ passportNo: null, passportHidden: true });
    expect(everything([one, list])).not.toContain(MASKED);
  });

  it('the mask never shows most of a short number', () => {
    expect(maskPassport('AB123')).toBe('***23');
    expect(maskPassport(NUMBER)).toBe('*****4567');
  });
});

describe('customer passport: explicit, audited reveal', () => {
  it.each([UserRole.ADMIN, UserRole.MANAGER, UserRole.SALES_AGENT])('%s can reveal the full number, and it is audited without the number', async (role) => {
    const { service, prisma, seed, audits } = setup();
    prisma.customer.findUnique.mockImplementation(async () => rich(seed()));
    const res: any = await service.findOne(ID, { role }, audit, true);
    expect(res.passportNo).toBe(NUMBER);
    const entry = audits.find((a) => a.action === 'PASSPORT_REVEALED');
    expect(entry).toMatchObject({ userId: 'user-1', entityType: 'customers', entityId: ID, ipAddress: '10.0.0.1' });
    expect(everything(entry)).not.toContain(NUMBER);
    expect(everything(entry)).not.toMatch(/v1:k1/);
  });

  it.each([UserRole.SUPPORT_AGENT, UserRole.FINANCE_OFFICER])('%s asking to reveal gets 403 and the number is never read', async (role) => {
    const { service, prisma, audits } = setup();
    await expect(service.findOne(ID, { role }, audit, true)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.customer.findUnique).not.toHaveBeenCalled();
    expect(audits).toHaveLength(0);
  });

  it('no reveal without an actor (an unauthenticated path can never expose it)', async () => {
    const { service } = setup();
    await expect(service.findOne(ID, undefined, undefined, true)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a plain read (no reveal) writes no audit entry; revealing a customer with no passport writes none either', async () => {
    const { service, prisma, seed, audits } = setup();
    prisma.customer.findUnique.mockImplementation(async () => rich(seed()));
    await service.findOne(ID, { role: UserRole.ADMIN }, audit, false);
    prisma.customer.findUnique.mockImplementation(async () => rich(seed(null)));
    const none: any = await service.findOne(ID, { role: UserRole.ADMIN }, audit, true);
    expect(none.passportNo).toBeNull();
    expect(audits).toHaveLength(0);
  });
});

describe('customer passport: never in the audit trail', () => {
  it('create / update / status snapshots hold a short digest and a flag, not the number, ciphertext or full hash', async () => {
    const { service, seed, audits, crypto } = setup();
    await service.create({ fullName: 'Abebe Bikila', phone: '0911223344', passportNo: NUMBER } as any, audit);
    const created = audits.at(-1);
    const id = created.entityId;
    await service.update(id, { passportNo: 'EP7654321' } as any, audit);
    await service.setStatus(id, false, audit);
    seed(); // unrelated

    const text = everything(audits);
    expect(text).not.toContain(NUMBER);
    expect(text).not.toContain('EP7654321');
    expect(text).not.toMatch(/v1:k1:/); // no ciphertext
    expect(text).not.toContain(crypto.index(NUMBER, CUSTOMER_PASSPORT_SCOPE)); // not even the full search hash
    expect(JSON.parse(created.after)).toMatchObject({ hasPassport: true, passportDigest: crypto.index(NUMBER, CUSTOMER_PASSPORT_SCOPE).slice(0, 10) });
    expect(JSON.parse(created.after)).not.toHaveProperty('passportNo');

    // the change of number is visible (digests differ) without revealing either value
    const upd = audits.find((a) => a.action === 'UPDATE');
    expect(JSON.parse(upd.before).passportDigest).not.toBe(JSON.parse(upd.after).passportDigest);
  });
});

describe('customer passport: updates', () => {
  it('a different number is re-encrypted; the same number in another format changes nothing and writes no audit entry', async () => {
    const { service, prisma, seed, audits, crypto } = setup();
    seed();
    await service.update(ID, { passportNo: 'ep 1234-567' } as any, audit); // same number, different formatting
    expect(prisma.customer.update).not.toHaveBeenCalled();
    expect(audits).toHaveLength(0);

    await service.update(ID, { passportNo: 'EP7654321' } as any, audit);
    const written = prisma.customer.update.mock.calls[0][0].data;
    expect(crypto.decrypt(written.passportNoEnc, ID)).toBe('EP7654321');
    expect(written.passportHash).toBe(crypto.index('EP7654321', CUSTOMER_PASSPORT_SCOPE));
    expect(everything(written)).not.toContain('EP7654321');
  });

  it('an empty value clears the passport', async () => {
    const { service, prisma, seed } = setup();
    seed();
    const res: any = await service.update(ID, { passportNo: '  ' } as any, audit);
    expect(prisma.customer.update.mock.calls[0][0].data).toMatchObject({ passportNoEnc: null, passportHash: null });
    expect(res).toMatchObject({ passportNo: null, hasPassport: false });
  });

  it('clearing a passport that is not there is a no-op', async () => {
    const { service, prisma, seed } = setup();
    seed(null);
    await service.update(ID, { passportNo: '' } as any, audit);
    expect(prisma.customer.update).not.toHaveBeenCalled();
  });
});

describe('customer passport: masked values echoed back by a client mean "unchanged"', () => {
  const dto = async (cls: any, body: Record<string, unknown>) => {
    const inst = plainToInstance(cls, body);
    const errors = await validate(inst as object);
    return { inst: inst as any, errors };
  };

  it('PATCH with the masked value is valid and carries no passport (the stored number is untouched)', async () => {
    const { inst, errors } = await dto(UpdateCustomerDto, { fullName: 'New Name', passportNo: MASKED });
    expect(errors).toEqual([]);
    expect(inst.passportNo).toBeUndefined();
  });

  it('create with a masked value also carries nothing', async () => {
    const { inst, errors } = await dto(CreateCustomerDto, { fullName: 'X Y', phone: '0911223344', passportNo: '*****4567' });
    expect(errors).toEqual([]);
    expect(inst.passportNo).toBeUndefined();
  });

  it('a real number passes through, trimmed', async () => {
    const { inst } = await dto(UpdateCustomerDto, { passportNo: '  EP7654321  ' });
    expect(inst.passportNo).toBe('EP7654321');
  });
});

describe('customer passport: search', () => {
  const sql = (prisma: any) => prisma.$queryRaw.mock.calls[0][0];
  const run = async (q: string) => {
    const { service, prisma, crypto } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]);
    await service.findAll({ q } as any);
    return { q: sql(prisma), crypto };
  };

  it('an exact passport number is found through the keyed hash (any case / spacing), never by the plaintext', async () => {
    for (const term of [NUMBER, 'ep1234567', 'EP-123 4567']) {
      const { q, crypto } = await run(term);
      expect(q.sql).toContain('passport_hash =');
      expect(q.values).toContain(crypto.index(NUMBER, CUSTOMER_PASSPORT_SCOPE));
      expect(q.sql).not.toContain('passport_no');
    }
  });

  it('a name, phone or partial fragment does not touch the passport index', async () => {
    for (const term of ['Abebe', 'Bekele Girma', 'EP12', 'user@example.com']) {
      const { q } = await run(term);
      expect(q.sql).not.toContain('passport_hash');
    }
  });

  it('the typed number is only ever a bound parameter (as a hash), never part of the SQL text', async () => {
    const { q } = await run(NUMBER);
    expect(q.sql).not.toContain(NUMBER);
    expect(JSON.stringify(q.values)).not.toContain(NUMBER.toLowerCase());
  });
});

describe('customer passport: the profile prefill for passengers', () => {
  it('the columns written for a customer decrypt back to the number only with that customer\'s id', () => {
    const crypto = testCrypto();
    const cols = customerPassportColumns(ID, NUMBER, crypto);
    expect(crypto.decrypt(cols.passportNoEnc, ID)).toBe(NUMBER);
    expect(() => crypto.decrypt(cols.passportNoEnc, '33333333-3333-4333-8333-333333333333')).toThrow();
  });
});
