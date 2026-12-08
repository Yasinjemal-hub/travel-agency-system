import { CaseStatus, TicketStatus } from '@prisma/client';
import { LifecycleService } from './lifecycle.service';
import { SETTING_DEFAULTS } from '../settings/settings.service';

/** SAL-09 (travel completed) and SUP-03 (auto-close after 7 days), with a mocked database. */
describe('LifecycleService', () => {
  const NOW = new Date('2026-12-08T00:00:00Z');

  function make(opts: { saleCount?: number; caseCount?: number } = {}) {
    const tx = {
      sale: { updateMany: jest.fn().mockResolvedValue({ count: opts.saleCount ?? 1 }) },
      supportCase: { updateMany: jest.fn().mockResolvedValue({ count: opts.caseCount ?? 1 }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 's1', last_arrival: new Date('2026-12-01T10:00:00Z') }]),
      supportCase: { findMany: jest.fn().mockResolvedValue([{ id: 'k1' }]) },
      $transaction: jest.fn((fn: any) => fn(tx)),
    };
    return { svc: new LifecycleService(prisma, { get: async () => SETTING_DEFAULTS } as any), prisma, tx };
  }

  it('moves a ticketed sale to Travel Completed only while it is still Ticket Issued, and audits it', async () => {
    const { svc, tx } = make();
    await expect(svc.completeTravel(NOW, 1)).resolves.toBe(1);
    expect(tx.sale.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', ticketStatus: TicketStatus.TICKET_ISSUED },
      data: { ticketStatus: TicketStatus.TRAVEL_COMPLETED, version: { increment: 1 } },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ entityType: 'sales', entityId: 's1', userId: null }) }));
  });

  it('a sale changed meanwhile by a person is left alone and not audited', async () => {
    const { svc, tx } = make({ saleCount: 0 });
    await expect(svc.completeTravel(NOW, 1)).resolves.toBe(0);
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('closes cases resolved more than N days ago (default 7)', async () => {
    const { svc, prisma, tx } = make();
    await expect(svc.closeResolvedCases(NOW, 7)).resolves.toBe(1);
    const where = prisma.supportCase.findMany.mock.calls[0][0].where;
    expect(where.status).toBe(CaseStatus.RESOLVED);
    expect(where.resolvedAt.lt).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(tx.supportCase.updateMany).toHaveBeenCalledWith({ where: { id: 'k1', status: CaseStatus.RESOLVED }, data: { status: CaseStatus.CLOSED } });
  });

  it('run() uses the settings', async () => {
    const { svc } = make();
    await expect(svc.run(NOW)).resolves.toEqual({ travelCompleted: 1, casesClosed: 1 });
  });
});
