import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from './audit.service';
import { diffAuditSnapshots, redactAuditData, stringifyAuditPayload } from './utils/audit-redactor';

describe('Centralized Audit Logging', () => {
  describe('Audit Redactor Utility', () => {
    it('redacts passwords, hashes, tokens, secrets, card data, and passport numbers', () => {
      const payload = {
        name: 'Abebe Bikila',
        password: 'SuperSecretPassword123!',
        temporaryPassword: 'TempPassword456',
        passwordHash: '$2b$12$e80y..samplehash',
        secret: 'api_secret_key',
        token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sample.signature',
        accessToken: 'access_token_value',
        refreshToken: 'refresh_token_value',
        cardNumber: '4111222233334444',
        cvv: '123',
        passportNo: 'EP1234567',
        nested: {
          clientSecret: 'secret_123',
          safeField: 'Safe Value',
        },
      };

      const redacted = redactAuditData(payload) as Record<string, any>;

      expect(redacted.name).toBe('Abebe Bikila');
      expect(redacted.password).toBe('[REDACTED]');
      expect(redacted.temporaryPassword).toBe('[REDACTED]');
      expect(redacted.passwordHash).toBe('[REDACTED]');
      expect(redacted.secret).toBe('[REDACTED]');
      expect(redacted.token).toBe('[REDACTED]');
      expect(redacted.accessToken).toBe('[REDACTED]');
      expect(redacted.refreshToken).toBe('[REDACTED]');
      expect(redacted.cardNumber).toBe('[REDACTED]');
      expect(redacted.cvv).toBe('[REDACTED]');
      expect(redacted.passportNo).toBe('[REDACTED]');
      expect(redacted.nested.clientSecret).toBe('[REDACTED]');
      expect(redacted.nested.safeField).toBe('Safe Value');
    });

    it('identifies changed fields between before and after snapshots while ignoring timestamps', () => {
      const before = JSON.stringify({
        status: 'NEW',
        assignedTo: null,
        updatedAt: '2026-11-20T10:00:00.000Z',
      });
      const after = JSON.stringify({
        status: 'ASSIGNED',
        assignedTo: 'agent-123',
        updatedAt: '2026-11-20T10:05:00.000Z',
      });

      const changes = diffAuditSnapshots(before, after);

      expect(changes).toContain('status');
      expect(changes).toContain('assignedTo');
      expect(changes).not.toContain('updatedAt');
    });

    it('serializes payloads safely and truncates when exceeding maximum allowed length', () => {
      const hugeObject = { data: 'A'.repeat(1000) };
      const truncated = stringifyAuditPayload(hugeObject, 50);

      expect(truncated).toBeDefined();
      expect(truncated!.length).toBeLessThanOrEqual(50);
    });
  });

  describe('AuditService', () => {
    let service: AuditService;
    let mockPrisma: any;

    const dummyUser = {
      id: 'a0000000-0000-0000-0000-000000000001',
      name: 'Admin User',
      email: 'admin@travel.com',
      role: 'ADMIN',
    };

    beforeEach(async () => {
      mockPrisma = {
        auditLog: {
          create: jest.fn(),
          findMany: jest.fn(),
          findUnique: jest.fn(),
          count: jest.fn(),
        },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AuditService,
          { provide: PrismaService, useValue: mockPrisma },
        ],
      }).compile();

      service = module.get<AuditService>(AuditService);
    });

    it('creates an audit record in the database with sanitized metadata', async () => {
      const createdRecord = {
        id: 'b0000000-0000-0000-0000-000000000001',
        userId: dummyUser.id,
        action: 'CREATE',
        entityType: 'customer',
        entityId: 'c0000000-0000-0000-0000-000000000001',
        before: null,
        after: JSON.stringify({ name: 'Abebe', password: '[REDACTED]' }),
        ipAddress: '127.0.0.1',
        createdAt: new Date('2026-11-26T12:00:00Z'),
      };
      mockPrisma.auditLog.create.mockResolvedValue(createdRecord);

      const result = await service.log({
        userId: dummyUser.id,
        action: 'CREATE',
        entityType: 'customer',
        entityId: 'c0000000-0000-0000-0000-000000000001',
        before: null,
        after: { name: 'Abebe', password: 'plain_password' },
        ipAddress: '127.0.0.1',
      });

      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: dummyUser.id,
          action: 'CREATE',
          entityType: 'customer',
          entityId: 'c0000000-0000-0000-0000-000000000001',
          ipAddress: '127.0.0.1',
          after: expect.stringContaining('[REDACTED]'),
        }),
      });
      expect(result).toEqual(createdRecord);
    });

    it('writes audit records inside an explicit Prisma transaction client when provided', async () => {
      const mockTx = {
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'tx-audit-1' }),
        },
      };

      await service.log({
        userId: dummyUser.id,
        action: 'CONFIRM_PAYMENT',
        entityType: 'payment',
        entityId: 'd0000000-0000-0000-0000-000000000001',
        tx: mockTx as any,
      });

      expect(mockTx.auditLog.create).toHaveBeenCalled();
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('safely handles non-UUID entity IDs by converting them to null to prevent DB constraint errors', async () => {
      mockPrisma.auditLog.create.mockResolvedValue({ id: 'audit-ok' });

      await service.log({
        action: 'CONFIG_UPDATE',
        entityType: 'settings',
        entityId: 'non-uuid-string-key',
      });

      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: null,
        }),
      });
    });

    it('findMany returns paginated logs with parsed JSON metadata and changed fields list', async () => {
      const row = {
        id: 'b0000000-0000-0000-0000-000000000001',
        userId: dummyUser.id,
        action: 'UPDATE',
        entityType: 'inquiry',
        entityId: 'e0000000-0000-0000-0000-000000000001',
        ipAddress: '10.0.0.1',
        createdAt: new Date('2026-11-20T10:00:00Z'),
        user: dummyUser,
        before: JSON.stringify({ status: 'NEW' }),
        after: JSON.stringify({ status: 'IN_PROGRESS' }),
      };

      mockPrisma.auditLog.findMany.mockResolvedValue([row]);
      mockPrisma.auditLog.count.mockResolvedValue(1);

      const result = await service.findMany({
        page: 1,
        pageSize: 10,
        entityType: 'inquiry',
        action: 'UPDATE',
      });

      expect(result.data).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.data[0].changedFields).toEqual(['status']);
      expect(result.data[0].before).toEqual({ status: 'NEW' });
      expect(result.data[0].after).toEqual({ status: 'IN_PROGRESS' });
      expect(result.data[0].user?.name).toBe('Admin User');
    });

    it('findOne returns a single audit log entry and throws NotFoundException if missing', async () => {
      mockPrisma.auditLog.findUnique.mockResolvedValue(null);

      await expect(service.findOne('f0000000-0000-0000-0000-000000000000')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('getEntityHistory retrieves chronological events for an entity', async () => {
      mockPrisma.auditLog.findMany.mockResolvedValue([
        {
          id: 'log-1',
          action: 'CREATE',
          entityType: 'customer',
          entityId: 'c0000000-0000-0000-0000-000000000001',
          before: null,
          after: JSON.stringify({ fullName: 'Abebe' }),
          createdAt: new Date('2026-01-01'),
          user: dummyUser,
        },
        {
          id: 'log-2',
          action: 'UPDATE',
          entityType: 'customer',
          entityId: 'c0000000-0000-0000-0000-000000000001',
          before: JSON.stringify({ fullName: 'Abebe' }),
          after: JSON.stringify({ fullName: 'Abebe Bikila' }),
          createdAt: new Date('2026-01-02'),
          user: dummyUser,
        },
      ]);

      const history = await service.getEntityHistory(
        'customer',
        'c0000000-0000-0000-0000-000000000001',
      );

      expect(history).toHaveLength(2);
      expect(history[0].action).toBe('CREATE');
      expect(history[1].action).toBe('UPDATE');
      expect(history[1].changedFields).toEqual(['fullName']);
    });
  });
});
