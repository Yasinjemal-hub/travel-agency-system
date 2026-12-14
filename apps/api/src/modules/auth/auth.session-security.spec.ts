import 'reflect-metadata';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService, hashRefreshToken } from './auth.service';
import { UsersService } from '../users/users.service';

/** Sessions and credentials: refresh tokens are hashed at rest and revoked when a password changes; user e-mails are normalised. */
describe('refresh tokens', () => {
  let prisma: any;
  let svc: AuthService;
  let user: any;

  beforeAll(async () => {
    user = { id: 'u1', email: 'a@x.co', name: 'A', role: 'SALES_AGENT', isActive: true, mustChangePassword: false, failedLoginAttempts: 0, lockedUntil: null, passwordHash: await bcrypt.hash('OldPass123', 4) };
  });
  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn(async () => user), update: jest.fn() },
      refreshToken: { create: jest.fn(), findUnique: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    svc = new AuthService(prisma, { sign: () => 'jwt' } as any, { get: (_k: string, d: any) => d ?? '8h' } as any);
  });

  it('login stores only the HASH of the refresh token; the client receives the raw value', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...user, passwordHash: await bcrypt.hash('GoodPass123', 4) });
    const res = await svc.login({ email: 'A@X.co', password: 'GoodPass123' }, '1.2.3.4');
    const stored = prisma.refreshToken.create.mock.calls[0][0].data.token;
    expect(stored).toBe(hashRefreshToken(res.refreshToken));
    expect(stored).not.toBe(res.refreshToken);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
  });

  it('SEC-01: an account that was locked before is locked again after 5 more wrong passwords', async () => {
    const row = { ...user, lockedUntil: new Date(Date.now() - 60_000) }; // an earlier lock that has run out
    prisma.user.findUnique.mockImplementation(async () => ({ ...row }));
    prisma.user.update.mockImplementation(async ({ data }: any) => Object.assign(row, data));
    for (let i = 0; i < 5; i++) await expect(svc.login({ email: 'a@x.co', password: 'Wrong' }, '1.2.3.4')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    await expect(svc.login({ email: 'a@x.co', password: 'OldPass123' }, '1.2.3.4')).rejects.toThrow('Account locked');
  });

  it('refresh and logout look the token up by its hash, never by the raw value', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({ id: 't1', expiresAt: new Date(Date.now() + 60_000), user });
    await svc.refresh('raw-token-value');
    expect(prisma.refreshToken.findUnique.mock.calls[0][0].where).toEqual({ token: hashRefreshToken('raw-token-value') });
    await svc.logout('raw-token-value');
    expect(prisma.refreshToken.deleteMany.mock.calls[0][0].where).toEqual({ token: hashRefreshToken('raw-token-value') });
  });

  it('a stolen database row (the hash) is not itself a usable token', async () => {
    const hash = hashRefreshToken('raw-token-value');
    prisma.refreshToken.findUnique.mockImplementation(async ({ where }: any) => (where.token === hash ? { id: 't', expiresAt: new Date(Date.now() + 60_000), user } : null));
    await expect(svc.refresh(hash)).rejects.toBeInstanceOf(UnauthorizedException); // presenting the stored hash does not work
    await expect(svc.refresh('raw-token-value')).resolves.toBeDefined();
  });

  it('changing the password revokes every refresh token of that user, and the new password must differ', async () => {
    await svc.changePassword('u1', { currentPassword: 'OldPass123', newPassword: 'BrandNew456' });
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ mustChangePassword: false });

    prisma.refreshToken.deleteMany.mockClear();
    prisma.user.update.mockClear();
    const same = await svc.changePassword('u1', { currentPassword: 'OldPass123', newPassword: 'OldPass123' }).catch((e) => e);
    expect(same).toBeInstanceOf(BadRequestException);
    expect(same.getResponse()).toMatchObject({ code: 'NEW_PASSWORD_UNCHANGED' });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });

  it('a wrong current password changes nothing and revokes nothing', async () => {
    await expect(svc.changePassword('u1', { currentPassword: 'wrong', newPassword: 'BrandNew456' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });
});

describe('login timing', () => {
  it('an unknown e-mail costs a real password comparison (same work as a wrong password), and an inactive user too', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');
    const prisma: any = { user: { findUnique: jest.fn(async () => null) }, auditLog: { create: jest.fn() } };
    const svc = new AuthService(prisma, {} as any, { get: jest.fn() } as any);
    await expect(svc.login({ email: 'nobody@x.co', password: 'whatever1' }, '1.1.1.1')).rejects.toThrow('Invalid email or password');
    expect(compare).toHaveBeenCalledTimes(1);
    prisma.user.findUnique.mockResolvedValue({ isActive: false });
    await expect(svc.login({ email: 'gone@x.co', password: 'whatever1' }, '1.1.1.1')).rejects.toThrow('Invalid email or password');
    expect(compare).toHaveBeenCalledTimes(2);
    compare.mockRestore();
  });

  it('the answer for an unknown user is identical to a wrong password (no way to tell which e-mails exist)', async () => {
    const prisma: any = {
      user: { findUnique: jest.fn(async () => null), update: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const svc = new AuthService(prisma, {} as any, { get: jest.fn() } as any);
    const unknown = await svc.login({ email: 'nobody@x.co', password: 'abc12345' }, 'ip').catch((e) => e);
    prisma.user.findUnique.mockResolvedValue({ id: 'u', isActive: true, lockedUntil: null, failedLoginAttempts: 0, passwordHash: await bcrypt.hash('RightPass1', 4) });
    const wrong = await svc.login({ email: 'real@x.co', password: 'abc12345' }, 'ip').catch((e) => e);
    expect([unknown.getStatus(), unknown.message]).toEqual([wrong.getStatus(), wrong.message]);
  });
});

describe('UsersService: sessions and e-mail addresses', () => {
  const make = (found: any = null) => {
    const prisma: any = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => (where.email ? found : { id: 'u1', role: 'SALES_AGENT', isActive: true })),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })),
        update: jest.fn(async ({ data }: any) => ({ id: 'u1', ...data })),
      },
      refreshToken: { deleteMany: jest.fn() },
    };
    return { prisma, svc: new UsersService(prisma) };
  };

  it('a new user is stored with a lower-cased, trimmed e-mail (login looks it up that way), and duplicates are detected the same way', async () => {
    const { prisma, svc } = make();
    await svc.create({ name: 'Bob', email: '  Bob@Example.COM ', temporaryPassword: 'TempPass123', role: 'SALES_AGENT' } as any);
    expect(prisma.user.findUnique.mock.calls[0][0].where).toEqual({ email: 'bob@example.com' });
    expect(prisma.user.create.mock.calls[0][0].data.email).toBe('bob@example.com');
    expect(prisma.user.create.mock.calls[0][0].data.mustChangePassword).toBe(true);
    await expect(make({ id: 'x' }).svc.create({ name: 'Bob', email: 'BOB@example.com', temporaryPassword: 'TempPass123', role: 'SALES_AGENT' } as any)).rejects.toThrow('already exists');
  });

  it('resetting a password ends every session of that user', async () => {
    const { prisma, svc } = make();
    await svc.resetPassword('u1', { temporaryPassword: 'TempPass123' } as any);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ mustChangePassword: true });
  });

  it('deactivating a user, or changing their role, ends their sessions; a harmless edit does not', async () => {
    const a = make();
    await a.svc.update('u1', { isActive: false } as any);
    expect(a.prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    const b = make();
    await b.svc.update('u1', { role: 'ADMIN' } as any);
    expect(b.prisma.refreshToken.deleteMany).toHaveBeenCalled();
    const c = make();
    await c.svc.update('u1', { name: 'New Name' } as any);
    expect(c.prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    const d = make();
    await d.svc.update('u1', { role: 'SALES_AGENT' } as any); // same role: nothing to revoke
    expect(d.prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });
});
