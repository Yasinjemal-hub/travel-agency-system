import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UserRole } from '@prisma/client';

describe('AuthService (SEC-01, SEC-02, USR-02)', () => {
  let authService: AuthService;
  let prisma: any;
  let jwtService: any;
  let config: any;

  const mockUser = {
    id: 'user-uuid-1',
    name: 'Test Staff',
    email: 'staff@travelagency.et',
    passwordHash: '',
    role: UserRole.SALES_AGENT,
    isActive: true,
    mustChangePassword: true,
    failedLoginAttempts: 0,
    lockedUntil: null,
  };

  beforeAll(async () => {
    mockUser.passwordHash = await bcrypt.hash('CorrectPass123', 12);
  });

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      refreshToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
    };

    jwtService = {
      sign: jest.fn().mockReturnValue('mock-jwt-token'),
    };

    config = {
      get: jest.fn((key: string, defaultValue: any) => defaultValue || '8h'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
  });

  it('SEC-01: Successful login resets failed attempts and returns access token', async () => {
    prisma.user.findUnique.mockResolvedValue(mockUser);
    prisma.user.update.mockResolvedValue({ ...mockUser, failedLoginAttempts: 0 });

    const result = await authService.login(
      { email: 'staff@travelagency.et', password: 'CorrectPass123' },
      '127.0.0.1',
    );

    expect(result.accessToken).toBe('mock-jwt-token');
    expect(result.user.mustChangePassword).toBe(true);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ failedLoginAttempts: 0, lockedUntil: null }),
      }),
    );
  });

  it('SEC-01: Failed login increments failed attempts and throws UnauthorizedException', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...mockUser, failedLoginAttempts: 2 });
    prisma.user.update.mockResolvedValue({});

    await expect(
      authService.login(
        { email: 'staff@travelagency.et', password: 'WrongPassword' },
        '127.0.0.1',
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ failedLoginAttempts: 3 }),
      }),
    );
  });

  it('SEC-01: Lockout triggers after 5 failed login attempts', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...mockUser, failedLoginAttempts: 4 });
    prisma.user.update.mockResolvedValue({});

    await expect(
      authService.login(
        { email: 'staff@travelagency.et', password: 'WrongPassword' },
        '127.0.0.1',
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          failedLoginAttempts: 0,
          lockedUntil: expect.any(Date),
        }),
      }),
    );
  });

  it('SEC-01: Locked account rejects login with ForbiddenException', async () => {
    const lockedUser = {
      ...mockUser,
      lockedUntil: new Date(Date.now() + 10 * 60 * 1000), // locked for 10 more minutes
    };
    prisma.user.findUnique.mockResolvedValue(lockedUser);

    await expect(
      authService.login(
        { email: 'staff@travelagency.et', password: 'CorrectPass123' },
        '127.0.0.1',
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});

