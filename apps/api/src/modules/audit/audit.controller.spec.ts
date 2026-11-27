import { Test, TestingModule } from '@nestjs/testing';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

describe('AuditController', () => {
  let controller: AuditController;
  let service: AuditService;

  const mockAuditService = {
    findMany: jest.fn(),
    findOne: jest.fn(),
    getEntityHistory: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuditController],
      providers: [
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    controller = module.get<AuditController>(AuditController);
    service = module.get<AuditService>(AuditService);
  });

  it('delegates findAll to AuditService.findMany', async () => {
    mockAuditService.findMany.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 25 });

    const query = { page: 1, pageSize: 25, entityType: 'customer' };
    const result = await controller.findAll(query);

    expect(service.findMany).toHaveBeenCalledWith(query);
    expect(result).toEqual({ data: [], total: 0, page: 1, pageSize: 25 });
  });

  it('delegates findOne to AuditService.findOne', async () => {
    const id = 'a0000000-0000-0000-0000-000000000001';
    mockAuditService.findOne.mockResolvedValue({ id, action: 'CREATE' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result).toEqual({ id, action: 'CREATE' });
  });

  it('delegates getEntityHistory to AuditService.getEntityHistory', async () => {
    const entityId = 'b0000000-0000-0000-0000-000000000001';
    mockAuditService.getEntityHistory.mockResolvedValue([{ id: 'log-1', action: 'CREATE' }]);

    const result = await controller.getEntityHistory('customer', entityId);

    expect(service.getEntityHistory).toHaveBeenCalledWith('customer', entityId);
    expect(result).toHaveLength(1);
  });
});
